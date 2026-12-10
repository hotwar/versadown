//! Xunlei authentication plugin. Observe the official browser protocol,
//! validate the candidate with the drive client, then persist atomically.
use super::*;

pub(crate) const INITIALIZE: &str = concat!(
    include_str!("xunlei_auth/signing.js"), "\n",
    include_str!("xunlei_auth/observer.js")
);
pub(crate) const PASSWORD: &str = include_str!("xunlei_auth/password.js");
pub(crate) const SNAPSHOT: &str = r#"(() => {
  if (location.origin !== 'https://pan.xunlei.com') return {pending:true};
  return window.__versadownXunleiAuth?.snapshot() || {authorization_error:'plugin_update_required'};
})()"#;

pub(super) fn complete(
    input: &WebAuthorizationInput,
    store: &impl CredentialStore,
    http: &impl CloudHttpTransport,
) -> Result<CloudAccount, CloudError> {
    let value = &input.storage;
    if value["authorization_error"].as_str() == Some("plugin_update_required") {
        return Err(CloudError::Provider("迅雷云盘插件需要更新".into()));
    }
    if value["pending"] == true || value.is_null() {
        return Err(CloudError::AuthorizationPending);
    }
    if value["schema"] != 1 {
        return Err(CloudError::Provider("迅雷云盘插件需要更新".into()));
    }
    let field = |name: &str| required(value, name).map_err(|_| CloudError::InvalidResponse);
    let profile = xunlei::XunleiClientProfile {
        client_id: field("client_id")?,
        device_id: field("device_id")?,
        client_version: field("client_version")?,
        package_name: field("package_name")?,
        user_agent: field("user_agent")?,
        client_secret: String::new(),
        signing_recipe: None,
    };
    if !profile.is_modern_web() || !profile.is_drive_complete() {
        return Err(CloudError::Provider("迅雷云盘插件需要更新".into()));
    }
    let mut session = xunlei::XunleiSession::from_web_authorization(
        field("access_token")?,
        value["refresh_token"].as_str().unwrap_or_default(),
        field("user_id")?,
        "",
        profile,
        value["expires_at"]
            .as_u64()
            .ok_or(CloudError::InvalidResponse)?,
    )?;
    session.web_security = serde_json::from_value(value["web_security"].clone())
        .map_err(|_| CloudError::InvalidResponse)?;
    let salts = serde_json::from_value::<Vec<String>>(value["signing_salts"].clone())
        .unwrap_or_default();
    diagnostics::record_note("xunlei", "authorization_capability", None, "candidate",
        &format!("recipe_steps={} observed_signature={} snapshot_fields={} bundle_chunks={} bundle_modules={} graph_ready={}", salts.len(),
            !session.web_security.captcha_sign.is_empty(), value.as_object().map_or(0, |map| map.len()),
            value["signing_diagnostic"]["chunks"].as_u64().unwrap_or(0),
            value["signing_diagnostic"]["modules"].as_u64().unwrap_or(0),
            value["signing_diagnostic"]["stage"].as_str() == Some("ready")));
    session.auth_method = input.auth_method;
    let client = xunlei::XunleiClient::new(session, http);
    if let Err(error) = client.verify_web_signing_recipe(salts) {
        diagnostics::record_cloud_error("xunlei", "authorization_capability", "post_files_ticket=false", &error);
        return Err(error);
    }
    // A cached browser root ticket may have exceeded our conservative local
    // lifetime. Prove the recipe first so root validation can renew that ticket.
    client.directory("0")?;
    let account = client.web_account()?;
    diagnostics::record_note("xunlei", "authorization_capability", None, "verified", "post_files_ticket=true");
    save_provider_session(CloudProvider::Xunlei, store, &client.session())?;
    Ok(account)
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Root {
        reject: bool,
    }
    impl CloudHttpTransport for Root {
        fn send(&self, r: CloudHttpRequest) -> Result<CloudHttpResponse, CloudError> {
            if r.method == "POST" {
                assert!(r.url.ends_with("/v1/shield/captcha/init"));
                let body: serde_json::Value = serde_json::from_str(r.body.as_deref().unwrap()).unwrap();
                assert!(matches!(body["action"].as_str(), Some("POST:/drive/v1/files" | "GET:/drive/v1/files")));
                if body["action"] == "POST:/drive/v1/files" { assert_eq!(body["captcha_token"], ""); }
                else { assert_eq!(body["captcha_token"], "verified-post-ticket"); }
                assert!(!body["meta"]["captcha_sign"].as_str().unwrap().is_empty());
                let ticket = if body["action"] == "POST:/drive/v1/files" { "verified-post-ticket" } else { "verified-root-ticket" };
                return Ok(CloudHttpResponse { status:200, body:serde_json::json!({"captcha_token":ticket,"expires_in":600}).to_string(), ..Default::default() });
            }
            assert_eq!(r.method, "GET");
            let shares = r.url.starts_with("https://api-pan.xunlei.com/drive/v1/share/list?");
            assert!(shares || r.url.starts_with("https://api-pan.xunlei.com/drive/v1/files?"));
            assert_eq!(r.headers["Authorization"], "Bearer official-access");
            assert!(matches!(r.headers["X-Captcha-Token"].as_str(), "official-ticket" | "verified-root-ticket"));
            Ok(CloudHttpResponse {
                status: if self.reject { 401 } else { 200 },
                body: if self.reject {
                    r#"{"error":"unauthenticated"}"#
                } else if shares {
                    r#"{"data":[]}"#
                } else {
                    r#"{"files":[]}"#
                }
                .into(),
                ..Default::default()
            })
        }
    }
    fn candidate(method: CloudAuthMethod) -> WebAuthorizationInput {
        WebAuthorizationInput {
            auth_method: method,
            storage: serde_json::json!({
                "schema":1,"user_id":"user","access_token":"official-access","expires_at":4_000_000_000u64,
                "client_id":"Xqp0kJBXWhwaTpB6","device_id":"official-device","client_version":"future-version",
                "package_name":"pan.xunlei.com","user_agent":"Official browser", "signing_salts":["fixture-step"],
                "web_security":{"captcha_token":"official-ticket","expires_at":4_000_000_000u64,"action":"GET:/drive/v1/files",
                    "captcha_sign":"synthetic-signature","timestamp":std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis().to_string(),
                    "client_version":"future-version","package_name":"pan.xunlei.com"}
            }),
            ..Default::default()
        }
    }
    #[test]
    fn both_login_methods_validate_root_before_saving() {
        for method in [CloudAuthMethod::Web, CloudAuthMethod::Password] {
            let store = MemoryCredentialStore::default();
            let account = complete(&candidate(method), &store, &Root { reject: false }).unwrap();
            assert_eq!(account.auth_method, method);
            assert_eq!(account.id, "user");
            assert!(store.load("xunlei").unwrap().is_some());
            let restored = ProviderRegistry::global()
                .driver(CloudProvider::Xunlei, &store, &Root { reject: false })
                .account()
                .unwrap();
            assert_eq!(restored.auth_method, method);
        }
    }
    #[test]
    fn valid_root_ticket_completes_both_login_methods_without_signing_metadata() {
        for method in [CloudAuthMethod::Web, CloudAuthMethod::Password] {
            let store = MemoryCredentialStore::default();
            let mut input = candidate(method);
            input.storage["web_security"]["captcha_sign"] = "".into();
            let http = Root { reject: false };

            let account = complete(&input, &store, &http).unwrap();
            assert_eq!(account.auth_method, method);
            let mut driver = ProviderRegistry::global().driver(CloudProvider::Xunlei, &store, &http);
            assert!(driver.list_shares().unwrap().is_empty());
        }
    }
    #[test]
    fn rejected_root_preserves_previous_account() {
        let store = MemoryCredentialStore::default();
        store.save("xunlei", b"previous").unwrap();
        assert!(complete(
            &candidate(CloudAuthMethod::Web),
            &store,
            &Root { reject: true }
        )
        .is_err());
        assert_eq!(store.load("xunlei").unwrap().unwrap(), b"previous");
    }
    #[test]
    fn absent_or_oversized_signing_graph_never_sends_a_request_or_replaces_the_account() {
        struct NoRequest;
        impl CloudHttpTransport for NoRequest {
            fn send(&self, _: CloudHttpRequest) -> Result<CloudHttpResponse, CloudError> {
                panic!("invalid signing graph must be rejected before contacting Xunlei");
            }
        }
        for salts in [
            serde_json::Value::Null,
            serde_json::json!([]),
            serde_json::json!(vec![""; 65]),
            serde_json::json!(["x".repeat(257)]),
        ] {
            let store = MemoryCredentialStore::default();
            store.save("xunlei", b"previous").unwrap();
            let mut input = candidate(CloudAuthMethod::Web);
            input.storage["signing_salts"] = salts;
            assert!(matches!(complete(&input, &store, &NoRequest),
                Err(CloudError::XunleiVerificationUnavailable("metadata_missing"))));
            assert_eq!(store.load("xunlei").unwrap().unwrap(), b"previous");
        }
    }
    #[test]
    fn authorization_requires_a_server_accepted_fresh_signature_even_without_observed_metadata() {
        struct Probe { reject: bool, requests: std::sync::Mutex<Vec<String>> }
        impl CloudHttpTransport for Probe {
            fn send(&self, r: CloudHttpRequest) -> Result<CloudHttpResponse, CloudError> {
                self.requests.lock().unwrap().push(if r.method == "POST" {
                    let body: serde_json::Value = serde_json::from_str(r.body.as_deref().unwrap()).unwrap();
                    body["action"].as_str().unwrap().into()
                } else { "validated-root".into() });
                if self.reject && r.method == "POST" {
                    return Ok(CloudHttpResponse { status:403, body:r#"{"error":"captcha_invalid"}"#.into(), ..Default::default() });
                }
                Root { reject:false }.send(r)
            }
        }
        for fixture_source in [
            include_str!("../../../../../scripts/fixtures/xunlei-signing-1.93.44.json"),
            include_str!("../../../../../scripts/fixtures/xunlei-signing-1.93.49.json"),
        ] {
            let fixture: serde_json::Value = serde_json::from_str(fixture_source).unwrap();
            for method in [CloudAuthMethod::Web, CloudAuthMethod::Password] {
                for (rejected, expired_root) in [(false, false), (true, false), (false, true)] {
                    let store = MemoryCredentialStore::default();
                    store.save("xunlei", b"previous").unwrap();
                    let mut input = candidate(method);
                    input.storage["client_version"] = fixture["version"].clone();
                    input.storage["device_id"] = "proof-device".into();
                    input.storage["signing_salts"] = fixture["salts"].clone();
                    input.storage["web_security"]["client_version"] = fixture["version"].clone();
                    input.storage["web_security"]["timestamp"] = "".into();
                    input.storage["web_security"]["captcha_sign"] = "".into();
                    if expired_root { input.storage["web_security"]["expires_at"] = 1.into(); }
                    let http = Probe { reject:rejected, requests:Default::default() };
                    let result = complete(&input, &store, &http);
                    if rejected {
                        assert!(result.is_err());
                        assert_eq!(*http.requests.lock().unwrap(), vec!["POST:/drive/v1/files"]);
                        assert_eq!(store.load("xunlei").unwrap().unwrap(), b"previous");
                        continue;
                    }
                    assert_eq!(result.unwrap().auth_method, method);
                    assert_eq!(*http.requests.lock().unwrap(), if expired_root {
                        vec!["POST:/drive/v1/files", "GET:/drive/v1/files", "validated-root"]
                    } else { vec!["POST:/drive/v1/files", "validated-root"] });
                    let saved: xunlei::XunleiSession = load_provider_session(CloudProvider::Xunlei, &store).unwrap();
                    assert!(saved.profile.signing_recipe.is_some());
                    assert_eq!(saved.profile.web_captcha_signature("2000000000000").as_deref(),
                        Some(fixture["vector"]["signature"].as_str().unwrap_or("1.20e116700f40a32076336f8a7c58f5df")));
                }
            }
        }
    }
    #[test]
    fn incompatible_capture_has_the_requested_message() {
        let input = WebAuthorizationInput {
            storage: serde_json::json!({"authorization_error":"plugin_update_required"}),
            ..Default::default()
        };
        assert!(
            matches!(complete(&input,&MemoryCredentialStore::default(),&Root{reject:false}),Err(CloudError::Provider(m)) if m=="迅雷云盘插件需要更新")
        );
    }
}
