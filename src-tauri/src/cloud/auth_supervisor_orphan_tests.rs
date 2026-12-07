use super::*;
use std::cell::Cell;

const BAIDU: CloudProvider = CloudProvider::Baidu;

/// A store like the Windows one: losing the session means being signed out.
#[derive(Default)]
struct LogoutOnLossStore(MemoryCredentialStore);
impl CredentialStore for LogoutOnLossStore {
    fn save(&self, key: &str, value: &[u8]) -> Result<(), CloudError> {
        self.0.save(key, value)
    }
    fn load(&self, key: &str) -> Result<Option<Vec<u8>>, CloudError> {
        self.0.load(key)
    }
    fn remove(&self, key: &str) -> Result<(), CloudError> {
        self.0.remove(key)
    }
    fn session_loss_means_logged_out(&self) -> bool {
        true
    }
}

fn logged_in(provider: CloudProvider) -> (AuthSupervisor, LogoutOnLossStore) {
    let supervisor = AuthSupervisor::new(|| 100, || 30);
    let store = LogoutOnLossStore::default();
    store.save(provider.key(), b"session").unwrap();
    supervisor
        .ready(&store, provider, Some("owner".into()), Some(CloudAuthMethod::Web), None)
        .unwrap();
    (supervisor, store)
}

fn read(
    supervisor: &AuthSupervisor,
    store: &impl CredentialStore,
    provider: CloudProvider,
    recovered: &Cell<bool>,
) -> Result<(), CloudError> {
    supervisor.run(
        store,
        provider,
        SessionWorkKind::Read,
        |credentials| match credentials.load(provider.key())? {
            Some(_) => Ok(()),
            None => Err(CloudError::NotAuthorized),
        },
        |_| {
            recovered.set(true);
            Ok(())
        },
    )
}

#[test]
fn a_record_without_its_session_is_reset_instead_of_silently_relogging_in() {
    let (supervisor, store) = logged_in(BAIDU);
    store.remove(BAIDU.key()).unwrap();
    let recovered = Cell::new(false);
    let result = read(&supervisor, &store, BAIDU, &recovered);
    assert!(matches!(result, Err(CloudError::NotAuthorized)));
    assert!(!recovered.get(), "an orphaned record must not start a silent re-login");
    let record = supervisor.record(&store, BAIDU).unwrap();
    assert_eq!(record.health, AuthHealth::Disconnected);
    assert_eq!(record.account_id, None);
    assert_eq!(record.next_allowed_attempt_at, None);
    assert!(is_manually_disconnected(&store, BAIDU).unwrap());
}

#[test]
fn scheduled_maintenance_also_resets_an_orphaned_record_without_work() {
    let (supervisor, store) = logged_in(CloudProvider::Quark);
    store.remove(CloudProvider::Quark.key()).unwrap();
    let result = supervisor.maintain(&store, CloudProvider::Quark, None, true, || {
        panic!("an orphaned record must not recover")
    });
    assert!(matches!(result, Err(CloudError::NotAuthorized)));
    let record = supervisor.record(&store, CloudProvider::Quark).unwrap();
    assert_eq!(record.health, AuthHealth::Disconnected);
    assert_eq!(record.next_allowed_attempt_at, None);
}

#[test]
fn startup_restore_resets_an_orphaned_record() {
    let (_first_run, store) = logged_in(BAIDU);
    store.remove(BAIDU.key()).unwrap();
    let restarted = AuthSupervisor::new(|| 200, || 30);
    restarted.restore(&store, BAIDU).unwrap();
    assert_eq!(restarted.record(&store, BAIDU).unwrap().health, AuthHealth::Disconnected);
}

#[test]
fn a_present_session_is_not_an_orphan() {
    let (supervisor, store) = logged_in(BAIDU);
    let recovered = Cell::new(false);
    read(&supervisor, &store, BAIDU, &recovered).unwrap();
    assert!(!recovered.get());
    let record = supervisor.record(&store, BAIDU).unwrap();
    assert_eq!(record.health, AuthHealth::Ready);
    assert_eq!(record.account_id.as_deref(), Some("owner"));
}

#[test]
fn a_saved_password_keeps_session_recovery_for_providers_that_support_it() {
    let provider = CloudProvider::Pikpak;
    let (supervisor, store) = logged_in(provider);
    save_password_credential(&store, CloudPasswordCredential::new(provider, "owner", "user", "secret")).unwrap();
    store.remove(provider.key()).unwrap();
    let recovered = Cell::new(false);
    let _ = read(&supervisor, &store, provider, &recovered);
    assert!(recovered.get(), "saved password recovery is an intended cold-start path");
    assert_ne!(supervisor.record(&store, provider).unwrap().health, AuthHealth::Disconnected);
}

#[test]
fn providers_without_an_account_are_left_alone() {
    let provider = CloudProvider::Gofile;
    let supervisor = AuthSupervisor::new(|| 100, || 30);
    let store = LogoutOnLossStore::default();
    supervisor.ready(&store, provider, None, None, None).unwrap();
    let result = supervisor.maintain(&store, provider, None, true, || Ok(()));
    assert!(!matches!(result, Err(CloudError::NotAuthorized)));
    assert_ne!(supervisor.record(&store, provider).unwrap().health, AuthHealth::Disconnected);
}

#[test]
fn signing_in_again_after_the_reset_becomes_ready() {
    let (supervisor, store) = logged_in(BAIDU);
    store.remove(BAIDU.key()).unwrap();
    let recovered = Cell::new(false);
    assert!(read(&supervisor, &store, BAIDU, &recovered).is_err());
    store.save(BAIDU.key(), b"fresh-session").unwrap();
    supervisor
        .ready(&store, BAIDU, Some("owner".into()), Some(CloudAuthMethod::Web), None)
        .unwrap();
    read(&supervisor, &store, BAIDU, &recovered).unwrap();
    assert!(!recovered.get());
    assert_eq!(supervisor.record(&store, BAIDU).unwrap().health, AuthHealth::Ready);
}

struct PasswordOnlyAuth {
    password_tried: Cell<bool>,
}
impl driver::ProviderAuth for PasswordOnlyAuth {
    fn recover_password(
        &mut self,
        _credential: &CloudPasswordCredential,
    ) -> Result<(CloudAccount, Vec<u8>), CloudError> {
        self.password_tried.set(true);
        Err(CloudError::AuthorizationExpired)
    }
}

#[test]
fn a_baidu_profile_on_the_login_page_still_tries_the_saved_password() {
    let store = LogoutOnLossStore::default();
    save_password_credential(&store, CloudPasswordCredential::new(BAIDU, "owner", "user", "secret")).unwrap();
    let mut auth = PasswordOnlyAuth { password_tried: Cell::new(false) };
    let result = recover_in_order(BAIDU, &store, &mut auth, true, || Err(CloudError::WebAuthorizationRequired));
    assert!(auth.password_tried.get());
    assert!(matches!(result, Err(CloudError::WebAuthorizationRequired)));
}

#[test]
fn only_the_passport_host_is_a_baidu_login_page() {
    let page = |value: &str| baidu::is_login_page(&url::Url::parse(value).unwrap());
    assert!(page("https://passport.baidu.com/v2/?login"));
    assert!(!page("https://pan.baidu.com/disk/main"));
    assert!(!page("http://passport.baidu.com/v2/?login"));
    assert!(!page("https://passport.baidu.com.evil.test/"));
}

#[test]
fn a_store_that_can_lose_a_session_keeps_the_cold_start_recovery() {
    let supervisor = AuthSupervisor::new(|| 100, || 30);
    let store = MemoryCredentialStore::default();
    store.save(BAIDU.key(), b"session").unwrap();
    supervisor
        .ready(&store, BAIDU, Some("owner".into()), Some(CloudAuthMethod::Web), None)
        .unwrap();
    store.remove(BAIDU.key()).unwrap();
    let recovered = Cell::new(false);
    let _ = read(&supervisor, &store, BAIDU, &recovered);
    assert!(recovered.get(), "the default store must still try to recover the account");
    let record = supervisor.record(&store, BAIDU).unwrap();
    assert_ne!(record.health, AuthHealth::Disconnected);
    assert_eq!(record.account_id.as_deref(), Some("owner"));
    assert!(!is_manually_disconnected(&store, BAIDU).unwrap());
}

#[test]
fn a_record_without_an_account_is_not_an_orphan() {
    let supervisor = AuthSupervisor::new(|| 100, || 30);
    let store = LogoutOnLossStore::default();
    let mut record = supervisor.record(&store, BAIDU).unwrap();
    record.health = AuthHealth::NeedsSilentRelogin;
    supervisor.save(&store, &record).unwrap();
    assert!(!supervisor.is_orphaned_record(&store, BAIDU).unwrap());
}
