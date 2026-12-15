use super::*;
use crate::cloud::diagnostics::{install, DiagnosticsLog, LOG_FILE};
use std::sync::OnceLock;

#[test]
fn fixed_transport_labels_are_logged_and_dynamic_text_is_not() {
    let fixed = describe(&CloudError::Transport("连接失败".into()));
    assert_eq!(fixed, "variant=Transport transport=连接失败");

    for dynamic in [
        "百度网盘暂时不可用（HTTP 503）",
        "https://secret.example/?token=do-not-leak",
        "account alice@example.com",
        "",
    ] {
        let text = describe(&CloudError::Transport(dynamic.into()));
        assert_eq!(text, "variant=Transport", "{dynamic}");
    }
}

#[test]
fn other_variants_log_only_their_name() {
    assert_eq!(describe(&CloudError::InvalidResponse), "variant=InvalidResponse");
    assert_eq!(
        describe(&CloudError::Provider("secret provider message".into())),
        "variant=Provider"
    );
    assert_eq!(
        describe(&CloudError::InvalidInput("alice@example.com".into())),
        "variant=InvalidInput"
    );
}

#[test]
fn identical_conditions_are_throttled_for_thirty_seconds() {
    let start = Instant::now();
    let mut throttle = Throttle::default();
    assert!(throttle.admit("network_error", "variant=Transport", start));
    assert!(!throttle.admit("network_error", "variant=Transport", start + Duration::from_secs(29)));
    // A different condition is independent.
    assert!(throttle.admit("invalid_response", "variant=InvalidResponse", start + Duration::from_secs(1)));
    assert!(throttle.admit("network_error", "variant=Transport", start + Duration::from_secs(30)));
    // Expired keys are pruned, so the map stays bounded.
    assert!(throttle.admit("x", "y", start + Duration::from_secs(120)));
    assert_eq!(throttle.seen.len(), 1);
}

#[test]
fn cooldown_replay_line_has_the_documented_shape() {
    let entry = cooldown_replay_line("2026-01-01T00:00:00Z", "baidu", "network", 1234, 2, "NeedsSilentRelogin");
    assert_eq!(
        entry,
        "2026-01-01T00:00:00Z provider=baidu stage=cooldown_replay host=- kind=deferred_network \
         detail=remaining_secs=1234 consecutive_failures=2 health=NeedsSilentRelogin"
    );
}

#[test]
fn startup_line_is_written_once() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("logs").join(LOG_FILE);
    let slot = OnceLock::<DiagnosticsLog>::new();
    assert!(install(&slot, path.clone(), 1024));
    assert!(!install(&slot, path.clone(), 1024));
    let text = std::fs::read_to_string(&path).unwrap();
    assert_eq!(text.lines().count(), 1, "{text}");
    assert!(text.contains(" provider=app stage=init host=- kind=startup detail=version="), "{text}");
    assert!(text.contains(env!("CARGO_PKG_VERSION")));
}
