//! One read-only page of personal-drive name search. The caller owns paging,
//! cancellation and exact name filtering. Never mix in public search results.
use super::*;
use serde::Serialize;

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchPage {
    pub partial: bool,
    pub items: Vec<CloudFile>,
    pub next: Option<String>,
    // Some providers return a path instead of a stable parent ID.
    pub paths: std::collections::HashMap<String, Vec<String>>,
}

pub(crate) const PAGE_SIZE: usize = 100;
pub(crate) const FILE_SEARCH_SIZE: usize = 50;

pub(crate) fn validate_request(keyword: &str, cursor: &str) -> Result<(), CloudError> {
    if keyword.trim().is_empty()
        || keyword.len() > 1024
        || keyword.chars().any(char::is_control)
        || cursor.len() > 8192
    {
        return Err(CloudError::InvalidInput("search.names".into()));
    }
    Ok(())
}

pub(crate) fn number(cursor: &str) -> Result<usize, CloudError> {
    if cursor.is_empty() {
        return Ok(1);
    }
    cursor
        .parse()
        .ok()
        .filter(|n| (1..=10_000).contains(n))
        .ok_or(CloudError::InvalidResponse)
}

pub(crate) fn next_number(
    page: usize,
    len: usize,
    size: usize,
    total: Option<u64>,
) -> Option<String> {
    (len > 0 && total.map_or(len == size, |n| (page * size) < n as usize))
        .then(|| (page + 1).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    #[test]
    fn search_names_only_publishes_supported_personal_drives() {
        for descriptor in ProviderRegistry::global().all() {
            let expected = matches!(
                descriptor.provider,
                CloudProvider::Quark
                    | CloudProvider::Baidu
                    | CloudProvider::Aliyun
                    | CloudProvider::Uc
                    | CloudProvider::Xunlei
                    | CloudProvider::Pikpak
                    | CloudProvider::Mega
            );
            assert_eq!(descriptor.name_search, expected);
            assert!(!expected || descriptor.account && descriptor.capabilities.list);
        }
    }

    struct Fixture(fn(&CloudHttpRequest) -> Value);
    impl CloudHttpTransport for Fixture {
        fn send(&self, request: CloudHttpRequest) -> Result<CloudHttpResponse, CloudError> {
            Ok(CloudHttpResponse {
                status: 200,
                body: self.0(&request).to_string(),
                ..Default::default()
            })
        }
    }

    #[test]
    fn search_names_baidu_preserves_path_and_escapes_keyword() {
        let http = Fixture(|request| {
            let url = url::Url::parse(&request.url).unwrap();
            assert_eq!(url.path(), "/api/search");
            assert!(url.query_pairs().any(|(k, v)| k == "recursion" && v == "1"));
            assert!(url.query_pairs().any(|(k, v)| k == "key" && v == "A&B+中"));
            serde_json::json!({"errno":0,"list":[{"fs_id":123,"path":"/one/two/A&B+中.pdf","isdir":0}]})
        });
        let client = baidu::BaiduClient::new(baidu::BaiduSession::cookie("BDUSS=test"), &http);
        let page = client.search_names("A&B+中", "").unwrap();
        let hit = &page.items[0];
        assert_eq!(hit.name, "A&B+中.pdf");
        assert_eq!(page.paths[&hit.id], ["one", "two"]);
        assert!(page.next.is_none());
    }

    #[test]
    fn search_names_baidu_web_global_search_pages_without_directory_listing() {
        let http = Fixture(|request| {
            let url = url::Url::parse(&request.url).unwrap();
            assert_eq!(request.method, "GET");
            assert_eq!(url.host_str(), Some("pan.baidu.com"));
            assert_eq!(url.path(), "/api/search");
            let query: std::collections::HashMap<_, _> = url.query_pairs().collect();
            assert_eq!(query["key"], "样本");
            assert_eq!(query["recursion"], "1");
            assert_eq!(query["web"], "1");
            assert_eq!(query["order"], "time");
            assert_eq!(query["num"], "100");
            assert!(!query.contains_key("dir"));
            match query["page"].as_ref() {
                "1" => serde_json::json!({"errno":0,"has_more":1,
                    "list":[{"fs_id":11,"path":"/a/样本.pdf","isdir":0}]}),
                "2" => serde_json::json!({"errno":0,"has_more":0,
                    "list":[{"fs_id":12,"path":"/b/样本目录","isdir":1}]}),
                _ => panic!("unexpected page"),
            }
        });
        let client = baidu::BaiduClient::new(baidu::BaiduSession::cookie("BDUSS=test"), &http);
        let first = client.search_names("样本", "").unwrap();
        assert_eq!(first.items[0].name, "样本.pdf");
        let last = client
            .search_names("样本", first.next.as_deref().unwrap())
            .unwrap();
        assert_eq!(last.items[0].kind, CloudFileKind::Folder);
        assert!(last.next.is_none());
    }

    #[test]
    fn search_names_quark_uses_total_and_page_number() {
        let http = Fixture(|request| {
            let url = url::Url::parse(&request.url).unwrap();
            assert_eq!(url.host_str(), Some("drive-pc.quark.cn"));
            assert_eq!(url.path(), "/1/clouddrive/file/search");
            assert!(url.query_pairs().any(|(k, v)| k == "_size" && v == "50"));
            assert!(url
                .query_pairs()
                .any(|(k, v)| k == "_sort" && v == "file_type:desc,updated_at:desc"));
            assert!(url.query_pairs().any(|(k, v)| k == "q" && v == "x/y&z"));
            assert!(url.query_pairs().any(|(k, v)| k == "_page" && v == "2"));
            serde_json::json!({"data":{"list":[{"fid":"f","pdir_fid":"p","file_name":"x/y&z","dir":true}]},"metadata":{"_total":101}})
        });
        let quark = QuarkClient::new("test".into(), &http);
        let page = quark.search_names("x/y&z", "2").unwrap();
        assert_eq!(page.next.as_deref(), Some("3"));
        assert_eq!(page.items[0].parent_id, "p");
        assert_eq!(page.items[0].kind, CloudFileKind::Folder);
        assert!(number("0").is_err());
        assert!(number("1&dir=other").is_err());
    }

    #[test]
    fn search_names_uc_web_uses_its_own_host_session_and_total() {
        let http = Fixture(|request| {
            let url = url::Url::parse(&request.url).unwrap();
            assert_eq!(url.host_str(), Some("pc-api.uc.cn"));
            assert_eq!(url.path(), "/1/clouddrive/file/search");
            let q: std::collections::HashMap<_, _> = url.query_pairs().collect();
            assert_eq!(q["q"], "中&x");
            assert_eq!(q["_page"], "2");
            assert_eq!(q["pr"], "UCBrowser");
            assert_eq!(q["_size"], "50");
            assert_eq!(q["_sort"], "file_type:asc,updated_at:desc");
            assert_eq!(request.headers["Cookie"], "__puus=test");
            serde_json::json!({"code":0,"status":200,"data":{"list":[{"fid":"f","pdir_fid":"p","file_name":"中&x","dir":false}]},"metadata":{"_total":101}})
        });
        let client = uc::UcClient::new(uc::UcSession::cookie("__puus=test"), &http);
        let page = client.search_names("中&x", "2").unwrap();
        assert_eq!(page.next.as_deref(), Some("3"));
        assert_eq!(page.items[0].parent_id, "p");
    }

    #[test]
    fn search_names_aliyun_keeps_query_as_one_literal_and_uses_drive_marker() {
        let store = MemoryCredentialStore::default();
        store
            .save(
                "aliyun",
                br#"{"refresh_token":"r","access_token":"a","drive_id":"d"}"#,
            )
            .unwrap();
        let http = Fixture(|request| {
            let body: Value = serde_json::from_str(request.body.as_deref().unwrap()).unwrap();
            assert_eq!(body["drive_id"], "d");
            assert_eq!(body["limit"], 20);
            assert_eq!(body["marker"], "m+1");
            assert_eq!(body["query"], r#"name match "a\" or b""#);
            serde_json::json!({"items":[{"type":"file","file_id":"id","name":"n","parent_file_id":"root"}],"next_marker":"m+2"})
        });
        let page = aliyun::AliyunClient::new(&store, &http)
            .search_names("a\" or b", "m+1")
            .unwrap();
        assert_eq!(page.next.as_deref(), Some("m+2"));
    }

    #[test]
    fn search_names_rejects_invalid_input_before_dispatch() {
        for input in ["", "   ", "a\nb", &"a".repeat(1025)] {
            assert!(validate_request(input, "").is_err());
        }
        assert!(validate_request("query", &"c".repeat(8193)).is_err());
        assert!(validate_request("a&b", "opaque+cursor").is_ok());
        assert!(number("0").is_err());
        assert!(number("10001").is_err());
    }
}
