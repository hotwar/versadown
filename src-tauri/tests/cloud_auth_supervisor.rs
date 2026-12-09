use versadown_lib::cloud::{auth_supervisor::*, *};
use std::sync::{
    atomic::{AtomicI64, AtomicUsize, Ordering},
    Arc,
};

fn fixture(now: i64, jitter: i64) -> (AuthSupervisor, Arc<AtomicI64>, MemoryCredentialStore) {
    let clock = Arc::new(AtomicI64::new(now));
    let read = clock.clone();
    (
        AuthSupervisor::new(move || read.load(Ordering::SeqCst), move || jitter),
        clock,
        MemoryCredentialStore::default(),
    )
}

#[test]
fn review_account_replacement_never_replays_an_old_read_on_the_new_account() {
    let (supervisor, _, store) = fixture(1000, 30);
    let provider = CloudProvider::Aliyun;
    store.save(provider.key(), b"account-A").unwrap();
    supervisor
        .ready(&store, provider, Some("A".into()), None, None)
        .unwrap();
    let started = std::sync::Barrier::new(2);
    let replaced = std::sync::Barrier::new(2);
    let calls = AtomicUsize::new(0);
    std::thread::scope(|scope| {
        let operation = scope.spawn(|| {
            supervisor.run(
                &store,
                provider,
                SessionWorkKind::Read,
                |snapshot| {
                    let count = calls.fetch_add(1, Ordering::SeqCst);
                    if count == 0 {
                        assert_eq!(snapshot.load(provider.key())?.unwrap(), b"account-A");
                        started.wait();
                        replaced.wait();
                        Err(CloudError::AuthorizationExpired)
                    } else {
                        Ok(snapshot.load(provider.key())?.unwrap())
                    }
                },
                |_| panic!("account replacement is not a refresh"),
            )
        });
        started.wait();
        supervisor
            .with_provider(provider, || store.save(provider.key(), b"account-B"))
            .unwrap();
        supervisor
            .ready(&store, provider, Some("B".into()), None, None)
            .unwrap();
        replaced.wait();
        assert!(matches!(
            operation.join().unwrap(),
            Err(CloudError::NotAuthorized | CloudError::AuthorizationExpired)
        ));
    });
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}

#[test]
fn review_refresh_publication_never_exposes_new_session_with_old_revision() {
    let (supervisor, _, store) = fixture(1000, 30);
    let provider = CloudProvider::Aliyun;
    store.save(provider.key(), b"old-token").unwrap();
    supervisor
        .ready(&store, provider, Some("A".into()), None, None)
        .unwrap();
    let written = std::sync::Barrier::new(2);
    let release = std::sync::Barrier::new(2);
    std::thread::scope(|scope| {
        let refresh = scope.spawn(|| {
            supervisor.maintain(&store, provider, None, true, || {
                store.save(provider.key(), b"new-token")?;
                written.wait();
                release.wait();
                Ok(())
            })
        });
        written.wait();
        let (tx, rx) = std::sync::mpsc::channel();
        let supervisor = &supervisor;
        let store = &store;
        let read = scope.spawn(move || {
            tx.send(supervisor.run(
                store,
                provider,
                SessionWorkKind::Read,
                |snapshot| snapshot.load(provider.key()),
                |_| panic!(),
            ))
            .unwrap();
        });
        let observed = rx.recv_timeout(std::time::Duration::from_secs(2));
        release.wait();
        refresh.join().unwrap().unwrap();
        read.join().unwrap();
        assert_eq!(observed.unwrap().unwrap().unwrap(), b"old-token");
    });
    let latest = supervisor
        .run(
            &store,
            provider,
            SessionWorkKind::Read,
            |snapshot| snapshot.load(provider.key()),
            |_| panic!(),
        )
        .unwrap()
        .unwrap();
    assert_eq!(latest, b"new-token");
}

#[test]
fn review_captcha_on_the_second_read_persists_risk_blocked_without_a_third_read() {
    let (supervisor, _, store) = fixture(1000, 30);
    let provider = CloudProvider::Pikpak;
    store.save(provider.key(), b"old").unwrap();
    let calls = AtomicUsize::new(0);
    let result: Result<(), _> = supervisor.run(
        &store,
        provider,
        SessionWorkKind::Read,
        |_| {
            if calls.fetch_add(1, Ordering::SeqCst) == 0 {
                Err(CloudError::AuthorizationExpired)
            } else {
                Err(CloudError::CaptchaRequired)
            }
        },
        |_| store.save(provider.key(), b"renewed"),
    );
    assert!(matches!(result, Err(CloudError::CaptchaRequired)));
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    assert_eq!(
        supervisor.record(&store, provider).unwrap().health,
        AuthHealth::RiskBlocked
    );
}

#[test]
fn web_authorization_required_uses_saved_password_before_requesting_user_login() {
    use versadown_lib::cloud::driver::ProviderAuth;

    struct SavedPassword<'a>(&'a AtomicUsize);
    impl ProviderAuth for SavedPassword<'_> {
        fn refresh_session(&mut self) -> Result<bool, CloudError> {
            Ok(false)
        }

        fn recover_password(
            &mut self,
            credential: &CloudPasswordCredential,
        ) -> Result<(CloudAccount, Vec<u8>), CloudError> {
            assert_eq!(credential.username(), "alice");
            assert_eq!(credential.password(), "secret");
            self.0.fetch_add(1, Ordering::SeqCst);
            Ok((
                CloudAccount {
                    provider: CloudProvider::Pikpak,
                    id: "account-a".into(),
                    display_name: "Alice".into(),
                    auth_method: CloudAuthMethod::Password,
                },
                b"renewed-session".to_vec(),
            ))
        }
    }

    let (supervisor, _, store) = fixture(1000, 30);
    let provider = CloudProvider::Pikpak;
    store.save(provider.key(), b"expired-session").unwrap();
    save_password_credential(
        &store,
        CloudPasswordCredential::new(provider, "account-a", "alice", "secret"),
    )
    .unwrap();
    supervisor
        .ready(&store, provider, Some("account-a".into()), None, None)
        .unwrap();
    let password_logins = AtomicUsize::new(0);
    let reads = AtomicUsize::new(0);

    let result = supervisor.run(
        &store,
        provider,
        SessionWorkKind::Read,
        |snapshot| {
            reads.fetch_add(1, Ordering::SeqCst);
            if snapshot.load(provider.key())?.as_deref() == Some(b"renewed-session") {
                Ok(())
            } else {
                Err(CloudError::WebAuthorizationRequired)
            }
        },
        |phase| {
            recover_in_order(
                provider,
                &store,
                &mut SavedPassword(&password_logins),
                phase,
                || panic!("successful saved-password login must not require a browser profile"),
            )
        },
    );

    assert!(result.is_ok(), "{result:?}");
    assert_eq!(password_logins.load(Ordering::SeqCst), 1);
    assert_eq!(reads.load(Ordering::SeqCst), 2);
}

#[test]
fn review_proactive_auth_failure_can_continue_to_profile_in_the_same_run() {
    use versadown_lib::cloud::driver::ProviderAuth;
    struct Rejected<'a>(&'a AtomicUsize);
    impl ProviderAuth for Rejected<'_> {
        fn refresh_session(&mut self) -> Result<bool, CloudError> {
            self.0.fetch_add(1, Ordering::SeqCst);
            Err(CloudError::AuthorizationExpired)
        }
    }
    for provider in [CloudProvider::Aliyun, CloudProvider::Xunlei] {
        let (supervisor, clock, store) = fixture(1000, 30);
        store
            .save(provider.key(), br#"{"expires_at":2000}"#)
            .unwrap();
        supervisor
            .ready(&store, provider, Some("A".into()), None, Some(2000))
            .unwrap();
        clock.store(1670, Ordering::SeqCst);
        let refreshes = AtomicUsize::new(0);
        let profiles = AtomicUsize::new(0);
        let reads = AtomicUsize::new(0);
        let result = supervisor.run(
            &store,
            provider,
            SessionWorkKind::Read,
            |snapshot| {
                reads.fetch_add(1, Ordering::SeqCst);
                if snapshot.load(provider.key())?.as_deref() == Some(b"profile-session") {
                    Ok(())
                } else {
                    Err(CloudError::AuthorizationExpired)
                }
            },
            |phase| {
                recover_in_order(provider, &store, &mut Rejected(&refreshes), phase, || {
                    profiles.fetch_add(1, Ordering::SeqCst);
                    store.save(provider.key(), b"profile-session")?;
                    Ok(true)
                })
            },
        );
        assert!(result.is_ok(), "{provider:?}: {result:?}");
        assert_eq!(refreshes.load(Ordering::SeqCst), 1);
        assert_eq!(profiles.load(Ordering::SeqCst), 1);
        assert_eq!(reads.load(Ordering::SeqCst), 2);
    }
}

#[test]
fn review_failed_profile_continuation_cannot_escape_backoff_in_another_run_or_restart() {
    let (supervisor, clock, store) = fixture(1000, 30);
    let provider = CloudProvider::Aliyun;
    store
        .save(provider.key(), br#"{"expires_at":2000}"#)
        .unwrap();
    supervisor
        .ready(&store, provider, Some("A".into()), None, Some(2000))
        .unwrap();
    clock.store(1670, Ordering::SeqCst);
    let phases = std::sync::Mutex::new(Vec::new());
    let result: Result<(), _> = supervisor.run(
        &store,
        provider,
        SessionWorkKind::Mutation,
        |snapshot| {
            snapshot.save(provider.key(), br#"{"expires_at":2000,"ticket":"rotated"}"#)?;
            Err(CloudError::AuthorizationExpired)
        },
        |phase| {
            phases.lock().unwrap().push(phase);
            Err(CloudError::WebAuthorizationRequired)
        },
    );
    assert!(matches!(result, Err(CloudError::WebAuthorizationRequired)));
    let phases = phases.into_inner().unwrap();
    assert_eq!(phases.len(), 2);
    assert!(phases[0] == RecoveryPhase::Proactive && phases[1] == RecoveryPhase::ProfileOnly);
    let record = supervisor.record(&store, provider).unwrap();
    assert_eq!(record.consecutive_failures, 1);
    assert_eq!(record.next_allowed_attempt_at, Some(1970));
    let restarted = AuthSupervisor::new(|| 1700, || 30);
    restarted.restore(&store, provider).unwrap();
    for current in [&supervisor, &restarted] {
        let result: Result<(), _> = current.run(
            &store,
            provider,
            SessionWorkKind::Read,
            |_| Err(CloudError::AuthorizationExpired),
            |_| panic!("persisted backoff must apply"),
        );
        assert!(matches!(result, Err(CloudError::WebAuthorizationRequired)));
        assert_eq!(
            current
                .record(&store, provider)
                .unwrap()
                .consecutive_failures,
            1
        );
    }
}

#[test]
fn rotated_read_keeps_its_same_run_profile_continuation() {
    rotated_operation_continues_profile(SessionWorkKind::Read);
}

#[test]
fn rotated_mutation_continues_profile_without_replaying_the_mutation() {
    rotated_operation_continues_profile(SessionWorkKind::Mutation);
}

fn rotated_operation_continues_profile(kind: SessionWorkKind) {
    let (supervisor, clock, store) = fixture(1000, 30);
    let provider = CloudProvider::Xunlei;
    store
        .save(provider.key(), br#"{"expires_at":2000}"#)
        .unwrap();
    supervisor
        .ready(&store, provider, Some("A".into()), None, Some(2000))
        .unwrap();
    clock.store(1670, Ordering::SeqCst);
    let calls = AtomicUsize::new(0);
    let phases = std::sync::Mutex::new(Vec::new());
    let result = supervisor.run(
        &store,
        provider,
        kind,
        |snapshot| {
            let call = calls.fetch_add(1, Ordering::SeqCst);
            if call == 0 {
                snapshot.save(provider.key(), br#"{"expires_at":2000,"ticket":"rotated"}"#)?;
                Err(CloudError::AuthorizationExpired)
            } else {
                assert_eq!(snapshot.load(provider.key())?.unwrap(), b"profile-session");
                Ok(())
            }
        },
        |phase| {
            phases.lock().unwrap().push(phase);
            match phase {
                RecoveryPhase::Proactive => Err(CloudError::WebAuthorizationRequired),
                RecoveryPhase::ProfileOnly => store.save(provider.key(), b"profile-session"),
                RecoveryPhase::AuthFailure
                | RecoveryPhase::OperationVerification
                | RecoveryPhase::BaiduUploadToken => {
                    panic!("the same attempt must continue at profile only")
                }
            }
        },
    );
    assert_eq!(
        store.load(provider.key()).unwrap().unwrap(),
        b"profile-session"
    );
    let phases = phases.into_inner().unwrap();
    assert!(phases == [RecoveryPhase::Proactive, RecoveryPhase::ProfileOnly]);
    match kind {
        SessionWorkKind::Read => {
            result.unwrap();
            assert_eq!(calls.load(Ordering::SeqCst), 2);
        }
        SessionWorkKind::Mutation => {
            assert!(matches!(
                result,
                Err(CloudError::SessionRenewedRetryOperation)
            ));
            assert_eq!(calls.load(Ordering::SeqCst), 1);
        }
        SessionWorkKind::Logout => unreachable!(),
    }
    let record = supervisor.record(&store, provider).unwrap();
    assert_eq!(record.health, AuthHealth::Ready);
    assert_eq!(record.consecutive_failures, 0);
    assert_eq!(record.next_allowed_attempt_at, None);
}

#[test]
fn rotated_profile_continuation_rejects_changed_owner_lineage_or_attempt() {
    for change in ["account", "lineage", "failures", "deadline", "risk"] {
        let (supervisor, clock, store) = fixture(1000, 30);
        let provider = CloudProvider::Aliyun;
        let initial = br#"{"expires_at":2000}"#;
        store.save(provider.key(), initial).unwrap();
        supervisor
            .ready(&store, provider, Some("A".into()), None, Some(2000))
            .unwrap();
        clock.store(1670, Ordering::SeqCst);
        let calls = AtomicUsize::new(0);
        let phases = std::sync::Mutex::new(Vec::new());
        let result: Result<(), _> = supervisor.run(
            &store,
            provider,
            SessionWorkKind::Read,
            |snapshot| {
                assert_eq!(
                    calls.fetch_add(1, Ordering::SeqCst),
                    0,
                    "{change}: invalid continuation must not retry"
                );
                match change {
                    "account" => {
                        store.save(provider.key(), b"account-B")?;
                        supervisor.ready(&store, provider, Some("B".into()), None, None)?;
                    }
                    "lineage" => {
                        for bytes in [b"other-session".as_slice(), initial.as_slice()] {
                            store.save(provider.key(), bytes)?;
                            supervisor.run(
                                &store,
                                provider,
                                SessionWorkKind::Read,
                                |current| current.load(provider.key()),
                                |_| panic!("no recovery"),
                            )?;
                        }
                    }
                    _ => {
                        let mut record = supervisor.record(&store, provider)?;
                        match change {
                            "failures" => record.consecutive_failures += 1,
                            "deadline" => record.next_allowed_attempt_at = Some(2270),
                            "risk" => record.health = AuthHealth::RiskBlocked,
                            _ => unreachable!(),
                        }
                        store.save(
                            "cloud-auth-maintenance-aliyun",
                            &serde_json::to_vec(&record).unwrap(),
                        )?;
                    }
                }
                snapshot.save(provider.key(), br#"{"expires_at":2000,"ticket":"rotated"}"#)?;
                Err(CloudError::AuthorizationExpired)
            },
            |phase| {
                phases.lock().unwrap().push(phase);
                assert!(
                    phase == RecoveryPhase::Proactive,
                    "{change}: no profile grant"
                );
                Err(CloudError::WebAuthorizationRequired)
            },
        );
        assert!(
            matches!(
                result,
                Err(CloudError::NotAuthorized | CloudError::WebAuthorizationRequired)
            ),
            "{change}: {result:?}"
        );
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(phases.into_inner().unwrap().len(), 1);
    }
}

#[test]
fn review_logout_and_relogin_of_the_same_account_does_not_revive_an_old_operation() {
    let (supervisor, _, store) = fixture(1000, 30);
    let provider = CloudProvider::Pikpak;
    store.save(provider.key(), b"old").unwrap();
    supervisor
        .ready(&store, provider, Some("A".into()), None, None)
        .unwrap();
    let calls = AtomicUsize::new(0);
    let result: Result<(), _> = supervisor.run(
        &store,
        provider,
        SessionWorkKind::Mutation,
        |_| {
            calls.fetch_add(1, Ordering::SeqCst);
            store.remove(provider.key())?;
            supervisor.disconnect(&store, provider)?;
            store.save(provider.key(), b"new-login")?;
            supervisor.ready(&store, provider, Some("A".into()), None, None)?;
            Err(CloudError::AuthorizationExpired)
        },
        |_| panic!(),
    );
    assert!(matches!(result, Err(CloudError::NotAuthorized)));
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}

#[test]
fn known_expiry_is_scheduled_before_eighty_percent_or_five_minutes_with_bounded_jitter() {
    for (expires, jitter, expected) in [
        (11000, 30, 8970),
        (2000, 120, 1580),
        (11000, -1, 8970),
        (11000, 999, 8880),
    ] {
        let (supervisor, clock, store) = fixture(1000, jitter);
        let provider = CloudProvider::Pikpak;
        supervisor
            .ready(
                &store,
                provider,
                Some("account".into()),
                Some(CloudAuthMethod::Password),
                Some(expires),
            )
            .unwrap();
        let record = supervisor.record(&store, provider).unwrap();
        assert_eq!(record.next_refresh_at, Some(expected));
        assert_eq!(record.health, AuthHealth::Ready);
        clock.store(expected - 1, Ordering::SeqCst);
        assert!(!supervisor.is_due(&store, provider).unwrap());
        clock.store(expected, Ordering::SeqCst);
        assert!(supervisor.is_due(&store, provider).unwrap());
        supervisor
            .maintain(&store, provider, None, false, || {
                assert_eq!(
                    supervisor.record(&store, provider)?.health,
                    AuthHealth::Refreshing
                );
                Ok(())
            })
            .unwrap();
        assert_eq!(
            supervisor.record(&store, provider).unwrap().health,
            AuthHealth::Ready
        );
    }
}

#[test]
fn cookie_sessions_have_no_timer_keepalive_even_with_expiry_metadata() {
    let (supervisor, _, store) = fixture(1000, 30);
    for provider in [
        CloudProvider::Quark,
        CloudProvider::Baidu,
        CloudProvider::Uc,
    ] {
        supervisor
            .ready(
                &store,
                provider,
                None,
                Some(CloudAuthMethod::Web),
                Some(1001),
            )
            .unwrap();
        assert_eq!(
            supervisor.record(&store, provider).unwrap().next_refresh_at,
            None
        );
        assert!(!supervisor.is_due(&store, provider).unwrap());
    }
}

#[test]
fn failed_attempts_persist_escalating_backoff_across_restart_and_success_resets_it() {
    let (supervisor, clock, store) = fixture(1000, 30);
    let provider = CloudProvider::Pikpak;
    for (attempt, now, next) in [(1, 1000, 1300), (2, 1300, 3100), (3, 3100, 10300)] {
        clock.store(now, Ordering::SeqCst);
        assert!(matches!(
            supervisor.maintain(&store, provider, None, true, || Err(
                CloudError::AuthorizationExpired
            )),
            Err(CloudError::AuthorizationExpired)
        ));
        let record = supervisor.record(&store, provider).unwrap();
        assert_eq!(record.consecutive_failures, attempt);
        assert_eq!(record.next_allowed_attempt_at, Some(next));
        let read = clock.clone();
        let restarted = AuthSupervisor::new(move || read.load(Ordering::SeqCst), || 30);
        let result = restarted.maintain(&store, provider, None, true, || {
            panic!("backoff must survive restart")
        });
        assert!(matches!(result, Err(CloudError::WebAuthorizationRequired)));
    }
    clock.store(10300, Ordering::SeqCst);
    assert!(matches!(
        supervisor.maintain(&store, provider, None, true, || panic!(
            "three failures need user authorization"
        )),
        Err(CloudError::WebAuthorizationRequired)
    ));
    supervisor
        .ready(
            &store,
            provider,
            Some("new-account".into()),
            Some(CloudAuthMethod::Web),
            Some(20000),
        )
        .unwrap();
    let record = supervisor.record(&store, provider).unwrap();
    assert_eq!(record.consecutive_failures, 0);
    assert_eq!(record.next_allowed_attempt_at, None);
    assert_eq!(record.account_id.as_deref(), Some("new-account"));
    let value = serde_json::to_value(record).unwrap();
    assert_eq!(
        value.as_object().unwrap().len(),
        10,
        "maintenance contains metadata only"
    );
}

#[test]
fn transient_maintenance_failures_survive_restart_without_demanding_login() {
    let provider = CloudProvider::Baidu;
    let (supervisor, clock, store) = fixture(1000, 30);
    store.save(provider.key(), b"saved-session").unwrap();
    supervisor.ready(&store, provider, Some("owner".into()), None, None).unwrap();
    for (attempt, expected) in ["network_error", "invalid_response", "provider_error", "credential_storage_error"]
        .into_iter().enumerate()
    {
        let now = 1000 + 300 * attempt as i64;
        clock.store(now, Ordering::SeqCst);
        let result = supervisor.maintain(&store, provider, None, true, || {
            Err(match expected {
                "network_error" => CloudError::Transport("private fixture detail".into()),
                "provider_error" => CloudError::Provider("private fixture detail".into()),
                "credential_storage_error" => CloudError::Storage,
                _ => CloudError::InvalidResponse,
            })
        }).unwrap_err();
        assert_eq!(serde_json::to_value(&result).unwrap()["code"], expected);
        let clock_copy = Arc::clone(&clock);
        let restarted = AuthSupervisor::new(move || clock_copy.load(Ordering::SeqCst), || 30);
        restarted.restore(&store, provider).unwrap();
        let record = restarted.record(&store, provider).unwrap();
        assert_ne!(record.health, AuthHealth::NeedsInteractiveAuth);
        assert_eq!(record.consecutive_failures, 0, "infrastructure failures must not use the login budget");
        assert_eq!(record.next_allowed_attempt_at, Some(now + 300));
        assert!(!serde_json::to_string(&record).unwrap().contains("private fixture detail"));
        let failure = restarted.run::<()>(&store, provider, SessionWorkKind::Read,
            |_| Err(CloudError::AuthorizationExpired), |_| panic!("cooldown must survive restarting VD"),
        ).unwrap_err();
        assert_eq!(serde_json::to_value(&failure).unwrap()["code"], expected);
        restarted.run(&store, provider, SessionWorkKind::Read, |_| Ok(()),
            |_| panic!("a successful request must still work during cooldown")
        ).unwrap();
    }
    clock.store(2200, Ordering::SeqCst);
    supervisor.maintain(&store, provider, None, true, || Ok(())).unwrap();
    let record = supervisor.record(&store, provider).unwrap();
    assert_eq!(record.health, AuthHealth::Ready);
    assert_eq!(record.next_allowed_attempt_at, None);
}

#[test]
fn unfinished_maintenance_only_reserves_a_deadline_on_restart() {
    let (supervisor, _, store) = fixture(1000, 30);
    let provider = CloudProvider::Baidu;
    store.save(provider.key(), b"saved").unwrap();
    supervisor.ready(&store, provider, Some("owner".into()), None, None).unwrap();
    supervisor.maintain(&store, provider, None, true, || {
        // Only the persisted in-flight record would survive a process exit here.
        let copy = MemoryCredentialStore::default();
        copy.save(provider.key(), b"saved")?;
        let record_key = "cloud-auth-maintenance-baidu";
        copy.save(record_key, &store.load(record_key)?.unwrap())?;
        let restarted = AuthSupervisor::new(|| 1001, || 30);
        restarted.restore(&copy, provider)?;
        let error = restarted.maintain(&copy, provider, None, true, || panic!("reserved cooldown")).unwrap_err();
        assert!(matches!(error, CloudError::Provider(_)));
        assert_eq!(restarted.record(&copy, provider)?.consecutive_failures, 0);
        Ok(())
    }).unwrap();
}

#[test]
fn proactive_profile_continuation_preserves_temporary_failure_after_restart() {
    let (supervisor, clock, store) = fixture(1000, 30);
    let provider = CloudProvider::Aliyun;
    store.save(provider.key(), br#"{"expires_at":2000}"#).unwrap();
    supervisor.ready(&store, provider, Some("owner".into()), None, Some(2000)).unwrap();
    clock.store(1670, Ordering::SeqCst);
    let result: Result<(), _> = supervisor.run(&store, provider, SessionWorkKind::Read,
        |_| Err(CloudError::AuthorizationExpired),
        |phase| match phase {
            RecoveryPhase::Proactive => Err(CloudError::WebAuthorizationRequired),
            RecoveryPhase::ProfileOnly => Err(CloudError::Transport("connection failed".into())),
            _ => panic!("unexpected recovery step"),
        },
    );
    assert!(matches!(result, Err(CloudError::Transport(_))));
    let restarted = AuthSupervisor::new(|| 1671, || 30);
    restarted.restore(&store, provider).unwrap();
    assert_eq!(restarted.record(&store, provider).unwrap().consecutive_failures, 0);
    let retry = restarted.run::<()>(&store, provider, SessionWorkKind::Read,
        |_| Err(CloudError::AuthorizationExpired), |_| panic!("cooldown"),
    );
    assert!(matches!(retry, Err(CloudError::Transport(_))));
}

#[test]
fn successful_recovery_resets_previous_failure() {
    let (supervisor, clock, store) = fixture(1000, 30);
    let provider = CloudProvider::Pikpak;
    let _ = supervisor.maintain(&store, provider, None, true, || {
        Err(CloudError::AuthorizationExpired)
    });
    clock.store(1300, Ordering::SeqCst);
    supervisor
        .maintain(&store, provider, None, true, || Ok(()))
        .unwrap();
    let record = supervisor.record(&store, provider).unwrap();
    assert_eq!(record.health, AuthHealth::Ready);
    assert_eq!(record.consecutive_failures, 0);
    assert_eq!(record.next_allowed_attempt_at, None);
}

#[test]
fn mutation_is_invoked_once_and_requires_explicit_retry_after_renewal() {
    let (supervisor, _, store) = fixture(1000, 30);
    store.save("pikpak", b"old").unwrap();
    let calls = AtomicUsize::new(0);
    let result: Result<(), _> = supervisor.run(
        &store,
        CloudProvider::Pikpak,
        SessionWorkKind::Mutation,
        |_| {
            calls.fetch_add(1, Ordering::SeqCst);
            Err(CloudError::AuthorizationExpired)
        },
        |_| store.save("pikpak", b"renewed"),
    );
    assert!(matches!(
        result,
        Err(CloudError::SessionRenewedRetryOperation)
    ));
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    assert_eq!(store.load("pikpak").unwrap(), Some(b"renewed".to_vec()));
}

#[test]
fn baidu_upload_only_retries_write_token_failure_with_a_verified_profile() {
    let (supervisor, _, store) = fixture(1000, 30);
    let provider = CloudProvider::Baidu;
    store.save("baidu", b"old-session").unwrap();
    supervisor.ready(&store, provider, Some("A".into()), None, None).unwrap();
    let mut calls = 0;
    let mut recoveries = 0;
    let result: Result<(), _> = supervisor.run(
        &store, provider, SessionWorkKind::Mutation,
        |snapshot| {
            calls += 1;
            if calls == 1 {
                assert_eq!(snapshot.load("baidu")?.as_deref(), Some(&b"old-session"[..]));
                Err(CloudError::BaiduUploadAuthorizationRequired(BaiduUploadAuthStage::Token))
            } else {
                assert_eq!(snapshot.load("baidu")?.as_deref(), Some(&b"usable-session"[..]));
                // A second authorization error after dispatch never starts a
                // second recovery or sends the upload request again.
                Err(CloudError::BaiduUploadAuthorizationRequired(BaiduUploadAuthStage::Commit))
            }
        },
        |phase| {
            assert!(phase == RecoveryPhase::BaiduUploadToken);
            recoveries += 1;
            store.save("baidu", b"usable-session")
        },
    );
    assert!(matches!(result, Err(CloudError::BaiduUploadAuthorizationRequired(
        BaiduUploadAuthStage::Commit
    ))));
    assert_eq!(calls, 2);
    assert_eq!(recoveries, 1);
}

#[test]
fn concurrent_baidu_upload_reuses_only_a_verified_revision() {
    let (supervisor, _, store) = fixture(1000, 30);
    let provider = CloudProvider::Baidu;
    store.save("baidu", b"old").unwrap();
    supervisor.ready(&store, provider, Some("A".into()), None, None).unwrap();
    let token_error = || CloudError::BaiduUploadAuthorizationRequired(BaiduUploadAuthStage::Token);
    let mut calls = 0;
    supervisor.run(&store, provider, SessionWorkKind::Mutation, |snapshot| {
        calls += 1;
        if snapshot.load("baidu")?.as_deref() == Some(b"verified") { return Ok(()); }
        supervisor.run(&store, provider, SessionWorkKind::Mutation,
            |inner| if inner.load("baidu")?.as_deref() == Some(b"verified") { Ok(()) } else { Err(token_error()) },
            |_| store.save("baidu", b"verified"),
        )?;
        Err(token_error())
    }, |_| panic!("a second profile recovery should not be needed")).unwrap();
    assert_eq!(calls, 2);
}

#[test]
fn baidu_write_token_probe_failure_preserves_reads_and_is_cooled_down() {
    let (supervisor, _, store) = fixture(1000, 30);
    let provider = CloudProvider::Baidu;
    store.save("baidu", b"read-only-session").unwrap();
    supervisor.ready(&store, provider, Some("A".into()), None, None).unwrap();
    let mut recoveries = 0;
    for _ in 0..2 {
        let result: Result<(), _> = supervisor.run(
            &store, provider, SessionWorkKind::Mutation,
            |_| Err(CloudError::BaiduUploadAuthorizationRequired(BaiduUploadAuthStage::Token)),
            |phase| {
                assert!(phase == RecoveryPhase::BaiduUploadToken);
                recoveries += 1;
                Err(CloudError::AuthorizationPending)
            },
        );
        assert!(matches!(result, Err(CloudError::BaiduUploadAuthorizationRequired(
            BaiduUploadAuthStage::Token
        ))));
    }
    assert_eq!(recoveries, 1);
    let record = supervisor.record(&store, provider).unwrap();
    assert_eq!(record.health, AuthHealth::Ready);
    assert_eq!(record.consecutive_failures, 0);
    let read = supervisor.run(
        &store, provider, SessionWorkKind::Read,
        |snapshot| snapshot.load(provider.key()),
        |_| panic!("upload-token failure must not require read authentication"),
    ).unwrap();
    assert_eq!(read.as_deref(), Some(&b"read-only-session"[..]));
}

#[test]
fn baidu_rejected_upload_after_dispatch_does_not_attempt_recovery() {
    for stage in [BaiduUploadAuthStage::Precreate, BaiduUploadAuthStage::Commit] {
        let (supervisor, _, store) = fixture(1000, 30);
        let provider = CloudProvider::Baidu;
        store.save("baidu", b"fixture").unwrap();
        supervisor.ready(&store, provider, Some("A".into()), None, None).unwrap();
        let mut calls = 0;
        let result: Result<(), _> = supervisor.run(
            &store, provider, SessionWorkKind::Mutation,
            |_| { calls += 1; Err(CloudError::BaiduUploadAuthorizationRequired(stage)) },
            |_| panic!("cannot recover an upload that already dispatched a write"),
        );
        assert!(matches!(result, Err(CloudError::BaiduUploadAuthorizationRequired(s)) if s == stage));
        assert_eq!(calls, 1);
    }
}

#[test]
fn baidu_upload_confirmed_account_expiry_maintains_once_without_replaying_the_write() {
    for silent_renewal in [true, false] {
        let (supervisor, _, store) = fixture(1000, 30);
        let provider = CloudProvider::Baidu;
        store.save("baidu", b"old").unwrap();
        supervisor.ready(&store, provider, Some("A".into()), None, None).unwrap();
        let mut writes = 0;
        let mut recoveries = 0;
        let result: Result<(), _> = supervisor.run(
            &store, provider, SessionWorkKind::Mutation,
            |_| { writes += 1; Err(CloudError::BaiduUploadWebSessionRequired) },
            |phase| {
                assert!(phase == RecoveryPhase::AuthFailure);
                recoveries += 1;
                if silent_renewal { store.save("baidu", b"renewed") } else { Err(CloudError::WebAuthorizationRequired) }
            },
        );
        if silent_renewal {
            assert!(matches!(result, Err(CloudError::SessionRenewedRetryOperation)));
        } else {
            assert!(matches!(result, Err(CloudError::BaiduUploadWebSessionRequired)));
        }
        assert_eq!((writes, recoveries), (1, 1));
    }
}

#[test]
fn baidu_upload_cancellation_during_recovery_rejects_the_candidate() {
    let (supervisor, _, store) = fixture(1000, 30);
    let provider = CloudProvider::Baidu;
    store.save("baidu", b"old").unwrap();
    supervisor.ready(&store, provider, Some("A".into()), None, None).unwrap();
    let cancelled = std::cell::Cell::new(false);
    let mut calls = 0;
    let result: Result<(), _> = supervisor.run_checked(
        &store, provider, SessionWorkKind::Mutation,
        |_| {
            calls += 1;
            Err(CloudError::BaiduUploadAuthorizationRequired(BaiduUploadAuthStage::Token))
        },
        |_| {
            store.save("baidu", b"candidate")?;
            cancelled.set(true);
            Ok(())
        },
        || {
            if cancelled.get() { Err(CloudError::InvalidInput("cancelled".into())) }
            else { Ok(()) }
        },
    );
    assert!(matches!(result, Err(CloudError::InvalidInput(_))));
    assert_eq!(calls, 1);
    assert_eq!(store.load("baidu").unwrap().as_deref(), Some(&b"old"[..]));
}

fn xunlei_web_session(ticket: &str, expires_at: u64) -> Vec<u8> {
    let mut session = xunlei::XunleiSession::with_access(
        "fixture-access",
        "fixture-refresh",
        xunlei::XunleiClientProfile {
            client_id: "Xqp0kJBXWhwaTpB6".into(),
            client_version: "1.93.22".into(),
            package_name: "pan.xunlei.com".into(),
            device_id: "fixture-device".into(),
            user_agent: "fixture-browser".into(),
            ..Default::default()
        },
    );
    session.user_id = "A".into();
    session.expires_at = 10000;
    session.web_security.captcha_token = ticket.into();
    session.web_security.expires_at = expires_at;
    serde_json::to_vec(&session).unwrap()
}

#[test]
fn xunlei_unchanged_or_unusable_verification_never_reports_login_restored() {
    for (ticket, expires_at) in [
        ("rejected-ticket", 2000),
        ("rejected-ticket", 3000),
        ("", 3000),
        ("new-ticket", 1000),
    ] {
        let (supervisor, _, store) = fixture(1000, 30);
        let original = xunlei_web_session("rejected-ticket", 2000);
        store.save("xunlei", &original).unwrap();
        supervisor
            .ready(&store, CloudProvider::Xunlei, Some("A".into()), None, Some(10000))
            .unwrap();
        let recoveries = AtomicUsize::new(0);
        for _ in 0..2 {
            let result: Result<(), _> = supervisor.run(
                &store,
                CloudProvider::Xunlei,
                SessionWorkKind::Mutation,
                |_| Err(CloudError::WebAuthorizationRequired),
                |phase| {
                    assert!(phase == RecoveryPhase::ProfileOnly);
                    recoveries.fetch_add(1, Ordering::SeqCst);
                    store.save("xunlei", &xunlei_web_session(ticket, expires_at))
                },
            );
            assert!(matches!(result, Err(CloudError::WebAuthorizationRequired)));
        }
        assert_eq!(recoveries.load(Ordering::SeqCst), 1);
        assert_eq!(store.load("xunlei").unwrap(), Some(original));
        assert_eq!(
            supervisor.record(&store, CloudProvider::Xunlei).unwrap().consecutive_failures,
            1,
        );
    }
}

#[test]
fn xunlei_new_verification_retries_reads_and_never_replays_mutations() {
    for kind in [SessionWorkKind::Read, SessionWorkKind::Mutation] {
        let (supervisor, _, store) = fixture(1000, 30);
        store
            .save("xunlei", &xunlei_web_session("rejected-ticket", 2000))
            .unwrap();
        supervisor
            .ready(&store, CloudProvider::Xunlei, Some("A".into()), None, Some(10000))
            .unwrap();
        let calls = AtomicUsize::new(0);
        let result = supervisor.run(
            &store,
            CloudProvider::Xunlei,
            kind,
            |_| {
                if calls.fetch_add(1, Ordering::SeqCst) == 0 {
                    Err(CloudError::WebAuthorizationRequired)
                } else {
                    Ok(())
                }
            },
            |phase| {
                assert!(phase == RecoveryPhase::ProfileOnly);
                store.save("xunlei", &xunlei_web_session("new-ticket", 3000))
            },
        );
        if kind == SessionWorkKind::Read {
            result.unwrap();
            assert_eq!(calls.load(Ordering::SeqCst), 2);
        } else {
            assert!(matches!(result, Err(CloudError::SessionRenewedRetryOperation)));
            assert_eq!(calls.load(Ordering::SeqCst), 1);
        }
    }
}

#[test]
fn concurrent_failed_reads_share_one_refresh_and_plain_reads_do_not_wait_for_it() {
    let (supervisor, _, store) = fixture(1000, 30);
    store.save("pikpak", b"old").unwrap();
    let both_started = std::sync::Barrier::new(2);
    let refreshes = AtomicUsize::new(0);
    std::thread::scope(|scope| {
        let handles: Vec<_> = (0..2)
            .map(|_| {
                scope.spawn(|| {
                    let mut first = true;
                    supervisor.run(
                        &store,
                        CloudProvider::Pikpak,
                        SessionWorkKind::Read,
                        |snapshot| {
                            if first {
                                first = false;
                                both_started.wait();
                                return Err(CloudError::AuthorizationExpired);
                            }
                            Ok(snapshot.load("pikpak")?.unwrap())
                        },
                        |_| {
                            refreshes.fetch_add(1, Ordering::SeqCst);
                            // Reentrant ordinary reads and other providers must not acquire this refresh lock.
                            supervisor
                                .run(
                                    &store,
                                    CloudProvider::Pikpak,
                                    SessionWorkKind::Read,
                                    |snapshot| snapshot.load("pikpak"),
                                    |_| panic!(),
                                )
                                .unwrap();
                            supervisor
                                .maintain(&store, CloudProvider::Aliyun, None, true, || Ok(()))
                                .unwrap();
                            store.save("pikpak", b"renewed")
                        },
                    )
                })
            })
            .collect();
        for handle in handles {
            assert_eq!(handle.join().unwrap().unwrap(), b"renewed");
        }
    });
    assert_eq!(refreshes.load(Ordering::SeqCst), 1);
}

#[test]
fn native_snapshot_operation_never_refreshes_or_replays_rejected_request() {
    struct Rejected(AtomicUsize);
    impl CloudHttpTransport for Rejected {
        fn send(&self, _: CloudHttpRequest) -> Result<CloudHttpResponse, CloudError> {
            self.0.fetch_add(1, Ordering::SeqCst);
            Ok(CloudHttpResponse {
                status: 401,
                body: "{}".into(),
                set_cookies: vec![],
            })
        }
    }
    let store = MemoryCredentialStore::default();
    store.save("pikpak", br#"{"access_token":"access","refresh_token":"refresh","expires_at":9999999999,"device_id":"device"}"#).unwrap();
    store.save("aliyun", br#"{"access_token":"access","refresh_token":"refresh","drive_id":"drive","browser_access_ready":true}"#).unwrap();
    for provider in [CloudProvider::Pikpak, CloudProvider::Aliyun] {
        let snapshot = SessionSnapshot::new(&store, provider).unwrap();
        let http = Rejected(AtomicUsize::new(0));
        let result = ProviderRegistry::global()
            .driver(provider, &snapshot, &http)
            .rename("file", "new-name");
        assert!(
            matches!(result, Err(CloudError::AuthorizationExpired)),
            "{provider:?}"
        );
        assert_eq!(
            http.0.load(Ordering::SeqCst),
            1,
            "{provider:?}: snapshot cannot rotate credentials or replay"
        );
    }
}

#[test]
fn stale_snapshot_cannot_overwrite_a_new_account_session() {
    let (supervisor, _, store) = fixture(1000, 30);
    store.save("pikpak", b"old-account").unwrap();
    supervisor
        .run(
            &store,
            CloudProvider::Pikpak,
            SessionWorkKind::Read,
            |snapshot| {
                store.save("pikpak", b"new-account")?;
                supervisor.ready(
                    &store,
                    CloudProvider::Pikpak,
                    Some("new".into()),
                    Some(CloudAuthMethod::Web),
                    None,
                )?;
                snapshot.save("pikpak", b"stale-rotated-token")
            },
            |_| panic!(),
        )
        .unwrap();
    assert_eq!(store.load("pikpak").unwrap().unwrap(), b"new-account");
}

#[test]
fn recovery_tries_refresh_then_saved_password_then_profile_only_for_real_auth_errors() {
    use versadown_lib::cloud::driver::ProviderAuth;
    use std::sync::Mutex;
    struct Auth<'a>(&'a Mutex<Vec<&'static str>>);
    impl ProviderAuth for Auth<'_> {
        fn refresh_session(&mut self) -> Result<bool, CloudError> {
            self.0.lock().unwrap().push("refresh");
            Err(CloudError::AuthorizationExpired)
        }
        fn recover_password(
            &mut self,
            credential: &CloudPasswordCredential,
        ) -> Result<(CloudAccount, Vec<u8>), CloudError> {
            assert_eq!(credential.password(), "backend-secret");
            self.0.lock().unwrap().push("password");
            Err(CloudError::AuthorizationExpired)
        }
    }
    let store = MemoryCredentialStore::default();
    save_password_credential(
        &store,
        CloudPasswordCredential::new(CloudProvider::Pikpak, "account", "user", "backend-secret"),
    )
    .unwrap();
    for genuine in [false, true] {
        let calls = Mutex::new(vec![]);
        let result = recover_in_order(
            CloudProvider::Pikpak,
            &store,
            &mut Auth(&calls),
            genuine,
            || {
                calls.lock().unwrap().push("profile");
                Ok(true)
            },
        );
        if genuine {
            assert!(result.is_ok());
            assert_eq!(
                *calls.lock().unwrap(),
                vec!["refresh", "password", "profile"]
            );
        } else {
            assert!(result.is_err());
            assert_eq!(*calls.lock().unwrap(), vec!["refresh", "password"]);
        }
    }
}

#[test]
fn baidu_uses_existing_profile_before_attempting_another_login() {
    struct Unused;
    impl versadown_lib::cloud::driver::ProviderAuth for Unused {
        fn refresh_session(&mut self) -> Result<bool, CloudError> { panic!("profile already resolved the account") }
    }
    let store = MemoryCredentialStore::default();
    let mut called = 0;
    recover_in_order(CloudProvider::Baidu, &store, &mut Unused, true, || {
        called += 1; Ok(true)
    }).unwrap();
    assert_eq!(called, 1);
    assert!(matches!(recover_in_order(CloudProvider::Baidu, &store, &mut Unused, true, || {
        Err(CloudError::AccountMismatch)
    }), Err(CloudError::AccountMismatch)));
}

#[test]
fn transport_failure_does_not_start_password_or_profile_login() {
    use versadown_lib::cloud::driver::ProviderAuth;
    struct Offline;
    impl ProviderAuth for Offline {
        fn refresh_session(&mut self) -> Result<bool, CloudError> {
            Err(CloudError::Transport("offline".into()))
        }
        fn recover_password(
            &mut self,
            _: &CloudPasswordCredential,
        ) -> Result<(CloudAccount, Vec<u8>), CloudError> {
            panic!()
        }
    }
    assert!(matches!(
        recover_in_order(
            CloudProvider::Pikpak,
            &MemoryCredentialStore::default(),
            &mut Offline,
            true,
            || panic!()
        ),
        Err(CloudError::Transport(_))
    ));
}

#[test]
fn restoring_legacy_sessions_schedules_known_expiry_but_preserves_existing_failure_record() {
    let (supervisor, clock, store) = fixture(1000, 30);
    store.save("pikpak", br#"{"expires_at":2000}"#).unwrap();
    supervisor.restore(&store, CloudProvider::Pikpak).unwrap();
    assert_eq!(
        supervisor
            .record(&store, CloudProvider::Pikpak)
            .unwrap()
            .next_refresh_at,
        Some(1670)
    );
    let _ = supervisor.maintain(&store, CloudProvider::Pikpak, None, true, || {
        Err(CloudError::AuthorizationExpired)
    });
    clock.store(1100, Ordering::SeqCst);
    supervisor.restore(&store, CloudProvider::Pikpak).unwrap();
    assert_eq!(
        supervisor
            .record(&store, CloudProvider::Pikpak)
            .unwrap()
            .next_allowed_attempt_at,
        Some(1300)
    );
}

#[test]
fn actual_security_challenge_blocks_background_attempts_until_explicit_authorization() {
    let (supervisor, clock, store) = fixture(1000, 30);
    store.save("pikpak", br#"{"expires_at":2000}"#).unwrap();
    supervisor
        .ready(&store, CloudProvider::Pikpak, None, None, Some(2000))
        .unwrap();
    let result: Result<(), _> = supervisor.run(
        &store,
        CloudProvider::Pikpak,
        SessionWorkKind::Read,
        |_| Err(CloudError::CaptchaRequired),
        |_| panic!(),
    );
    assert!(matches!(result, Err(CloudError::CaptchaRequired)));
    assert_eq!(
        supervisor
            .record(&store, CloudProvider::Pikpak)
            .unwrap()
            .health,
        AuthHealth::RiskBlocked
    );
    clock.store(5000, Ordering::SeqCst);
    assert!(!supervisor.is_due(&store, CloudProvider::Pikpak).unwrap());
}

#[cfg(windows)]
#[test]
fn windows_maintenance_backoff_survives_reopening_the_credential_store() {
    let root = tempfile::tempdir().unwrap();
    {
        let store = SystemCredentialStore::new(root.path().to_path_buf()).unwrap();
        let supervisor = AuthSupervisor::new(|| 1000, || 30);
        assert!(matches!(
            supervisor.maintain(&store, CloudProvider::Tianyi, None, true, || Err(
                CloudError::AuthorizationExpired
            )),
            Err(CloudError::AuthorizationExpired)
        ));
    }
    let store = SystemCredentialStore::new(root.path().to_path_buf()).unwrap();
    let restarted = AuthSupervisor::new(|| 1100, || 30);
    assert_eq!(
        restarted
            .record(&store, CloudProvider::Tianyi)
            .unwrap()
            .next_allowed_attempt_at,
        Some(1300)
    );
    assert!(matches!(
        restarted.maintain(&store, CloudProvider::Tianyi, None, true, || panic!(
            "no network before persisted deadline"
        )),
        Err(CloudError::WebAuthorizationRequired)
    ));
    assert!(
        std::fs::read_dir(root.path()).unwrap().next().is_none(),
        "Windows credentials must remain in Credential Manager, not local files"
    );
    store.remove("cloud-auth-maintenance-tianyi").unwrap();
}

struct FailingSessionPersistence {
    inner: MemoryCredentialStore,
    failing_key: std::sync::Mutex<Option<String>>,
}
impl CredentialStore for FailingSessionPersistence {
    fn save(&self, key: &str, value: &[u8]) -> Result<(), CloudError> {
        if self.failing_key.lock().unwrap().as_deref() == Some(key) {
            return Err(CloudError::Storage);
        }
        self.inner.save(key, value)
    }
    fn load(&self, key: &str) -> Result<Option<Vec<u8>>, CloudError> {
        self.inner.load(key)
    }
    fn remove(&self, key: &str) -> Result<(), CloudError> {
        self.inner.remove(key)
    }
}

#[test]
fn completed_work_keeps_its_result_when_session_persistence_fails() {
    for kind in [SessionWorkKind::Read, SessionWorkKind::Mutation] {
        for key in ["xunlei", "cloud-auth-maintenance-xunlei"] {
            let (supervisor, _, inner) = fixture(1000, 30);
            let provider = CloudProvider::Xunlei;
            let store = FailingSessionPersistence {
                inner,
                failing_key: Default::default(),
            };
            store.save(provider.key(), b"old-session").unwrap();
            supervisor.ready(&store, provider, Some("A".into()), None, Some(10_000)).unwrap();
            let warnings = Arc::new(std::sync::Mutex::new(Vec::new()));
            let observed = warnings.clone();
            supervisor.on_persistence_warning(move |warning| observed.lock().unwrap().push(warning));
            *store.failing_key.lock().unwrap() = Some(key.into());
            let calls = AtomicUsize::new(0);
            let result = supervisor.run(
                &store, provider, kind,
                |snapshot| {
                    calls.fetch_add(1, Ordering::SeqCst);
                    snapshot.save(provider.key(), b"rotated-session")?;
                    Ok("remote-result")
                },
                |_| panic!("local storage failure must not trigger recovery or replay"),
            );
            assert_eq!(result.unwrap(), "remote-result");
            assert_eq!(calls.load(Ordering::SeqCst), 1);
            let warnings = warnings.lock().unwrap();
            assert_eq!(warnings.len(), 1);
            assert_eq!(warnings[0].provider, provider);
            assert!(warnings[0].operation_succeeded);
            assert_eq!(serde_json::to_value(warnings[0]).unwrap(), serde_json::json!({
                "provider": "xunlei", "operationSucceeded": true,
            }));
        }
    }
}

#[test]
fn failed_work_keeps_its_error_without_recovery_when_session_persistence_fails() {
    for kind in [SessionWorkKind::Read, SessionWorkKind::Mutation] {
        let (supervisor, _, inner) = fixture(1000, 30);
        let provider = CloudProvider::Xunlei;
        let store = FailingSessionPersistence { inner, failing_key: Default::default() };
        store.save(provider.key(), b"old-session").unwrap();
        supervisor.ready(&store, provider, Some("A".into()), None, Some(10_000)).unwrap();
        let warnings = Arc::new(std::sync::Mutex::new(Vec::new()));
        let observed = warnings.clone();
        supervisor.on_persistence_warning(move |warning| observed.lock().unwrap().push(warning));
        *store.failing_key.lock().unwrap() = Some(provider.key().into());
        let calls = AtomicUsize::new(0);
        let result: Result<(), _> = supervisor.run(
            &store, provider, kind,
            |snapshot| {
                calls.fetch_add(1, Ordering::SeqCst);
                snapshot.save(provider.key(), b"rotated-session")?;
                Err(CloudError::AuthorizationExpired)
            },
            |_| panic!("failed credential persistence must not enter recovery"),
        );
        assert!(matches!(result, Err(CloudError::AuthorizationExpired)));
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        let warnings = warnings.lock().unwrap();
        assert_eq!(warnings.len(), 1);
        assert!(!warnings[0].operation_succeeded);
    }
}

#[test]
fn recovered_read_keeps_its_result_when_final_session_persistence_fails() {
    let (supervisor, _, inner) = fixture(1000, 30);
    let provider = CloudProvider::Aliyun;
    let store = FailingSessionPersistence { inner, failing_key: Default::default() };
    store.save(provider.key(), b"old-session").unwrap();
    supervisor.ready(&store, provider, Some("A".into()), None, Some(10_000)).unwrap();
    let warnings = Arc::new(std::sync::Mutex::new(Vec::new()));
    let observed = warnings.clone();
    supervisor.on_persistence_warning(move |warning| observed.lock().unwrap().push(warning));
    let calls = AtomicUsize::new(0);
    let result = supervisor.run(
        &store, provider, SessionWorkKind::Read,
        |snapshot| {
            if calls.fetch_add(1, Ordering::SeqCst) == 0 {
                return Err(CloudError::AuthorizationExpired);
            }
            snapshot.save(provider.key(), b"rotated-session")?;
            *store.failing_key.lock().unwrap() = Some(provider.key().into());
            Ok("directory-result")
        },
        |_| store.save(provider.key(), b"renewed-session"),
    );
    assert_eq!(result.unwrap(), "directory-result");
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    let warnings = warnings.lock().unwrap();
    assert_eq!(warnings.len(), 1);
    assert!(warnings[0].operation_succeeded);
}

#[test]
fn cold_start_recovers_a_missing_native_session_only_for_an_existing_account() {
    for (provider, known_owner, saved_owner, expected_phase) in [
        (CloudProvider::Quark, Some("owner"), None, Some(RecoveryPhase::AuthFailure)),
        (CloudProvider::Pikpak, None, Some("owner"), Some(RecoveryPhase::AuthFailure)),
        (CloudProvider::Pikpak, Some("owner"), Some("other"), Some(RecoveryPhase::ProfileOnly)),
        (CloudProvider::Pikpak, None, None, None),
    ] {
        let (previous, _, store) = fixture(1000, 30);
        if let Some(owner) = known_owner {
            previous.ready(&store, provider, Some(owner.into()), None, None).unwrap();
        }
        if let Some(owner) = saved_owner {
            save_password_credential(&store, CloudPasswordCredential::new(provider, owner, "user", "fixture")).unwrap();
        }
        let restarted = AuthSupervisor::new(|| 1050, || 30);
        restarted.restore(&store, provider).unwrap();
        let mut attempts = 0;
        let read = restarted.run(&store, provider, SessionWorkKind::Read,
            |snapshot| snapshot.load(provider.key())?.ok_or(CloudError::NotAuthorized),
            |phase| {
                assert!(Some(phase) == expected_phase);
                attempts += 1;
                store.save(provider.key(), b"restored")
            },
        );
        assert_eq!(attempts, usize::from(expected_phase.is_some()));
        if expected_phase.is_some() {
            assert_eq!(read.unwrap(), b"restored");
        } else {
            assert!(matches!(read, Err(CloudError::NotAuthorized)));
        }
        restarted.disconnect(&store, provider).unwrap();
        let restarted = AuthSupervisor::new(|| 1200, || 30);
        let read = restarted.run::<()>(&store, provider, SessionWorkKind::Read,
            |_| panic!("explicit logout must stop reads"), |_| panic!("explicit logout must stop recovery"),
        );
        assert!(matches!(read, Err(CloudError::NotAuthorized)));
    }
}

#[test]
fn local_xunlei_verification_expiry_does_not_exhaust_account_recovery() {
  for reason in ["metadata_expired", "metadata_missing", "timestamp_invalid"] {
    let (supervisor, clock, store) = fixture(1000, 30);
    let provider = CloudProvider::Xunlei;
    store.save(provider.key(), b"session").unwrap();
    supervisor.ready(&store, provider, Some("owner".into()), None, None).unwrap();
    for _ in 0..4 {
        let result = supervisor.run::<()>(&store, provider, SessionWorkKind::Read,
            |_| Err(CloudError::XunleiVerificationUnavailable(reason)),
            |phase| {
                assert!(phase == RecoveryPhase::OperationVerification);
                Err(CloudError::AuthorizationPending)
            },
        );
        assert!(matches!(result, Err(CloudError::XunleiVerificationUnavailable(value)) if value == reason));
        let record = supervisor.record(&store, provider).unwrap();
        assert_eq!(record.consecutive_failures, 0);
        assert_eq!(record.health, AuthHealth::Ready);
        let cooldown = supervisor.run::<()>(&store, provider, SessionWorkKind::Read,
            |_| Err(CloudError::XunleiVerificationUnavailable(reason)),
            |_| panic!("operation-verification cooldown"),
        );
        assert!(matches!(cooldown, Err(CloudError::XunleiVerificationUnavailable(value)) if value == reason));
        clock.store(record.next_allowed_attempt_at.unwrap(), Ordering::SeqCst);
    }
    supervisor.maintain(&store, provider, None, true, || Ok(())).unwrap();
  }
}

#[test]
fn xunlei_signing_cooldown_preserves_root_reads_and_allows_genuine_profile_recovery() {
    use versadown_lib::{extract_cloud_share_candidate, cloud::share::ShareInspect};
    use std::sync::atomic::AtomicBool;
    struct RootHttp {
        reject_original: AtomicBool,
        calls: AtomicUsize,
    }
    impl CloudHttpTransport for RootHttp {
        fn send(&self, request: CloudHttpRequest) -> Result<CloudHttpResponse, CloudError> {
            assert_eq!(request.method, "GET", "a failed mutation must never be replayed");
            assert!(request.url.starts_with("https://api-pan.xunlei.com/drive/v1/files?"));
            self.calls.fetch_add(1, Ordering::SeqCst);
            let rejected = self.reject_original.load(Ordering::SeqCst)
                && request.headers.get("X-Captcha-Token").map(String::as_str) == Some("root-ticket");
            Ok(CloudHttpResponse {
                status: if rejected { 400 } else { 200 },
                body: if rejected { r#"{"error":"captcha_invalid"}"# } else { r#"{"files":[]}"# }.into(),
                ..Default::default()
            })
        }
    }
    for kind in [SessionWorkKind::Read, SessionWorkKind::Mutation] {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs();
        let (supervisor, _, store) = fixture(now as i64, 30);
        let provider = CloudProvider::Xunlei;
        let mut session: xunlei::XunleiSession = serde_json::from_slice(&xunlei_web_session("root-ticket", now + 3600)).unwrap();
        session.expires_at = now + 3600;
        session.web_security.action = "GET:/drive/v1/files".into();
        store.save("xunlei", &serde_json::to_vec(&session).unwrap()).unwrap();
        supervisor.ready(&store, provider, Some("A".into()), None, Some(session.expires_at as i64)).unwrap();
        let http = RootHttp { reject_original: AtomicBool::new(false), calls: AtomicUsize::new(0) };
        let candidate = extract_cloud_share_candidate("https://pan.xunlei.com/s/FixtureShare123", Some("1234")).unwrap().unwrap();
        let share = supervisor.run(&store, provider, SessionWorkKind::Read,
            |snapshot| xunlei::XunleiShareAdapter { credentials: snapshot, http: &http }.inspect(&candidate),
            |phase| {
                assert!(phase == RecoveryPhase::OperationVerification);
                Err(CloudError::AuthorizationPending)
            },
        );
        assert!(matches!(share, Err(CloudError::XunleiVerificationUnavailable("metadata_missing"))));
        let mutations = AtomicUsize::new(0);
        let rename = supervisor.run(&store, provider, SessionWorkKind::Mutation,
            |snapshot| {
                mutations.fetch_add(1, Ordering::SeqCst);
                ProviderRegistry::global().driver(provider, snapshot, &http).rename("fixture-file", "renamed")
            }, |_| panic!("another signing operation must respect its cooldown"),
        );
        assert!(matches!(rename, Err(CloudError::XunleiVerificationUnavailable("metadata_missing"))));
        assert_eq!(mutations.load(Ordering::SeqCst), 1);
        assert_eq!(http.calls.load(Ordering::SeqCst), 0);
        supervisor.run(&store, provider, SessionWorkKind::Read,
            |snapshot| ProviderRegistry::global().driver(provider, snapshot, &http).list_directory("0"),
            |_| panic!("valid root reads do not require signing recovery"),
        ).unwrap();
        assert_eq!(http.calls.load(Ordering::SeqCst), 1);

        // The persisted action failure must not mask a later server rejection
        // of the root ticket, including after the application restarts.
        let restarted = AuthSupervisor::new(move || now as i64 + 1, || 30);
        restarted.restore(&store, provider).unwrap();
        http.reject_original.store(true, Ordering::SeqCst);
        let recoveries = AtomicUsize::new(0);
        let outcome = restarted.run(&store, provider, kind,
            |snapshot| {
                let mut driver = ProviderRegistry::global().driver(provider, snapshot, &http);
                if kind == SessionWorkKind::Read { driver.list_directory("0").map(|_| ()) }
                else { driver.create_directory("0", "fixture-directory").map(|_| ()) }
            },
            |phase| {
                assert!(phase == RecoveryPhase::ProfileOnly);
                recoveries.fetch_add(1, Ordering::SeqCst);
                session.web_security.captcha_token = "fresh-root-ticket".into();
                store.save("xunlei", &serde_json::to_vec(&session).unwrap())
            },
        );
        assert_eq!(recoveries.load(Ordering::SeqCst), 1);
        if kind == SessionWorkKind::Read {
            outcome.unwrap();
            assert_eq!(http.calls.load(Ordering::SeqCst), 3);
        } else {
            assert!(matches!(outcome, Err(CloudError::SessionRenewedRetryOperation)));
            assert_eq!(http.calls.load(Ordering::SeqCst), 2);
        }
    }
}

#[test]
fn scheduled_refresh_defers_the_browser_check_until_a_real_failure_even_across_restart() {
    let provider = CloudProvider::Aliyun;
    let (supervisor, clock, store) = fixture(1000, 30);
    store.save(provider.key(), br#"{"expires_at":2000}"#).unwrap();
    supervisor.ready(&store, provider, Some("owner".into()), None, Some(2000)).unwrap();
    clock.store(1670, Ordering::SeqCst);
    supervisor.maintain(&store, provider, None, false,
        || Err(CloudError::WebAuthorizationRequired)).unwrap_err();
    assert_eq!(supervisor.record(&store, provider).unwrap().consecutive_failures, 0);
    let restarted = AuthSupervisor::new(|| 1671, || 30);
    restarted.restore(&store, provider).unwrap();
    assert!(!restarted.is_due(&store, provider).unwrap());
    restarted.run(&store, provider, SessionWorkKind::Read,
        |_| Ok(()), |_| panic!("a successful read must not open the provider profile")).unwrap();
    let mut profiles = 0;
    let result = restarted.run(&store, provider, SessionWorkKind::Read, |snapshot| {
        if snapshot.load(provider.key())?.as_deref() == Some(b"restored") { Ok(()) }
        else { Err(CloudError::AuthorizationExpired) }
    }, |phase| {
        assert!(phase == RecoveryPhase::ProfileOnly);
        profiles += 1;
        store.save(provider.key(), b"restored")
    });
    assert!(result.is_ok());
    assert_eq!(profiles, 1);
}

#[test]
fn concurrent_profile_reads_report_the_same_network_failure() {
    let provider = CloudProvider::Aliyun;
    let (supervisor, clock, store) = fixture(1000, 30);
    store.save(provider.key(), br#"{"expires_at":2000}"#).unwrap();
    supervisor.ready(&store, provider, Some("owner".into()), None, Some(2000)).unwrap();
    clock.store(1670, Ordering::SeqCst);
    supervisor.maintain(&store, provider, None, false, || {
        Err(CloudError::WebAuthorizationRequired)
    }).unwrap_err();
    let read = supervisor.run::<()>(
        &store, provider, SessionWorkKind::Read,
        |_| {
            clock.store(1672, Ordering::SeqCst);
            let competing = supervisor.run::<()>(
                &store, provider, SessionWorkKind::Read,
                |_| Err(CloudError::AuthorizationExpired),
                |phase| {
                    assert!(phase == RecoveryPhase::ProfileOnly);
                    Err(CloudError::Transport("test network failure".into()))
                },
            );
            assert!(matches!(competing, Err(CloudError::Transport(_))));
            Err(CloudError::AuthorizationExpired)
        },
        |_| panic!("another read completed the pending profile check"),
    );
    assert!(matches!(read, Err(CloudError::Transport(_))));
}
