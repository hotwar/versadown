use super::{materialize_isolated_sdk_runtime, NativeSubmitError, WindowsApi, XunleiPluginConfig};
use std::{
    io::{Read, Write},
    os::windows::{
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
        process::CommandExt,
    },
    path::PathBuf,
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use windows::{
    core::PCWSTR,
    Win32::{
        Foundation::HANDLE,
        System::{
            JobObjects::{
                AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
                SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
                JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
            },
            Threading::CREATE_NO_WINDOW,
        },
    },
};

const INCOMPATIBLE: i32 = 2;

pub(super) fn check(config: &XunleiPluginConfig) -> Result<(), NativeSubmitError> {
    let unavailable = || NativeSubmitError::Failed("无法检测迅雷引擎".into());
    let source = config
        .sdk_path
        .parent()
        .ok_or(NativeSubmitError::Incompatible)?;
    let work = tempfile::tempdir().map_err(|_| unavailable())?;
    // The SDK proxy looks for a broker by filename. A per-probe name keeps
    // both Thunder's own broker and VD's running download broker untouched.
    let name = format!(
        "VDP{}.exe",
        &uuid::Uuid::new_v4().simple().to_string()[..12]
    );
    let sdk = work.path().join("SDK");
    materialize_isolated_sdk_runtime(source, &sdk, &name)?;
    let state = work.path().join("state");
    std::fs::create_dir(&state).map_err(|_| unavailable())?;
    let job = unsafe {
        let raw = CreateJobObjectW(None, PCWSTR::null()).map_err(|_| unavailable())?;
        let job = OwnedHandle::from_raw_handle(raw.0);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(
            raw,
            JobObjectExtendedLimitInformation,
            (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            std::mem::size_of_val(&limits) as u32,
        )
        .map_err(|_| unavailable())?;
        job
    };
    let executable = std::env::current_exe().map_err(|_| unavailable())?;
    let mut child = Command::new(executable)
        .arg("--xunlei-engine-probe")
        .arg(sdk.join("DownloadSDKProxy.dll"))
        .arg(&config.client_version)
        .current_dir(&state)
        .env("APPDATA", &state)
        .env("LOCALAPPDATA", &state)
        .creation_flags(CREATE_NO_WINDOW.0)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| unavailable())?;
    // The child waits on stdin before it can load the SDK or start the broker.
    let attached = unsafe {
        AssignProcessToJobObject(HANDLE(job.as_raw_handle()), HANDLE(child.as_raw_handle()))
    };
    let result = (|| {
        attached.map_err(|_| unavailable())?;
        child
            .stdin
            .take()
            .ok_or_else(unavailable)?
            .write_all(&[1])
            .map_err(|_| unavailable())?;
        let deadline = Instant::now() + Duration::from_secs(15);
        loop {
            if let Some(status) = child.try_wait().map_err(|_| unavailable())? {
                return match status.code() {
                    Some(0) => Ok(()),
                    Some(INCOMPATIBLE) => Err(NativeSubmitError::Incompatible),
                    _ => Err(unavailable()),
                };
            }
            if Instant::now() >= deadline {
                return Err(unavailable());
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    })();
    drop(job);
    let _ = child.kill();
    let _ = child.wait();
    result
}

pub(crate) fn run_from_args() -> i32 {
    let mut permit = [0];
    if std::io::stdin().read_exact(&mut permit).is_err() || permit != [1] {
        return 1;
    }
    let mut args = std::env::args_os().skip(2);
    let (Some(path), Some(version), None) = (args.next(), args.next(), args.next()) else {
        return 1;
    };
    let Ok(client_version) = version.into_string() else {
        return 1;
    };
    let config = XunleiPluginConfig {
        sdk_path: PathBuf::from(path),
        client_version,
    };
    match WindowsApi::load_runtime(&config, None) {
        Ok(_) => 0,
        Err(NativeSubmitError::Incompatible) => INCOMPATIBLE,
        Err(_) => 1,
    }
}
