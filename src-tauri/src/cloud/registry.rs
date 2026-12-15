use super::{
    CloudAuthorizationCapabilities, CloudProvider, CloudSharePassCodeConstraint, PasswordLoginMode,
};
use serde::Serialize;
use std::sync::{Arc, OnceLock};
use url::Url;

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderCapabilities {
    pub list: bool,
    pub create_directory: bool,
    pub rename: bool,
    pub r#move: bool,
    pub copy: bool,
    pub trash: bool,
    pub delete: bool,
    pub restore: bool,
    pub download: bool,
    pub upload: bool,
    pub share_inspect: bool,
    pub share_transfer: bool,
    pub recorded_transfer_resolve: bool,
    pub share_create: bool,
    pub share_list: bool,
    pub share_cancel: bool,
    pub share_update_pass_code: bool,
    /// Whether a created share can carry a pass code and an expiry. MEGA links
    /// are always plain: their only secret is the key in the link.
    pub share_configurable: bool,
}

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadConcurrencyPolicy {
    pub max_connections_per_file: u8,
    pub max_concurrent_tasks: u16,
}

/// How much of a provider's public-share reading relies on an unofficial
/// interface.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum UnofficialShareScope {
    /// Everything goes through the provider's published interfaces.
    None,
    /// Every public share, file or folder.
    All,
    /// Only the listing of public folders; single files use a published path.
    Folders,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderDescriptor {
    pub name_search: bool,
    pub provider: CloudProvider,
    /// Whether the provider has a user account that can be signed in to and
    /// listed. A provider without one only serves public share links: it is
    /// never listed among the user's drives, needs no authorization, and its
    /// work never touches the authorization supervisor.
    pub account: bool,
    /// Whether this provider's public share links run inside the signed-in
    /// session (so they need, refresh and may recover it). Links that carry
    /// their own key (MEGA) or are public (Google, OneDrive) work signed out:
    /// they never trigger a login recovery and are not bound to an account.
    #[serde(skip)]
    pub public_shares_need_session: bool,
    /// Which public shares are read through an interface the provider does
    /// not publish (for example a web page's private endpoints). Such an
    /// interface may stop working without notice, so the UI says so next to
    /// the affected shares.
    pub public_shares_unofficial: UnofficialShareScope,
    /// Whether a public share is opened in an embedded browser window and its
    /// file requests are captured there, instead of being read through an
    /// adapter. The provider's own page does all the work (password, tokens);
    /// the app only takes over the final file download.
    pub public_shares_browser_capture: bool,
    /// Whether sign-in is available in this build. False when the OAuth
    /// client id was not injected at compile time; the UI then disables the
    /// login entry and explains why. Public share links are unaffected.
    pub authorization_configured: bool,
    pub display_name: &'static str,
    pub share_display_name: &'static str,
    pub upload_display_name: &'static str,
    pub share_directory_name: &'static str,
    pub root_directory_id: &'static str,
    pub recycle_bin_directory_id: &'static str,
    /// A virtual directory that lists what other accounts shared with this
    /// one, for providers that have such shares.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub incoming_shares_directory_id: Option<&'static str>,
    pub authorization: CloudAuthorizationCapabilities,
    pub authorization_url: &'static str,
    pub password_login_hosts: &'static [&'static str],
    #[serde(skip)]
    pub(crate) web_initialization_script: Option<&'static str>,
    #[serde(skip)]
    pub(crate) password_login_script: Option<&'static str>,
    #[serde(skip)]
    pub web_session_cookie_urls: &'static [&'static str],
    #[serde(skip)]
    pub(crate) browser_context: bool,
    #[serde(skip)]
    pub(crate) browser_profile_owner: bool,
    #[serde(skip)]
    pub(crate) recycle_directory_download: bool,
    pub capabilities: ProviderCapabilities,
    /// Exact hosts: suffix and query-string matches are never trusted.
    pub share_hosts: &'static [&'static str],
    /// URL path prefixes understood by the existing provider share protocols.
    pub share_patterns: &'static [&'static str],
    pub max_upload_concurrency: usize,
    pub download_concurrency: DownloadConcurrencyPolicy,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub share_pass_code_constraint: Option<CloudSharePassCodeConstraint>,
}

pub type ProviderDescriptorDto = ProviderDescriptor;

impl ProviderDescriptor {
    pub fn accepts_password_login_url(&self, url: &Url) -> bool {
        url.scheme() == "https"
            && url.port_or_known_default() == Some(443)
            && url
                .host_str()
                .is_some_and(|host| self.password_login_hosts.contains(&host))
    }

    pub fn accepts_share_url(&self, url: &Url) -> bool {
        matches!(url.scheme(), "http" | "https")
            && url
                .host_str()
                .is_some_and(|host| self.share_hosts.contains(&host))
            && self
                .share_patterns
                .iter()
                .any(|prefix| url.path().starts_with(prefix))
    }
}

pub struct ProviderRegistry {
    descriptors: Vec<ProviderDescriptor>,
    driver_factory: Arc<dyn super::driver::ProviderDriverFactory>,
}

impl ProviderRegistry {
    pub fn share_capabilities<'a>(
        &self,
        provider: CloudProvider,
        credentials: &'a dyn super::CredentialStore,
        http: &'a dyn super::CloudHttpTransport,
    ) -> super::share::ShareCapabilities<'a> {
        self.share_capabilities_with(
            provider,
            credentials,
            http,
            super::share::ShareAdapterOptions::default(),
        )
    }

    pub fn share_capabilities_with<'a>(
        &self,
        provider: CloudProvider,
        credentials: &'a dyn super::CredentialStore,
        http: &'a dyn super::CloudHttpTransport,
        options: super::share::ShareAdapterOptions,
    ) -> super::share::ShareCapabilities<'a> {
        use super::share::ShareCapabilities;
        macro_rules! read_only {
            ($adapter:expr) => {{
                let adapter = Arc::new($adapter);
                ShareCapabilities {
                    inspect: Some(adapter.clone()),
                    resolve: Some(adapter),
                    ..Default::default()
                }
            }};
        }
        macro_rules! transferable {
            ($adapter:expr) => {{
                let adapter = Arc::new($adapter);
                ShareCapabilities {
                    inspect: Some(adapter.clone()),
                    resolve: Some(adapter.clone()),
                    transfer: Some(adapter.clone()),
                    recorded: Some(adapter),
                }
            }};
        }
        match provider {
            CloudProvider::Quark => {
                transferable!(super::quark::QuarkShareAdapter { credentials, http })
            }
            CloudProvider::Baidu => {
                transferable!(super::baidu::BaiduShareAdapter { credentials, http })
            }
            CloudProvider::Uc => transferable!(super::uc::UcShareAdapter { credentials, http }),
            CloudProvider::Xunlei => {
                transferable!(super::xunlei::XunleiShareAdapter { credentials, http })
            }
            CloudProvider::Aliyun => {
                transferable!(super::aliyun::AliyunShareAdapter { credentials, http })
            }
            CloudProvider::Pikpak => {
                transferable!(super::pikpak::PikPakShareAdapter { credentials, http })
            }
            CloudProvider::Tianyi => {
                read_only!(super::tianyi::TianyiShareAdapter { credentials, http })
            }
            CloudProvider::Mega => {
                transferable!(super::mega::MegaShareAdapter {
                    credentials,
                    http,
                    account_quota: options.mega_account_quota,
                })
            }
            CloudProvider::Gdrive => read_only!(super::gdrive::GdriveShareAdapter { http }),
            CloudProvider::Onedrive => {
                read_only!(super::onedrive::OnedriveShareAdapter::new(http))
            }
            CloudProvider::Gofile => read_only!(super::gofile::GofileShareAdapter::new(http)),
        }
    }
    pub fn global() -> &'static Self {
        static REGISTRY: OnceLock<ProviderRegistry> = OnceLock::new();
        REGISTRY.get_or_init(|| Self {
            descriptors: CloudProvider::ALL.into_iter().map(descriptor).collect(),
            driver_factory: Arc::new(super::driver::NativeDriverFactory),
        })
    }

    pub fn with_driver_factory(factory: Arc<dyn super::driver::ProviderDriverFactory>) -> Self {
        Self {
            descriptors: CloudProvider::ALL.into_iter().map(descriptor).collect(),
            driver_factory: factory,
        }
    }

    pub fn driver<'a>(
        &self,
        provider: CloudProvider,
        store: &'a dyn super::CredentialStore,
        http: &'a dyn super::CloudHttpTransport,
    ) -> super::driver::ProviderDriver<'a> {
        super::driver::ProviderDriver::new(
            self.get(provider).capabilities,
            self.driver_factory.create(provider, store, http),
        )
    }

    pub fn all(&self) -> &[ProviderDescriptor] {
        &self.descriptors
    }

    pub fn get(&self, provider: CloudProvider) -> &ProviderDescriptor {
        self.descriptors
            .iter()
            .find(|d| d.provider == provider)
            .expect("every CloudProvider has a descriptor")
    }

    pub fn catalog(&self) -> Vec<ProviderDescriptorDto> {
        self.descriptors
            .iter()
            .filter(|descriptor| descriptor.provider.is_enabled())
            .cloned()
            .collect()
    }

    pub fn for_share_url(&self, url: &Url) -> Option<&ProviderDescriptor> {
        self.descriptors.iter().find(|descriptor| {
            descriptor.provider.is_enabled() && descriptor.accepts_share_url(url)
        })
    }

    pub fn by_key(&self, key: &str) -> Option<&ProviderDescriptor> {
        self.descriptors.iter().find(|d| d.provider.key() == key)
    }
}

fn descriptor(provider: CloudProvider) -> ProviderDescriptor {
    use CloudProvider::*;
    use PasswordLoginMode::*;
    let (
        display_name,
        root_directory_id,
        recycle_bin_directory_id,
        password_login_mode,
        authorization_url,
        share_hosts,
        share_patterns,
    ): (
        _,
        _,
        _,
        _,
        _,
        &'static [&'static str],
        &'static [&'static str],
    ) = match provider {
        Quark => (
            "夸克",
            "0",
            super::QUARK_RECYCLE_BIN_ID,
            None,
            "https://pan.quark.cn",
            &["pan.quark.cn"],
            &["/s/"],
        ),
        Pikpak => (
            "PikPak",
            "0",
            super::PIKPAK_RECYCLE_BIN_ID,
            RustDirect,
            "https://mypikpak.com/drive",
            &["mypikpak.com", "www.mypikpak.com"],
            &["/s/"],
        ),
        Baidu => (
            "百度",
            "/",
            super::baidu::BAIDU_RECYCLE_BIN_ID,
            RustDirect,
            "https://pan.baidu.com",
            &["pan.baidu.com"],
            &["/s/"],
        ),
        Tianyi => (
            "天翼",
            "-11",
            super::tianyi::TIANYI_RECYCLE_BIN_ID,
            RustDirect,
            "https://cloud.189.cn",
            &["cloud.189.cn"],
            &["/t/"],
        ),
        Aliyun => (
            "阿里",
            "root",
            super::aliyun::ALIYUN_RECYCLE_BIN_ID,
            OfficialWebView,
            "https://www.aliyundrive.com/drive",
            &[
                "alipan.com",
                "www.alipan.com",
                "aliyundrive.com",
                "www.aliyundrive.com",
            ],
            &["/s/"],
        ),
        Xunlei => (
            "迅雷",
            "0",
            super::xunlei::XUNLEI_RECYCLE_BIN_ID,
            OfficialWebView,
            "https://pan.xunlei.com",
            &["pan.xunlei.com"],
            &["/s/"],
        ),
        Uc => (
            "UC",
            "0",
            super::uc::UC_RECYCLE_BIN_ID,
            OfficialWebView,
            "https://drive.uc.cn",
            &["drive.uc.cn"],
            &["/s/"],
        ),
        // The drive has a real rubbish bin: the id is the virtual directory the
        // account client maps to MEGA's rubbish root.
        Mega => (
            "MEGA",
            "0",
            super::mega::MEGA_RECYCLE_BIN_ID,
            None,
            "https://mega.nz",
            &["mega.nz", "www.mega.nz", "mega.co.nz", "www.mega.co.nz"],
            &["/file/", "/folder/"],
        ),
        // Public links need no account; the account (OAuth) is optional and
        // grants the personal drive. Every link shape is recognised by
        // `gdrive::share_link_id`, the path prefixes only pre-select hosts.
        Gdrive => (
            "Google Drive",
            "root",
            "__versa_down_gdrive_recycle_bin__",
            None,
            "https://drive.google.com",
            &[
                "drive.google.com",
                "docs.google.com",
                "drive.usercontent.google.com",
            ],
            &[
                "/file/",
                "/open",
                "/uc",
                "/download",
                "/drive/",
                "/folders/",
                "/folderview",
                "/document/",
                "/spreadsheets/",
                "/presentation/",
                "/drawings/",
            ],
        ),
        // Read-only personal drive plus anonymous public share links. The
        // parser validates link shapes itself (`onedrive::is_share_link`).
        Onedrive => (
            "OneDrive",
            "root",
            "__versa_down_onedrive_recycle_bin__",
            None,
            "https://onedrive.live.com",
            &["1drv.ms", "onedrive.live.com"],
            &["/"],
        ),
        // No account and no API: the share page runs in an embedded browser
        // window (`public_shares_browser_capture`).
        Gofile => (
            "Gofile",
            "0",
            "__versa_down_gofile_recycle_bin__",
            None,
            "https://gofile.io",
            &["gofile.io", "www.gofile.io"],
            &["/d/"],
        ),
    };
    let password_login_hosts: &'static [&'static str] = match provider {
        Baidu => &["pan.baidu.com", "passport.baidu.com"],
        Tianyi => &["cloud.189.cn", "open.e.189.cn"],
        Xunlei => &["pan.xunlei.com", "i.xunlei.com"],
        _ => &[],
    };
    // Every provider declares these facts explicitly (no wildcard arm), so a
    // new provider cannot silently inherit the wrong session semantics.
    let account = match provider {
        Quark | Pikpak | Baidu | Tianyi | Aliyun | Xunlei | Uc | Mega | Gdrive | Onedrive => true,
        Gofile => false,
    };
    let public_shares_need_session = match provider {
        Quark | Pikpak | Baidu | Tianyi | Aliyun | Xunlei | Uc => true,
        Mega | Gdrive | Onedrive | Gofile => false,
    };
    // OneDrive reads shares through its web page's anonymous "badger" API;
    // Google lists public folders by scraping the embedded folder view.
    let public_shares_unofficial = match provider {
        Onedrive => UnofficialShareScope::All,
        Gdrive => UnofficialShareScope::Folders,
        Quark | Pikpak | Baidu | Tianyi | Aliyun | Xunlei | Uc | Mega | Gofile => {
            UnofficialShareScope::None
        }
    };
    let authorization_configured = match provider {
        Gdrive => super::gdrive::oauth_client_configured(),
        Onedrive => super::onedrive::oauth_configured(),
        Quark | Pikpak | Baidu | Tianyi | Aliyun | Xunlei | Uc | Mega | Gofile => true,
    };
    // Google Drive (scope `drive.readonly`) and OneDrive are browse-and-download
    // only. MEGA's drive is fully managed, including copy (every node key of the
    // copied tree is re-encrypted for the account).
    let writable = account && !matches!(provider, Gdrive | Onedrive);
    let public_shares_browser_capture = provider == Gofile;
    ProviderDescriptor {
        name_search: matches!(provider, Baidu | Quark | Aliyun | Uc | Pikpak | Xunlei | Mega),
        provider,
        account,
        public_shares_need_session,
        public_shares_unofficial,
        public_shares_browser_capture,
        authorization_configured,
        browser_context: provider == Tianyi,
        browser_profile_owner: provider == Baidu,
        recycle_directory_download: provider != Pikpak,
        display_name,
        root_directory_id,
        recycle_bin_directory_id,
        incoming_shares_directory_id: (provider == Mega).then_some(super::mega::MEGA_INCOMING_SHARES_ID),
        authorization_url,
        share_display_name: match provider {
            Quark => "夸克网盘",
            Pikpak => "PikPak",
            Baidu => "百度网盘",
            Tianyi => "天翼云盘",
            Aliyun => "阿里云盘",
            Xunlei => "迅雷网盘",
            Uc => "UC 网盘",
            Mega => "MEGA",
            Gdrive => "Google Drive",
            Onedrive => "OneDrive",
            Gofile => "Gofile",
        },
        upload_display_name: match provider {
            Quark => "夸克",
            Pikpak => "PikPak",
            Baidu => "百度网盘",
            Tianyi => "天翼云盘",
            Aliyun => "阿里云盘",
            Xunlei => "迅雷云盘",
            Uc => "UC网盘",
            Mega => "MEGA",
            Gdrive => "Google Drive",
            Onedrive => "OneDrive",
            Gofile => "Gofile",
        },
        share_directory_name: match provider {
            Quark => "夸克分享目录",
            Pikpak => "PikPak分享目录",
            Baidu => "百度网盘分享目录",
            Tianyi => "天翼云盘分享目录",
            Aliyun => "阿里云盘分享目录",
            Xunlei => "迅雷云盘分享目录",
            Uc => "UC网盘分享目录",
            Mega => "MEGA分享目录",
            Gdrive => "Google Drive分享目录",
            Onedrive => "OneDrive分享目录",
            Gofile => "Gofile分享目录",
        },
        password_login_hosts,
        web_initialization_script: (provider == Xunlei)
            .then_some(super::driver::native::xunlei_auth::INITIALIZE),
        password_login_script: (provider == Xunlei)
            .then_some(super::driver::native::xunlei_auth::PASSWORD),
        web_session_cookie_urls: match provider {
            Tianyi => &["https://cloud.189.cn"],
            Quark => &["https://pan.quark.cn", "https://drive-pc.quark.cn"],
            Baidu => &["https://pan.baidu.com"],
            Uc => &["https://drive.uc.cn", "https://pc-api.uc.cn"],
            Pikpak | Aliyun | Xunlei | Mega | Gdrive | Onedrive | Gofile => &[],
        },
        authorization: CloudAuthorizationCapabilities {
            provider,
            // MEGA signs in with its own e-mail/password/2FA form and command.
            // Whether an OAuth client is compiled in is `authorization_configured`.
            web: account && provider != Mega,
            password: password_login_mode == RustDirect
                || (password_login_mode == OfficialWebView && !password_login_hosts.is_empty()),
            password_login_mode,
        },
        // Personal-drive operations need an account.
        capabilities: ProviderCapabilities {
            list: account,
            create_directory: writable,
            rename: writable,
            r#move: writable,
            copy: writable,
            trash: writable,
            delete: writable,
            restore: writable,
            download: account,
            upload: writable,
            share_inspect: true,
            share_transfer: matches!(provider, Quark | Pikpak | Baidu | Aliyun | Uc | Xunlei | Mega),
            recorded_transfer_resolve: matches!(
                provider,
                Quark | Pikpak | Baidu | Aliyun | Uc | Xunlei | Mega
            ),
            share_create: writable,
            share_list: writable,
            share_cancel: writable,
            share_update_pass_code: provider == Pikpak,
            share_configurable: writable && provider != Mega,
        },
        share_hosts,
        share_patterns,
        max_upload_concurrency: 2,
        download_concurrency: match provider {
            Quark | Pikpak | Baidu | Aliyun | Uc | Onedrive | Gofile => DownloadConcurrencyPolicy {
                max_connections_per_file: 4,
                max_concurrent_tasks: 4,
            },
            // Transfers share MEGA's per-IP quota; stay conservative.
            Mega => DownloadConcurrencyPolicy {
                max_connections_per_file: 4,
                max_concurrent_tasks: 2,
            },
            // Google throttles anonymous downloads of popular files per IP.
            Gdrive => DownloadConcurrencyPolicy {
                max_connections_per_file: 4,
                max_concurrent_tasks: 3,
            },
            Tianyi => DownloadConcurrencyPolicy {
                max_connections_per_file: 1,
                max_concurrent_tasks: 1,
            },
            Xunlei => DownloadConcurrencyPolicy {
                max_connections_per_file: 1,
                max_concurrent_tasks: 4,
            },
        },
        share_pass_code_constraint: match provider {
            Baidu => Some(super::baidu::BAIDU_SHARE_PASS_CODE_CONSTRAINT),
            Aliyun => Some(super::aliyun::ALIYUN_SHARE_PASS_CODE_CONSTRAINT),
            Quark => Some(super::quark::QUARK_SHARE_PASS_CODE_CONSTRAINT),
            Uc => Some(super::uc::UC_SHARE_PASS_CODE_CONSTRAINT),
            Pikpak => Some(CloudSharePassCodeConstraint {
                required: false,
                min_length: 4,
                max_length: 4,
                character_set: super::CloudSharePassCodeCharacterSet::AsciiAlphanumeric,
                hint: "提取码必须为 4 位字母或数字",
            }),
            _ => Option::None,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unofficial_public_share_scope_is_declared_per_provider() {
        // The UI shows its "may stop working" note from this declaration, so
        // only the providers that really read shares unofficially carry it.
        for descriptor in ProviderRegistry::global().catalog() {
            let json = serde_json::to_value(&descriptor).unwrap();
            let expected = match descriptor.provider {
                CloudProvider::Onedrive => "all",
                CloudProvider::Gdrive => "folders",
                _ => "none",
            };
            assert_eq!(json["publicSharesUnofficial"], serde_json::json!(expected));
        }
    }

    #[test]
    fn gofile_is_an_accountless_browser_captured_provider() {
        let registry = ProviderRegistry::global();
        let gofile = registry.get(CloudProvider::Gofile);
        assert!(!gofile.account && !gofile.public_shares_need_session);
        assert_eq!(gofile.public_shares_unofficial, UnofficialShareScope::None);
        assert!(gofile.public_shares_browser_capture);
        // No other provider routes its shares through the capture window.
        for descriptor in registry.all() {
            assert_eq!(
                descriptor.public_shares_browser_capture,
                descriptor.provider == CloudProvider::Gofile
            );
        }
        let page = Url::parse("https://gofile.io/d/AbC123").unwrap();
        assert_eq!(
            registry.for_share_url(&page).unwrap().provider,
            CloudProvider::Gofile
        );
        // A file server address is a download, not a share page.
        let file = Url::parse("https://store1.gofile.io/download/web/id/a.bin").unwrap();
        assert!(registry.for_share_url(&file).is_none());
    }

    #[test]
    fn only_pikpak_advertises_share_pass_code_updates() {
        for descriptor in ProviderRegistry::global().catalog() {
            assert_eq!(
                descriptor.capabilities.share_update_pass_code,
                descriptor.provider == CloudProvider::Pikpak
            );
        }
    }

    #[test]
    fn catalog_exposes_each_provider_share_code_constraint() {
        // Break caught: the shared UI must receive each provider's own share
        // code contract before it submits a server-rejected share creation.
        let catalog = ProviderRegistry::global().catalog();
        let uc = catalog
            .iter()
            .find(|descriptor| descriptor.provider == CloudProvider::Uc)
            .expect("UC must be present in the catalog");
        assert_eq!(
            serde_json::to_value(uc).unwrap()["sharePassCodeConstraint"],
            serde_json::json!({
                "required": false,
                "minLength": 4,
                "maxLength": 4,
                "characterSet": "asciiAlphanumeric",
                "hint": "提取码必须为 4 位字母或数字",
            })
        );
        let aliyun = catalog
            .iter()
            .find(|descriptor| descriptor.provider == CloudProvider::Aliyun)
            .expect("Aliyun must be present in the catalog");
        assert_eq!(
            serde_json::to_value(aliyun).unwrap()["sharePassCodeConstraint"],
            serde_json::json!({
                "required": false,
                "minLength": 1,
                "maxLength": 64,
                "characterSet": "any",
                "hint": "提取码可留空；填写时最多 64 个字符",
            })
        );
        let quark = catalog
            .iter()
            .find(|descriptor| descriptor.provider == CloudProvider::Quark)
            .expect("Quark must be present in the catalog");
        assert_eq!(
            serde_json::to_value(quark).unwrap()["sharePassCodeConstraint"],
            serde_json::json!({
                "required": false,
                "minLength": 4,
                "maxLength": 4,
                "characterSet": "asciiAlphanumeric",
                "hint": "提取码必须为 4 位字母或数字",
            })
        );
        let baidu = catalog
            .iter()
            .find(|descriptor| descriptor.provider == CloudProvider::Baidu)
            .expect("Baidu must be present in the catalog");
        assert_eq!(
            serde_json::to_value(baidu).unwrap()["sharePassCodeConstraint"],
            serde_json::json!({
                "required": true,
                "minLength": 4,
                "maxLength": 4,
                "characterSet": "asciiAlphanumeric",
                "hint": "提取码必须为 4 位字母或数字",
            })
        );
    }
}
