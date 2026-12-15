//! Diagnostic log for failed cloud requests.
//!
//! The UI deliberately shows only "network request failed" or "invalid cloud
//! response"; the underlying cause is dropped. This module keeps that cause in
//! `logs/cloud-diagnostics.log` of the profile, one line per failure:
//!
//! `ISO8601 provider=… stage=… host=… kind=… detail=…`
//!
//! Privacy: only the host name, HTTP status, content type, body length, an error
//! category and the type/Display of each error in the source chain are written.
//! URLs and query strings found in error messages are replaced, and a response
//! body is reduced to its shape (JSON top-level key names, HTML `<title>`),
//! never quoted. Writing is best effort and never affects the request.
use std::error::Error;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

const LOG_FILE: &str = "cloud-diagnostics.log";
const MAX_LOG_BYTES: u64 = 1024 * 1024;
const MAX_CHAIN_DEPTH: usize = 6;
const MAX_CHAIN_CHARS: usize = 160;
const MAX_TITLE_CHARS: usize = 80;
const MAX_JSON_KEYS: usize = 12;
const MAX_KEY_CHARS: usize = 40;
const MAX_FIELD_CHARS: usize = 64;
const UNKNOWN: &str = "unknown";

static LOG: OnceLock<DiagnosticsLog> = OnceLock::new();

/// Size-bounded append-only log; writes are serialized by a mutex.
struct DiagnosticsLog {
    path: PathBuf,
    max_bytes: u64,
    gate: Mutex<()>,
}

impl DiagnosticsLog {
    fn new(path: PathBuf, max_bytes: u64) -> Self {
        Self {
            path,
            max_bytes,
            gate: Mutex::new(()),
        }
    }

    fn rotated_path(&self) -> PathBuf {
        let mut name = self.path.as_os_str().to_owned();
        name.push(".1");
        PathBuf::from(name)
    }

    fn append(&self, line: &str) -> std::io::Result<()> {
        let _guard = self.gate.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(directory) = self.path.parent() {
            std::fs::create_dir_all(directory)?;
        }
        if std::fs::metadata(&self.path).is_ok_and(|meta| meta.len() >= self.max_bytes) {
            let previous = self.rotated_path();
            // Windows refuses to rename over an existing file.
            let _ = std::fs::remove_file(&previous);
            std::fs::rename(&self.path, previous)?;
        }
        let mut file = std::fs::OpenOptions::new().create(true).append(true).open(&self.path)?;
        file.write_all(format!("{line}\n").as_bytes())
    }

    /// Diagnostics must never disturb the request they describe.
    fn write(&self, line: &str) {
        let _ = self.append(line);
    }
}

/// Points the log at `<data_dir>/logs/cloud-diagnostics.log`. Until this runs
/// (and in unit tests of other modules) recording is a no-op.
pub(crate) fn init(data_dir: &Path) {
    let path = crate::startup_error::log_path(data_dir).with_file_name(LOG_FILE);
    install(&LOG, path, MAX_LOG_BYTES);
}

/// Installs the log once and writes its `startup` line, so a missing file
/// means "never initialised" rather than "no failures".
fn install(slot: &OnceLock<DiagnosticsLog>, path: PathBuf, max_bytes: u64) -> bool {
    if slot.set(DiagnosticsLog::new(path, max_bytes)).is_err() {
        return false;
    }
    if let Some(log) = slot.get() {
        let detail = format!("version={}", env!("CARGO_PKG_VERSION"));
        log.write(&line(&timestamp_now(), "app", "init", None, "startup", &detail));
    }
    true
}

fn emit(line: impl FnOnce(&str) -> String) {
    if let Some(log) = LOG.get() {
        log.write(&line(&timestamp_now()));
    }
}

/// A reqwest failure (connect, TLS, timeout, body read, client build…).
pub(crate) fn record_transport(provider: &str, stage: &str, error: &reqwest::Error) {
    emit(|timestamp| transport_line(timestamp, provider, stage, error));
}

/// A response that arrived but could not be used (unparsable or unexpected
/// shape). Only the shape of `body` is logged.
pub(crate) fn record_invalid_response(
    provider: &str,
    stage: &str,
    host: Option<&str>,
    status: Option<u16>,
    content_type: Option<&str>,
    body: &str,
) {
    emit(|timestamp| response_line(timestamp, "invalid_response", provider, stage, host, status, content_type, body));
}

/// An HTTP status the caller maps to a transport failure (408, 429, 5xx).
pub(crate) fn record_http_status(provider: &str, stage: &str, status: u16, body: &str) {
    emit(|timestamp| response_line(timestamp, "http_status", provider, stage, None, Some(status), None, body));
}

/// Any other failure with a fixed category and a short fixed-vocabulary detail.
pub(crate) fn record_note(provider: &str, stage: &str, host: Option<&str>, kind: &str, detail: &str) {
    emit(|timestamp| line(timestamp, provider, stage, host, kind, detail));
}

/// A non-reqwest failure (for example an `io::Error` while reading a body);
/// the error's source chain is logged like a transport error's.
pub(crate) fn record_error(provider: &str, stage: &str, host: Option<&str>, kind: &str, error: &(dyn Error + 'static)) {
    emit(|timestamp| {
        let detail = format!("chain={}", format_chain(&error_chain(Some(error))));
        line(timestamp, provider, stage, host, kind, &detail)
    });
}

/// Host name of a URL, for call sites that only hold the URL string.
pub(crate) fn host_of(url: &str) -> Option<String> {
    reqwest::Url::parse(url).ok()?.host_str().map(str::to_owned)
}

fn timestamp_now() -> String {
    time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_else(|_| "unknown-time".to_string())
}

fn line(timestamp: &str, provider: &str, stage: &str, host: Option<&str>, kind: &str, detail: &str) -> String {
    let provider = match (provider, host) {
        (UNKNOWN, Some(host)) => provider_for_host(host),
        _ => provider,
    };
    format!(
        "{timestamp} provider={} stage={} host={} kind={} detail={}",
        token(provider),
        token(stage),
        token(host.unwrap_or("-")),
        token(kind),
        sanitize(detail, 600),
    )
}

/// Best-effort provider label for shared-transport call sites that do not know
/// which provider they serve.
fn provider_for_host(host: &str) -> &'static str {
    let host = host.to_ascii_lowercase();
    let under = |domain: &str| host == domain || host.ends_with(&format!(".{domain}"));
    if under("baidu.com") || under("baidupcs.com") || under("bdstatic.com") {
        "baidu"
    } else if under("quark.cn") {
        "quark"
    } else if under("mypikpak.com") {
        "pikpak"
    } else {
        UNKNOWN
    }
}

fn transport_line(timestamp: &str, provider: &str, stage: &str, error: &reqwest::Error) -> String {
    let flags: Vec<&str> = [
        (error.is_timeout(), "timeout"),
        (error.is_connect(), "connect"),
        (error.is_request(), "request"),
        (error.is_body(), "body"),
        (error.is_decode(), "decode"),
        (error.is_redirect(), "redirect"),
        (error.is_builder(), "builder"),
        (error.is_status(), "status"),
    ]
    .into_iter()
    .filter_map(|(set, name)| set.then_some(name))
    .collect();
    let kind = flags.first().copied().unwrap_or("other");
    let status = error.status().map(|status| format!(" status={}", status.as_u16())).unwrap_or_default();
    // The top-level Display embeds the request URL (`without_url` semantics),
    // so only the flags describe it; the sources below carry the real cause.
    let detail = format!(
        "flags={}{status} chain={}",
        if flags.is_empty() { "none".to_owned() } else { flags.join(",") },
        format_chain(&error_chain(error.source())),
    );
    let host = error.url().and_then(|url| url.host_str().map(str::to_owned));
    line(timestamp, provider, stage, host.as_deref(), kind, &detail)
}

#[allow(clippy::too_many_arguments)]
fn response_line(
    timestamp: &str,
    kind: &str,
    provider: &str,
    stage: &str,
    host: Option<&str>,
    status: Option<u16>,
    content_type: Option<&str>,
    body: &str,
) -> String {
    let detail = format!(
        "status={} content_type={} body_len={} body={}",
        status.map_or_else(|| "-".to_owned(), |status| status.to_string()),
        content_type.map_or_else(|| "-".to_owned(), |value| token_limited(value, 80)),
        body.len(),
        body_shape(body),
    );
    line(timestamp, provider, stage, host, kind, &detail)
}

/// `empty`, `json keys=a,b`, `html title="…"` or `other`; never body text.
fn body_shape(body: &str) -> String {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return "empty".to_owned();
    }
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(trimmed) {
        return match value {
            serde_json::Value::Object(map) => {
                let keys: Vec<String> = map
                    .keys()
                    .take(MAX_JSON_KEYS)
                    .map(|key| token_limited(key, MAX_KEY_CHARS))
                    .collect();
                let more = if map.len() > MAX_JSON_KEYS { ",…" } else { "" };
                format!("json keys={}{more}", keys.join(","))
            }
            serde_json::Value::Array(_) => "json array".to_owned(),
            _ => "json scalar".to_owned(),
        };
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("<!doctype html") || lower.contains("<html") || lower.contains("<title") {
        return match html_title(trimmed, &lower) {
            Some(title) => format!("html title=\"{title}\""),
            None => "html".to_owned(),
        };
    }
    "other".to_owned()
}

/// `lower` is the ASCII-lowercased `html`, so byte offsets are shared.
fn html_title(html: &str, lower: &str) -> Option<String> {
    let open = lower.find("<title")?;
    let start = open + lower[open..].find('>')? + 1;
    let end = start + lower[start..].find("</title")?;
    let title = sanitize(&html[start..end], MAX_TITLE_CHARS);
    (!title.is_empty()).then_some(title)
}

/// Replaces every `http(s)://…` run with `<url>`.
fn redact_urls(text: &str) -> String {
    let lower = text.to_ascii_lowercase();
    let mut output = String::with_capacity(text.len());
    let mut rest = 0;
    while let Some(offset) = ["http://", "https://"].iter().filter_map(|scheme| lower[rest..].find(scheme)).min() {
        let start = rest + offset;
        output.push_str(&text[rest..start]);
        output.push_str("<url>");
        rest = text[start..]
            .find(|c: char| c.is_whitespace() || "\"'<>)]}".contains(c))
            .map_or(text.len(), |end| start + end);
    }
    output.push_str(&text[rest..]);
    output
}

/// Replaces every `?…` run (up to whitespace) with `?<query>`.
fn redact_queries(text: &str) -> String {
    let mut output = String::with_capacity(text.len());
    let mut characters = text.chars().peekable();
    while let Some(character) = characters.next() {
        output.push(character);
        if character == '?' && characters.peek().is_some_and(|next| !next.is_whitespace()) {
            output.push_str("<query>");
            while characters.next_if(|next| !next.is_whitespace()).is_some() {}
        }
    }
    output
}

/// URL- and query-free, single-line, at most `limit` characters.
fn sanitize(text: &str, limit: usize) -> String {
    let redacted = redact_queries(&redact_urls(text));
    let flat: String = redacted
        .chars()
        .map(|character| if character.is_control() { ' ' } else { character })
        .collect();
    let flat = flat.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= limit {
        return flat;
    }
    let kept: String = flat.chars().take(limit.saturating_sub(1)).collect();
    format!("{kept}…")
}

fn token_limited(text: &str, limit: usize) -> String {
    let flat = sanitize(text, limit).replace(' ', "_");
    if flat.is_empty() {
        "-".to_owned()
    } else {
        flat
    }
}

fn token(text: &str) -> String {
    token_limited(text, MAX_FIELD_CHARS)
}

/// Leading identifier of the Debug form: the type or variant name.
fn type_name(error: &(dyn Error + 'static)) -> String {
    if let Some(io) = error.downcast_ref::<std::io::Error>() {
        return format!("io::Error({:?})", io.kind());
    }
    let debug = format!("{error:?}");
    let name: String = debug.chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
    if name.is_empty() {
        "Error".to_owned()
    } else {
        name
    }
}

/// Type name and Display of each layer, outermost first, bounded in depth and
/// length.
fn error_chain(mut current: Option<&(dyn Error + 'static)>) -> Vec<String> {
    let mut layers = Vec::new();
    while let Some(error) = current {
        if layers.len() == MAX_CHAIN_DEPTH {
            layers.push("…".to_owned());
            break;
        }
        layers.push(format!("{}: {}", type_name(error), sanitize(&error.to_string(), MAX_CHAIN_CHARS)));
        current = error.source();
    }
    layers
}

fn format_chain(layers: &[String]) -> String {
    if layers.is_empty() {
        "none".to_owned()
    } else {
        layers.join(" <- ")
    }
}

#[path = "diagnostics_cloud_errors.rs"]
mod cloud_errors;
pub(crate) use cloud_errors::{record_cloud_error, record_cooldown_replay, record_ui_error};

#[cfg(test)]
#[path = "diagnostics_tests.rs"]
mod tests;
