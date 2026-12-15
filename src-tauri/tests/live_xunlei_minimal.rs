//! Explicit live checks against one existing VD profile; ignored by default.
//! All tests require VERSADOWN_LIVE_CLOUD=1 and VERSADOWN_TEST_DATA_DIR.
//! Network tests additionally require VERSADOWN_LIVE_DIRECT=1: their test-only
//! transport uses no proxy, independently of VD's settings/environment.
//! The mutation check creates only VersaDown-AuthCheck-<UUID>/fixture.bin and
//! moves that exact new directory to the recycle bin, including after failure.
//! The share check reads VERSADOWN_XUNLEI_SHARE_URL and optional
//! VERSADOWN_XUNLEI_SHARE_CODE; it never transfers or downloads shared content.
//! Network checks copy the saved session once into memory, never write back to
//! the active VD profile, and disable automatic login/refresh recovery.
//! The server recipe probe uses today's public-bundle fixture as test input,
//! never as proof: the provider must accept an empty-token captcha/init request
//! before root/share metadata checks run. VERSADOWN_XUNLEI_PROBE_UPLOAD=1 also
//! runs the bounded upload/readback/trash check on that same memory snapshot.
//! Logs contain stages, counts, safe version/expiry metadata and fixed errors.

use rand::RngCore;
use std::{
    fs,
    io::Read,
    path::PathBuf,
    sync::atomic::{AtomicUsize, Ordering},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use versadown_lib::{
    cloud::{
        share::{
            CloudShareResolvedEntry, ShareInspect, ShareInspection, ShareResolution, ShareResolve,
        },
        xunlei::{XunleiClient, XunleiSession, XunleiShareAdapter},
        CloudError, CloudFileKind, CloudHttpRequest, CloudHttpResponse, CloudHttpTransport,
        CloudProvider, CloudUploadTransport, CredentialStore, MemoryCredentialStore,
        ProviderRegistry, SystemCredentialStore, UploadControl, UploadHttpRequest,
        UploadHttpResponse,
    },
    extract_cloud_share_candidate,
};

type Check<T = ()> = Result<T, String>;
const PROVIDER: CloudProvider = CloudProvider::Xunlei;

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn fixed_reason(value: &str) -> &str {
    if !value.is_empty()
        && value.len() <= 80
        && value
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte == b'_')
    {
        value
    } else {
        "other"
    }
}

fn failure(stage: &str, error: CloudError) -> String {
    let reason = match &error {
        CloudError::XunleiVerificationUnavailable(reason) => {
            return format!(
                "{stage}: xunlei_verification_unavailable reason={}",
                fixed_reason(reason)
            )
        }
        CloudError::CaptchaRequired => "captcha_required",
        CloudError::NotAuthorized => "not_authorized",
        CloudError::AuthorizationExpired => "authorization_expired",
        CloudError::WebAuthorizationRequired => "web_authorization_required",
        CloudError::AuthorizationPending => "authorization_pending",
        CloudError::AccountMismatch => "account_mismatch",
        CloudError::SessionRenewedRetryOperation => "session_renewed_retry_operation",
        CloudError::Storage => "credential_storage_error",
        CloudError::Transport(_) => "transport_error",
        CloudError::Provider(_) => "provider_error",
        CloudError::InvalidResponse => "invalid_response",
        CloudError::InvalidInput(_) => "invalid_input",
        CloudError::SourceFileMissing => "source_file_missing",
        CloudError::ShareTransferDownloadUnavailable => "share_transfer_download_unavailable",
        _ => "cloud_error",
    };
    format!("{stage}: {reason}")
}

fn step<T>(stage: &str, work: impl FnOnce() -> Result<T, CloudError>) -> Check<T> {
    let value = work().map_err(|error| failure(stage, error))?;
    eprintln!("STEP {stage}: ok");
    Ok(value)
}

fn store() -> Check<SystemCredentialStore> {
    if std::env::var("VERSADOWN_LIVE_CLOUD").as_deref() != Ok("1") {
        return Err("setup: VERSADOWN_LIVE_CLOUD=1 required".into());
    }
    let data = std::env::var_os("VERSADOWN_TEST_DATA_DIR")
        .map(PathBuf::from)
        .ok_or("setup: VERSADOWN_TEST_DATA_DIR required")?;
    if !data.is_absolute() || !data.join("cloud-sessions").is_dir() {
        return Err("setup: existing absolute VD data directory required".into());
    }
    SystemCredentialStore::new(data.join("cloud-sessions"))
        .map_err(|error| failure("open_credentials", error))
}

/// Discard provider bookkeeping after the check without overwriting a newer
/// session captured by the active UI. Do not rotate refresh credentials here.
#[derive(Default)]
struct SessionSnapshot(MemoryCredentialStore);

impl CredentialStore for SessionSnapshot {
    fn automatic_session_recovery(&self) -> bool {
        false
    }

    fn save(&self, key: &str, value: &[u8]) -> Result<(), CloudError> {
        self.0.save(key, value)
    }

    fn load(&self, key: &str) -> Result<Option<Vec<u8>>, CloudError> {
        self.0.load(key)
    }

    fn remove(&self, key: &str) -> Result<(), CloudError> {
        self.0.remove(key)
    }
}

fn session_snapshot() -> Check<SessionSnapshot> {
    let source = store()?;
    let mut bytes = source
        .load("xunlei")
        .map_err(|error| failure("copy_session_snapshot", error))?
        .ok_or("copy_session_snapshot: no_saved_session")?;
    if std::env::var("VERSADOWN_XUNLEI_EXPIRE_TEST_TICKETS").as_deref() == Ok("1") {
        let mut value: serde_json::Value = serde_json::from_slice(&bytes)
            .map_err(|_| "copy_session_snapshot: invalid_session_format")?;
        if !value["profile"]["signing_recipe"].is_object() {
            return Err("copy_session_snapshot: verified_signing_recipe_required".into());
        }
        // Expire only the disposable in-memory tickets. The account bearer and
        // captured recipe proof remain unchanged; the real provider must accept
        // a fresh signature before any test operation can proceed.
        value["web_security"]["expires_at"] = 0.into();
        value["web_security"]["timestamp"] =
            ((now().saturating_sub(601)) * 1000).to_string().into();
        value["action_tickets"] = serde_json::json!({});
        bytes = serde_json::to_vec(&value).map_err(|_| "copy_session_snapshot: encoding_failed")?;
        eprintln!("SCENARIO expired_operation_tickets=true source_session_unchanged=true");
    }
    let snapshot = SessionSnapshot::default();
    snapshot
        .save("xunlei", &bytes)
        .map_err(|error| failure("copy_session_snapshot", error))?;
    Ok(snapshot)
}

fn session_shape(store: &impl CredentialStore) -> Check {
    let bytes = store
        .load("xunlei")
        .map_err(|error| failure("read_session_shape", error))?
        .ok_or("read_session_shape: no_saved_session")?;
    let session: XunleiSession =
        serde_json::from_slice(&bytes).map_err(|_| "read_session_shape: invalid_session_format")?;
    let version = &session.profile.client_version;
    let version = if !version.is_empty()
        && version.len() <= 32
        && version
            .bytes()
            .all(|byte| byte.is_ascii_digit() || byte == b'.')
    {
        version.as_str()
    } else {
        "other"
    };
    let signed_at = session
        .web_security
        .timestamp
        .parse::<u64>()
        .ok()
        .map(|value| value / 1000);
    let timestamp = now();
    let action = match session.web_security.action.as_str() {
        "" => "global",
        "GET:/drive/v1/files" => "GET:/drive/v1/files",
        "POST:/drive/v1/files" => "POST:/drive/v1/files",
        "GET:/drive/v1/about" => "GET:/drive/v1/about",
        _ => "other_endpoint",
    };
    eprintln!(
        "SESSION {}",
        serde_json::json!({
            "client_version": version,
            "modern_web": session.profile.is_modern_web(),
            "access_seconds_remaining": session.expires_at.saturating_sub(timestamp),
            "access_expired": session.expires_at <= timestamp,
            "captcha_present": !session.web_security.captcha_token.is_empty(),
            "captcha_seconds_remaining": session.web_security.expires_at.saturating_sub(timestamp),
            "signature_present": !session.web_security.captcha_sign.is_empty(),
        "signing_recipe_present": session.profile.signing_recipe.is_some(),
        "can_sign_fresh_timestamp": session.profile.web_captcha_signature(&(timestamp * 1000).to_string()).is_some(),
            "signature_age_seconds": signed_at.map(|value| timestamp.saturating_sub(value)),
            "signature_timestamp_in_future": signed_at.is_some_and(|value| value > timestamp),
            "action": action,
        })
    );
    Ok(())
}

/// Explicit direct-only test transport. It never emits URLs, headers or bodies.
struct DirectHttp(reqwest::blocking::Client);

impl DirectHttp {
    fn new() -> Check<Self> {
        if std::env::var("VERSADOWN_LIVE_DIRECT").as_deref() != Ok("1") {
            return Err("setup: VERSADOWN_LIVE_DIRECT=1 required; this check does not test VD proxy settings".into());
        }
        let client = reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(60))
            .build()
            .map_err(|_| "setup: direct_http_client_failed")?;
        eprintln!("NETWORK route=direct test_only=true");
        Ok(Self(client))
    }

    fn request(
        &self,
        method: &str,
        url: &str,
        headers: &std::collections::BTreeMap<String, String>,
    ) -> Result<reqwest::blocking::RequestBuilder, CloudError> {
        let method = method.parse().map_err(|_| CloudError::InvalidResponse)?;
        let mut request = self.0.request(method, url);
        for (name, value) in headers {
            request = request.header(name, value);
        }
        Ok(request)
    }
}

fn transport_error(_: reqwest::Error) -> CloudError {
    CloudError::Transport("live check request failed".into())
}

fn report_response(kind: &str, status: u16, body: &str) {
    let value: serde_json::Value = serde_json::from_str(body).unwrap_or_default();
    let code = value["error_code"]
        .as_i64()
        .or_else(|| value["code"].as_i64());
    let challenge = match value["error"].as_str() {
        Some("captcha_required") => "captcha_required",
        Some("captcha_invalid") => "captcha_invalid",
        Some("unauthenticated") => "unauthenticated",
        _ => "none_or_other",
    };
    eprintln!("HTTP kind={kind} status={status} code={code:?} challenge={challenge}");
}

impl CloudHttpTransport for DirectHttp {
    fn send(&self, input: CloudHttpRequest) -> Result<CloudHttpResponse, CloudError> {
        let mut request = self.request(input.method, &input.url, &input.headers)?;
        if let Some(body) = input.body {
            request = request.body(body);
        }
        let response = request.send().map_err(transport_error)?;
        let status = response.status().as_u16();
        let set_cookies = response
            .headers()
            .get_all(reqwest::header::SET_COOKIE)
            .iter()
            .filter_map(|value| value.to_str().ok().map(str::to_owned))
            .collect();
        let body = response.text().map_err(transport_error)?;
        report_response("api", status, &body);
        Ok(CloudHttpResponse {
            status,
            body,
            set_cookies,
        })
    }
}

impl CloudUploadTransport for DirectHttp {
    fn send_upload(&self, input: UploadHttpRequest) -> Result<UploadHttpResponse, CloudError> {
        let length = input.body.len();
        let reader = input.body.reader(UploadControl::default())?;
        let response = self
            .request(input.method, &input.url, &input.headers)?
            .body(reqwest::blocking::Body::sized(reader, length))
            .send()
            .map_err(transport_error)?;
        let status = response.status().as_u16();
        let headers = response
            .headers()
            .iter()
            .filter_map(|(name, value)| {
                Some((name.as_str().to_owned(), value.to_str().ok()?.to_owned()))
            })
            .collect();
        let body = response.text().map_err(transport_error)?;
        report_response("upload", status, &body);
        Ok(UploadHttpResponse {
            status,
            headers,
            body,
        })
    }
}

#[test]
#[ignore = "reads only saved session shape; requires explicit live opt-in and profile"]
fn live_xunlei_session_shape() -> Check {
    session_shape(&store()?)
}

#[test]
#[ignore = "creates/uploads/reads back/trashes only one unique test directory; direct network"]
fn live_xunlei_minimal_upload_readback() -> Check {
    minimal_upload_readback(session_snapshot()?)
}

fn minimal_upload_readback(store: SessionSnapshot) -> Check {
    session_shape(&store)?;
    let http = DirectHttp::new()?;
    let registry = ProviderRegistry::global();
    let root = registry.get(PROVIDER).root_directory_id;
    let mut driver = registry.driver(PROVIDER, &store, &http);
    let listed = step("list_root", || driver.list_directory(root))?;
    eprintln!("ROOT items={}", listed.items.len());
    let run_id = uuid::Uuid::new_v4().simple().to_string();
    let name = format!("VersaDown-AuthCheck-{run_id}");
    if listed.items.iter().any(|file| file.name == name) {
        return Err("create_test_directory: unique_name_collision".into());
    }
    let local = tempfile::tempdir().map_err(|_| "fixture: temporary_directory_failed")?;
    let path = local.path().join("fixture.bin");
    let mut payload = vec![0_u8; 384];
    rand::thread_rng().fill_bytes(&mut payload);
    fs::write(&path, &payload).map_err(|_| "fixture: write_failed")?;
    let directory = step("create_test_directory", || {
        driver.create_directory(root, &name)
    })?;
    if directory.kind != CloudFileKind::Folder || directory.name != name || directory.id.is_empty()
    {
        return Err("create_test_directory: unexpected_identity; no_cleanup_attempted".into());
    }
    eprintln!("TEST run_id={run_id} bytes={}", payload.len());
    let result = (|| -> Check {
        let uploaded = step("upload_fixture", || {
            driver.upload(&http, &directory.id, &path)
        })?;
        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            let files = step("list_test_directory", || {
                driver.list_directory(&directory.id)
            })?;
            if files.items.iter().any(|file| {
                file.id == uploaded.id
                    && file.kind == CloudFileKind::File
                    && file.name == "fixture.bin"
            }) {
                break;
            }
            if Instant::now() >= deadline {
                return Err("list_test_directory: visibility_timeout".into());
            }
            std::thread::sleep(Duration::from_millis(500));
        }
        let resolved = step("resolve_fixture", || driver.resolve_download(&uploaded.id))?;
        let mut request = http.0.get(&resolved.url);
        for (name, value) in &resolved.headers {
            // Engine-private markers are not origin HTTP request headers.
            if !name.to_ascii_lowercase().starts_with("x-downloader-") {
                request = request.header(name, value);
            }
        }
        let response = request.send().map_err(|_| "readback: transport_error")?;
        if !response.status().is_success() {
            return Err(format!(
                "readback: http_status={}",
                response.status().as_u16()
            ));
        }
        let mut received = Vec::new();
        response
            .take(payload.len() as u64 + 1)
            .read_to_end(&mut received)
            .map_err(|_| "readback: body_read_failed")?;
        if received != payload {
            return Err("readback: bytes_mismatch".into());
        }
        eprintln!(
            "STEP readback: ok bytes={} exact_match=true",
            received.len()
        );
        Ok(())
    })();
    // The ID comes only from this invocation's successful exact-name creation.
    let cleanup = (|| -> Check {
        step("trash_test_directory", || {
            driver.trash(&[directory.id.clone()])
        })?;
        let deadline = Instant::now() + Duration::from_secs(15);
        loop {
            let files = step("verify_test_directory_absent", || {
                driver.list_directory(root)
            })?;
            if !files.items.iter().any(|file| file.id == directory.id) {
                return Ok(());
            }
            if Instant::now() >= deadline {
                return Err("trash_test_directory: visibility_timeout".into());
            }
            std::thread::sleep(Duration::from_millis(500));
        }
    })();
    match (result, cleanup) {
        (Ok(()), Ok(())) => Ok(()),
        (Err(error), Ok(())) | (Ok(()), Err(error)) => Err(error),
        (Err(error), Err(cleanup)) => Err(format!(
            "{error}; cleanup_failed: {cleanup}; test_run={run_id}"
        )),
    }
}

#[test]
#[ignore = "inspects supplied share and one entry's resolution metadata; no transfer/content download"]
fn live_xunlei_share_inspect() -> Check {
    let store = session_snapshot()?;
    let http = DirectHttp::new()?;
    inspect_share(&store, &http)
}

fn share_candidate() -> Check<versadown_lib::CloudShareCandidate> {
    let input = std::env::var("VERSADOWN_XUNLEI_SHARE_URL")
        .map_err(|_| "setup: VERSADOWN_XUNLEI_SHARE_URL required")?;
    let code = std::env::var("VERSADOWN_XUNLEI_SHARE_CODE").ok();
    let candidate = extract_cloud_share_candidate(&input, code.as_deref())
        .map_err(|_| "share_input: invalid_input")?
        .ok_or("share_input: no_share_candidate")?;
    if candidate.provider != PROVIDER {
        return Err("share_input: provider_mismatch".into());
    }
    Ok(candidate)
}

fn inspect_share(store: &impl CredentialStore, http: &impl CloudHttpTransport) -> Check {
    let candidate = share_candidate()?;
    let adapter = XunleiShareAdapter {
        credentials: store,
        http,
    };
    let plan = match step("share_inspect", || adapter.inspect(&candidate))? {
        ShareInspection::Plan(plan) => plan,
        ShareInspection::AccessCodeRequired => {
            return Err("share_inspect: access_code_required".into())
        }
    };
    let count = plan.entries.len();
    let entry = plan
        .entries
        .first()
        .cloned()
        .ok_or("share_inspect: no_entries")?;
    eprintln!("SHARE entries={count}");
    // Resolve only metadata for one entry. Both outcomes are valid; neither
    // fetches shared file contents or calls ShareTransfer::transfer.
    let entry = CloudShareResolvedEntry {
        provider: PROVIDER,
        plan,
        entry,
    };
    match step("share_resolution_metadata", || adapter.resolve(&entry))? {
        ShareResolution::Direct(_) => eprintln!("SHARE checked=1 direct=1 transfer_required=0"),
        ShareResolution::TransferRequired(_) => {
            eprintln!("SHARE checked=1 direct=0 transfer_required=1 valid=true")
        }
    }
    Ok(())
}

/// Records only the provider's acceptance of a fresh, empty-token recipe probe.
/// A locally recomputed signature is never counted as server evidence.
struct ServerProofHttp {
    inner: DirectHttp,
    fresh_probes: AtomicUsize,
    accepted_probes: AtomicUsize,
}

impl CloudHttpTransport for ServerProofHttp {
    fn send(&self, request: CloudHttpRequest) -> Result<CloudHttpResponse, CloudError> {
        let captcha_init = request.method == "POST"
            && url::Url::parse(&request.url).is_ok_and(|url| {
                url.scheme() == "https"
                    && url.host_str() == Some("xluser-ssl.xunlei.com")
                    && url.path() == "/v1/shield/captcha/init"
            });
        let input: serde_json::Value = request
            .body
            .as_deref()
            .and_then(|body| serde_json::from_str(body).ok())
            .unwrap_or_default();
        let fresh_write_probe = captcha_init
            && input["captcha_token"].as_str() == Some("")
            && input["action"].as_str() == Some("POST:/drive/v1/files");
        if fresh_write_probe {
            self.fresh_probes.fetch_add(1, Ordering::Relaxed);
        }
        let response = self.inner.send(request)?;
        if captcha_init {
            let body: serde_json::Value = serde_json::from_str(&response.body).unwrap_or_default();
            let challenge_url = body["url"].as_str().is_some_and(|value| !value.is_empty());
            let token_present = body["captcha_token"]
                .as_str()
                .is_some_and(|value| !value.is_empty());
            let accepted = (200..300).contains(&response.status)
                && !challenge_url
                && token_present
                && body["error"].as_str().is_none_or(str::is_empty)
                && body["error_code"].as_i64().unwrap_or(0) == 0
                && body["code"].as_i64().unwrap_or(0) == 0
                && body["expires_in"].as_u64().is_some_and(|value| value > 30);
            if fresh_write_probe && accepted {
                self.accepted_probes.fetch_add(1, Ordering::Relaxed);
            }
            eprintln!("CAPTCHA fresh_write_probe={fresh_write_probe} http_status={} token_present={token_present} challenge_url_present={challenge_url} server_accepted={accepted}", response.status);
        }
        Ok(response)
    }
}

#[test]
#[ignore = "server-verifies today's public recipe, lists root and inspects supplied share using memory only"]
fn live_xunlei_server_verify_recipe_readonly() -> Check {
    // Require the supplied share input before performing any network request.
    let _ = share_candidate()?;
    let store = session_snapshot()?;
    session_shape(&store)?;
    let fixture: serde_json::Value = serde_json::from_str(include_str!(
        "../../scripts/fixtures/xunlei-signing-1.93.44.json"
    ))
    .map_err(|_| "public_recipe_fixture: invalid_json")?;
    let salts: Vec<String> = serde_json::from_value(fixture["salts"].clone())
        .map_err(|_| "public_recipe_fixture: invalid_salts")?;
    eprintln!("RECIPE source=public_bundle_fixture captured_date=2026-12-07 salts={} proof=server_required", salts.len());
    let bytes = store
        .load("xunlei")
        .map_err(|error| failure("read_snapshot", error))?
        .ok_or("read_snapshot: no_saved_session")?;
    let session: XunleiSession =
        serde_json::from_slice(&bytes).map_err(|_| "read_snapshot: invalid_session_format")?;
    if session.expires_at <= now() {
        return Err(
            "verify_public_recipe: access_token_expired; new_authorization_required".into(),
        );
    }
    let http = ServerProofHttp {
        inner: DirectHttp::new()?,
        fresh_probes: AtomicUsize::new(0),
        accepted_probes: AtomicUsize::new(0),
    };
    let client = XunleiClient::new(session, &http);
    step("verify_public_recipe_with_server", || {
        client.verify_web_signing_recipe(salts)
    })?;
    if http.fresh_probes.load(Ordering::Relaxed) == 0
        || http.accepted_probes.load(Ordering::Relaxed) == 0
    {
        return Err("verify_public_recipe: no_accepted_empty_token_server_probe".into());
    }
    let verified = client.session();
    let bytes = serde_json::to_vec(&verified).map_err(|_| "save_memory_recipe: encoding_failed")?;
    store
        .save("xunlei", &bytes)
        .map_err(|error| failure("save_memory_recipe", error))?;
    // The snapshot disables login/refresh recovery. No source-store writeback.
    let registry = ProviderRegistry::global();
    let listed = step("verified_recipe_list_root", || {
        registry
            .driver(PROVIDER, &store, &http)
            .list_directory(registry.get(PROVIDER).root_directory_id)
    })?;
    eprintln!(
        "ROOT items={} server_recipe_verified=true",
        listed.items.len()
    );
    inspect_share(&store, &http)?;
    eprintln!("PROOF captcha_server_accepted=true root_read=true share_read=true source_session_unchanged=true");
    if std::env::var("VERSADOWN_XUNLEI_PROBE_UPLOAD").as_deref() == Ok("1") {
        eprintln!("PROBE upload_opt_in=true same_memory_session=true");
        minimal_upload_readback(store)?;
    }
    Ok(())
}
