use super::*;
use std::fmt;

const TS: &str = "2026-01-01T00:00:00Z";

#[derive(Debug)]
struct Layer {
    message: String,
    source: Option<Box<Layer>>,
}

impl fmt::Display for Layer {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl Error for Layer {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        self.source.as_deref().map(|layer| layer as &(dyn Error + 'static))
    }
}

fn nested(depth: usize, message: &str) -> Layer {
    (0..depth).fold(
        Layer {
            message: message.to_owned(),
            source: None,
        },
        |inner, level| Layer {
            message: format!("layer{level} {message}"),
            source: Some(Box::new(inner)),
        },
    )
}

#[test]
fn urls_and_query_strings_are_redacted_from_messages() {
    let text = "error sending request for url (https://pan.example.com/api/list?token=abc&x=1) failed; \
                retry http://10.0.0.1:8080/p/q?sig=zzz then ?leak=1 end";
    let clean = sanitize(text, 400);
    assert!(!clean.contains("pan.example.com"), "{clean}");
    assert!(!clean.contains("10.0.0.1"), "{clean}");
    for secret in ["token", "abc", "sig=", "zzz", "leak", "/api/list"] {
        assert!(!clean.contains(secret), "{secret} leaked in {clean}");
    }
    assert!(clean.contains("<url>"));
    assert!(clean.contains("end"));
}

#[test]
fn error_chain_is_bounded_in_depth_and_length() {
    let long = "x".repeat(500);
    let layers = error_chain(Some(&nested(9, &long)));
    // Six layers plus the truncation marker.
    assert_eq!(layers.len(), MAX_CHAIN_DEPTH + 1);
    assert_eq!(layers.last().map(String::as_str), Some("…"));
    for layer in &layers[..MAX_CHAIN_DEPTH] {
        assert!(layer.starts_with("Layer: "), "{layer}");
        let display = layer.trim_start_matches("Layer: ");
        assert!(display.chars().count() <= MAX_CHAIN_CHARS, "{}", display.chars().count());
    }
}

#[test]
fn io_errors_report_their_kind() {
    let error = std::io::Error::new(std::io::ErrorKind::ConnectionReset, "reset by peer");
    let layers = error_chain(Some(&error));
    assert_eq!(layers, vec!["io::Error(ConnectionReset): reset by peer".to_owned()]);
}

#[test]
fn transport_error_records_flags_and_host_without_url_parts() {
    let client = reqwest::blocking::Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .unwrap();
    let error = client
        .get("http://127.0.0.1:1/secret/path?token=abc123")
        .send()
        .expect_err("port 1 is closed");
    let entry = transport_line(TS, "quark", "list", &error);
    assert!(entry.starts_with(&format!("{TS} provider=quark stage=list host=127.0.0.1 kind=")), "{entry}");
    assert!(entry.contains("connect"), "{entry}");
    for secret in ["secret", "path", "abc123", "token", "?"] {
        assert!(!entry.contains(secret), "{secret} leaked in {entry}");
    }
    assert!(!entry.contains('\n'));
}

#[test]
fn json_bodies_log_only_top_level_key_names() {
    let body = r#"{"code":1,"message":"SECRET-VALUE","data":{"nested_key":"SECRET-NESTED"}}"#;
    let entry = response_line(TS, "invalid_response", "quark", "login_validate", Some("drive.quark.cn"), Some(200), Some("application/json"), body);
    assert!(entry.contains("body=json keys=code,data,message"), "{entry}");
    assert!(entry.contains("status=200 content_type=application/json body_len="));
    assert!(entry.contains(&format!("body_len={}", body.len())));
    for secret in ["SECRET", "nested_key"] {
        assert!(!entry.contains(secret), "{secret} leaked in {entry}");
    }
}

#[test]
fn json_key_list_is_capped() {
    let object: serde_json::Map<String, serde_json::Value> =
        (0..20).map(|index| (format!("k{index:02}"), serde_json::Value::Null)).collect();
    let shape = body_shape(&serde_json::Value::Object(object).to_string());
    assert_eq!(shape.matches(',').count(), MAX_JSON_KEYS, "{shape}");
    assert!(shape.contains("k00") && shape.contains("k11") && !shape.contains("k12"), "{shape}");
}

#[test]
fn html_bodies_log_only_a_bounded_single_line_title() {
    let body = "<!DOCTYPE html><HTML><head><TITLE>\n  Verify\nyou are human  </title></head>\
                <body>secret-session-text https://x.example/a?b=1</body></html>";
    let shape = body_shape(body);
    assert_eq!(shape, "html title=\"Verify you are human\"");

    let long = format!("<html><title>{}</title></html>", "T".repeat(300));
    let shape = body_shape(&long);
    let title = shape.trim_start_matches("html title=\"").trim_end_matches('"');
    assert_eq!(title.chars().count(), MAX_TITLE_CHARS);

    assert_eq!(body_shape("<html><body>blocked</body></html>"), "html");
}

#[test]
fn body_kinds_are_classified() {
    assert_eq!(body_shape(""), "empty");
    assert_eq!(body_shape("  \n"), "empty");
    assert_eq!(body_shape("plain text with TOKEN=abc"), "other");
    assert_eq!(body_shape("[1,2]"), "json array");
}

#[test]
fn log_lines_are_single_line_with_fixed_field_order() {
    let entry = line(TS, "baidu", "download url", Some("pan.baidu.com"), "http_status", "multi\nline\r\ndetail");
    assert_eq!(
        entry,
        format!("{TS} provider=baidu stage=download_url host=pan.baidu.com kind=http_status detail=multi line detail")
    );
}

#[test]
fn unknown_provider_is_inferred_from_the_host() {
    let entry = line(TS, UNKNOWN, "http_response", Some("drive-pc.quark.cn"), "invalid_response", "x");
    assert!(entry.contains("provider=quark"), "{entry}");
    let entry = line(TS, UNKNOWN, "http_response", Some("evilquark.cn"), "invalid_response", "x");
    assert!(entry.contains("provider=unknown"), "{entry}");
    let entry = line(TS, UNKNOWN, "response_json", None, "invalid_response", "x");
    assert!(entry.contains("provider=unknown") && entry.contains("host=-"), "{entry}");
}

#[test]
fn oversized_log_rotates_keeping_one_previous_file() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("logs").join(LOG_FILE);
    let log = DiagnosticsLog::new(path.clone(), 64);
    log.append(&"a".repeat(80)).unwrap();
    log.append("second").unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "second\n");
    let previous = log.rotated_path();
    assert!(previous.ends_with("cloud-diagnostics.log.1"));
    assert_eq!(std::fs::read_to_string(&previous).unwrap(), format!("{}\n", "a".repeat(80)));

    log.append(&"b".repeat(80)).unwrap();
    log.append("third").unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "third\n");
    // "second" shared the first file with the oversized "b" line.
    assert_eq!(std::fs::read_to_string(&previous).unwrap(), format!("second\n{}\n", "b".repeat(80)));
    assert_eq!(std::fs::read_dir(path.parent().unwrap()).unwrap().count(), 2);
}

#[test]
fn log_directory_is_the_startup_error_logs_directory() {
    let data = Path::new("data");
    let startup = crate::startup_error::log_path(data);
    assert_eq!(startup.with_file_name(LOG_FILE), data.join("logs").join(LOG_FILE));
}

#[test]
fn write_failures_are_silent() {
    let directory = tempfile::tempdir().unwrap();
    let blocker = directory.path().join("blocker");
    std::fs::write(&blocker, "not a directory").unwrap();
    let log = DiagnosticsLog::new(blocker.join("logs").join(LOG_FILE), MAX_LOG_BYTES);
    assert!(log.append("entry").is_err());
    log.write("entry");
    // Recording before `init` is also a no-op.
    record_note("quark", "list", None, "note", "detail");
}
