use super::super::engine::NativeEngineError;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use tempfile::TempDir;

const SERVICE_PATH: &str = "Contents/XPCServices/DownloadService.xpc";
const SERVICE_ID: &str = "com.xunlei.DownloadService";
const HELPER: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/versadown-xunlei-worker"));
const HOST_PLIST: &[u8] = br#"<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.versadown.thunder-worker</string><key>CFBundleExecutable</key><string>worker</string><key>CFBundlePackageType</key><string>APPL</string><key>LSUIElement</key><true/></dict></plist>"#;

#[derive(PartialEq, Eq)]
pub(super) struct ServiceVersion {
    pub(super) app_version: String,
    pub(super) client_version: u32,
}

struct InstalledService {
    path: PathBuf,
    version: ServiceVersion,
    // The hash separates private SDK databases; it does not allow/deny versions.
    fingerprint: String,
}

pub(super) struct Runtime {
    pub(super) executable: PathBuf,
    pub(super) version: ServiceVersion,
    pub(super) state: PathBuf,
    fingerprint: String,
    _bundle: TempDir,
}

impl Runtime {
    pub(super) fn matches_installed(&self) -> bool {
        installation_matches(&installed_candidates(), &self.version, &self.fingerprint)
    }
}

fn installation_matches(
    candidates: &[PathBuf],
    version: &ServiceVersion,
    fingerprint: &str,
) -> bool {
    discover_service(candidates).is_ok_and(|installed| {
        installed.version == *version && installed.fingerprint == fingerprint
    })
}

fn private_directory(path: &Path) -> std::io::Result<()> {
    fs::create_dir_all(path)?;
    fs::set_permissions(path, fs::Permissions::from_mode(0o700))
}

fn install_file(path: &Path, contents: &[u8], mode: u32) -> std::io::Result<()> {
    private_directory(path.parent().unwrap())?;
    fs::write(path, contents)?;
    fs::set_permissions(path, fs::Permissions::from_mode(mode))
}

fn read_plist(path: &Path) -> Result<Value, NativeEngineError> {
    let result = Command::new("/usr/bin/plutil")
        .args(["-convert", "json", "-o", "-"])
        .arg(path)
        .stderr(Stdio::null())
        .output()
        .map_err(|_| NativeEngineError::OperationFailed)?;
    if !result.status.success() {
        return Err(NativeEngineError::Incompatible);
    }
    serde_json::from_slice(&result.stdout).map_err(|_| NativeEngineError::Incompatible)
}

fn service_version(app: &Value, service: &Value) -> Result<ServiceVersion, NativeEngineError> {
    if app["CFBundleIdentifier"] != "com.xunlei.Thunder"
        || service["CFBundleIdentifier"] != SERVICE_ID
        || service["CFBundlePackageType"] != "XPC!"
    {
        return Err(NativeEngineError::Incompatible);
    }
    let app_version = app["CFBundleShortVersionString"]
        .as_str()
        .filter(|value| !value.trim().is_empty())
        .ok_or(NativeEngineError::Incompatible)?;
    let client_version = app["CFBundleVersion"]
        .as_str()
        .and_then(|value| value.parse::<u32>().ok())
        .filter(|value| *value > 0)
        .ok_or(NativeEngineError::Incompatible)?;
    Ok(ServiceVersion {
        app_version: app_version.to_owned(),
        client_version,
    })
}

fn inspect_service(app: &Path) -> Result<InstalledService, NativeEngineError> {
    let service_path = app.join(SERVICE_PATH);
    let metadata = read_plist(&service_path.join("Contents/Info.plist"))?;
    let version = service_version(&read_plist(&app.join("Contents/Info.plist"))?, &metadata)?;
    let executable = metadata["CFBundleExecutable"]
        .as_str()
        .filter(|name| !name.is_empty() && *name != "." && *name != ".." && !name.contains('/'))
        .ok_or(NativeEngineError::Incompatible)?;
    let bytes = fs::read(service_path.join("Contents/MacOS").join(executable))
        .map_err(|_| NativeEngineError::Incompatible)?;
    // Accept Mach-O (including universal binaries), then let the isolated
    // worker negotiate the XPC interface. New version numbers/hashes are valid.
    if !matches!(
        bytes.get(..4),
        Some(
            [0xce, 0xfa, 0xed, 0xfe]
                | [0xcf, 0xfa, 0xed, 0xfe]
                | [0xfe, 0xed, 0xfa, 0xce]
                | [0xfe, 0xed, 0xfa, 0xcf]
                | [0xca, 0xfe, 0xba, 0xbe]
                | [0xbe, 0xba, 0xfe, 0xca]
                | [0xca, 0xfe, 0xba, 0xbf]
                | [0xbf, 0xba, 0xfe, 0xca]
        )
    ) {
        return Err(NativeEngineError::Incompatible);
    }
    Ok(InstalledService {
        path: service_path,
        version,
        fingerprint: format!("{:x}", Sha256::digest(&bytes)),
    })
}

fn installed_candidates() -> Vec<PathBuf> {
    let mut candidates = vec![PathBuf::from("/Applications/Thunder.app")];
    if let Some(home) = std::env::var_os("HOME") {
        candidates.push(PathBuf::from(home).join("Applications/Thunder.app"));
    }
    candidates
}

fn discover_service(candidates: &[PathBuf]) -> Result<InstalledService, NativeEngineError> {
    let mut failure = NativeEngineError::Unavailable;
    for app in candidates {
        match app.try_exists() {
            Ok(false) => continue,
            Err(_) => {
                failure = NativeEngineError::OperationFailed;
                continue;
            }
            Ok(true) => {}
        }
        match inspect_service(app) {
            Ok(service) => return Ok(service),
            Err(error) => failure = error,
        }
    }
    Err(failure)
}

fn prepare_runtime(root: &Path, service: InstalledService) -> Result<Runtime, NativeEngineError> {
    let io_error = |_| NativeEngineError::OperationFailed;
    let temporary = tempfile::Builder::new()
        .prefix("vd-thunder-")
        .tempdir()
        .map_err(io_error)?;
    let bundle = temporary.path().join("VersaDownThunder.app");
    private_directory(&bundle.join("Contents/XPCServices")).map_err(io_error)?;
    // Include the installed service's resources/frameworks as well as its
    // executable, so an otherwise compatible update need not be repackaged.
    let copied = Command::new("/usr/bin/ditto")
        .arg(&service.path)
        .arg(bundle.join(SERVICE_PATH))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(io_error)?;
    if !copied.success() {
        return Err(NativeEngineError::OperationFailed);
    }
    let executable = bundle.join("Contents/MacOS/worker");
    install_file(&executable, HELPER, 0o700).map_err(io_error)?;
    install_file(&bundle.join("Contents/Info.plist"), HOST_PLIST, 0o600).map_err(io_error)?;
    private_directory(root).map_err(io_error)?;
    let state = root.join(format!("state-{}", &service.fingerprint[..12]));
    private_directory(&state).map_err(io_error)?;
    Ok(Runtime {
        executable,
        version: service.version,
        state,
        fingerprint: service.fingerprint,
        _bundle: temporary,
    })
}

pub(super) fn installed_runtime(root: &Path) -> Result<Runtime, NativeEngineError> {
    prepare_runtime(root, discover_service(&installed_candidates())?)
}

pub(crate) fn engine_status() -> crate::xunlei_native::XunleiEngineStatus {
    use crate::xunlei_native::XunleiEngineStatus;
    let service = match discover_service(&installed_candidates()) {
        Ok(service) => service,
        Err(NativeEngineError::Unavailable) => {
            return XunleiEngineStatus::unavailable(false, "not_installed")
        }
        Err(NativeEngineError::Incompatible) => {
            return XunleiEngineStatus::unavailable(true, "unsupported_version")
        }
        Err(_) => return XunleiEngineStatus::unavailable(true, "unavailable"),
    };
    let version = service.version.app_version.clone();
    // Compatibility checks never open the user's native task database/account.
    let probe = || {
        let root = tempfile::tempdir().map_err(|_| NativeEngineError::OperationFailed)?;
        let runtime = prepare_runtime(root.path(), service)?;
        let mut worker = super::transport::Worker::start(&runtime.executable, &runtime.state)?;
        super::initialize_worker(
            &mut worker,
            &runtime.version,
            "00000000000000000000000000000001",
            &[],
        )?;
        worker.call(serde_json::json!({"op":"limits", "download":-1, "upload":-1}))?;
        worker.shutdown();
        Ok::<_, NativeEngineError>(())
    };
    let reason = match probe() {
        Ok(()) => None,
        Err(NativeEngineError::Incompatible | NativeEngineError::OperationFailed) => {
            Some("unsupported_version")
        }
        Err(_) => Some("unavailable"),
    };
    XunleiEngineStatus {
        detected: true,
        available: reason.is_none(),
        version: Some(version),
        reason,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fixture(app: &Path, version: &str, build: u32, executable: &[u8]) {
        let contents = app.join("Contents");
        fs::create_dir_all(contents.join("XPCServices/DownloadService.xpc/Contents/MacOS"))
            .unwrap();
        let app_plist = format!(
            r#"<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.xunlei.Thunder</string><key>CFBundleShortVersionString</key><string>{version}</string><key>CFBundleVersion</key><string>{build}</string></dict></plist>"#
        );
        fs::write(contents.join("Info.plist"), app_plist).unwrap();
        fs::write(app.join(SERVICE_PATH).join("Contents/Info.plist"), br#"<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.xunlei.DownloadService</string><key>CFBundleExecutable</key><string>DownloadService</string><key>CFBundlePackageType</key><string>XPC!</string></dict></plist>"#).unwrap();
        fs::write(
            app.join(SERVICE_PATH)
                .join("Contents/MacOS/DownloadService"),
            executable,
        )
        .unwrap();
    }

    #[test]
    fn discovers_new_versions_without_a_hash_allowlist() {
        let root = tempfile::tempdir().unwrap();
        let app = root.path().join("Thunder.app");
        assert!(matches!(
            discover_service(&[app.clone()]),
            Err(NativeEngineError::Unavailable)
        ));
        fixture(&app, "99.2.1", 987654, &[0xcf, 0xfa, 0xed, 0xfe, 1, 2]);
        let first = discover_service(&[app.clone()]).unwrap();
        assert_eq!(first.version.app_version, "99.2.1");
        assert_eq!(first.version.client_version, 987654);
        assert!(installation_matches(
            &[app.clone()],
            &first.version,
            &first.fingerprint
        ));
        // Metadata changes refresh the initialization context even if the XPC
        // executable remains identical; no release number is allowlisted.
        fixture(&app, "100.0.0", 999999, &[0xcf, 0xfa, 0xed, 0xfe, 1, 2]);
        assert!(!installation_matches(
            &[app.clone()],
            &first.version,
            &first.fingerprint
        ));
        fixture(&app, "100.0.0", 999999, &[0xcf, 0xfa, 0xed, 0xfe, 3, 4]);
        let second = discover_service(&[app.clone()]).unwrap();
        assert!(!installation_matches(
            &[app],
            &first.version,
            &first.fingerprint
        ));
        assert_eq!(second.version.app_version, "100.0.0");
        assert_ne!(first.fingerprint, second.fingerprint);
    }

    #[test]
    fn rejects_invalid_service_structure_and_uses_next_candidate() {
        let root = tempfile::tempdir().unwrap();
        let broken = root.path().join("broken.app");
        let valid = root.path().join("valid.app");
        fixture(&broken, "99", 1234, b"not a native executable");
        assert!(matches!(
            discover_service(&[broken.clone()]),
            Err(NativeEngineError::Incompatible)
        ));
        fixture(&valid, "99", 1234, &[0xcf, 0xfa, 0xed, 0xfe]);
        assert_eq!(
            discover_service(&[broken, valid])
                .unwrap()
                .version
                .client_version,
            1234
        );
    }

    #[test]
    fn validates_bundle_identity_and_runtime_version_metadata() {
        let app = json!({"CFBundleIdentifier":"com.xunlei.Thunder", "CFBundleShortVersionString":"99.2", "CFBundleVersion":"100000"});
        let mut service = json!({"CFBundleIdentifier":SERVICE_ID, "CFBundlePackageType":"XPC!"});
        assert!(service_version(&app, &service).is_ok());
        service["CFBundleIdentifier"] = json!("another.service");
        assert!(matches!(
            service_version(&app, &service),
            Err(NativeEngineError::Incompatible)
        ));
        let mut invalid = app;
        invalid["CFBundleVersion"] = json!("invalid");
        service["CFBundleIdentifier"] = json!(SERVICE_ID);
        assert!(matches!(
            service_version(&invalid, &service),
            Err(NativeEngineError::Incompatible)
        ));
    }

    #[test]
    #[ignore = "requires an installed Thunder client; launches a disposable XPC compatibility probe"]
    fn installed_service_passes_the_runtime_capability_probe() {
        let status = engine_status();
        assert!(status.detected, "Thunder was not detected");
        assert!(
            status.available,
            "compatibility probe failed: {:?}",
            status.reason
        );
        assert!(status.version.is_some());
    }
}
