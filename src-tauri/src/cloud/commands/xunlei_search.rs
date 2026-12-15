//! The desktop site's search action uses its own web session. The ordinary
//! drive bearer alone does not authenticate this search gateway.
use super::*;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

const ORIGIN: &str = "https://pan.xunlei.com";

fn parse_page(data: &Value) -> Result<search::SearchPage, QuarkError> {
    if data["mismatch"] == true {
        return Err(QuarkError::AccountMismatch);
    }
    let files = data["files"]
        .as_array()
        .ok_or(QuarkError::InvalidResponse)?;
    let next = data["next_page_token"]
        .as_str()
        .ok_or(QuarkError::InvalidResponse)?;
    Ok(search::SearchPage {
        items: files
            .iter()
            .map(|file| xunlei::XunleiClient::<ReqwestTransport>::file(file, "0"))
            .collect::<Result<_, _>>()?,
        next: (!next.is_empty()).then(|| next.to_owned()),
        ..Default::default()
    })
}

pub(super) fn page(
    app: &AppHandle,
    owner: &str,
    keyword: &str,
    cursor: &str,
) -> Result<search::SearchPage, QuarkError> {
    search::validate_request(keyword, cursor)?;
    let profile = authorization_profile_directory(app, CloudProvider::Xunlei)?;
    let (loaded, ready) = std::sync::mpsc::sync_channel(1);
    let builder = WebviewWindowBuilder::new(
        app,
        format!("cloud-search-xunlei-{}", uuid::Uuid::new_v4()),
        WebviewUrl::External(ORIGIN.parse().map_err(|_| QuarkError::InvalidResponse)?),
    )
    .inner_size(1420., 930.)
    .visible(false)
    .incognito(false)
    .on_page_load(move |_, payload| {
        if payload.event() == PageLoadEvent::Finished
            && payload.url().origin().ascii_serialization() == ORIGIN
        {
            let _ = loaded.try_send(());
        }
    })
    .on_new_window(|_, _| NewWindowResponse::Deny)
    .on_navigation(|url| {
        url.as_str() == "about:blank" || url.origin().ascii_serialization() == ORIGIN
    });
    let window = with_authorization_profile(builder, profile)
        .build()
        .map_err(|_| QuarkError::Transport("无法打开迅雷搜索页面".into()))?;
    let args = json!({"owner":owner, "keyword":keyword.trim(), "cursor":cursor});
    let script = format!("{}({args})", include_str!("xunlei_search.js"));
    let deadline = Instant::now() + Duration::from_secs(25);
    // WKWebView can discard evaluation callbacks when the initial document
    // is replaced. Only start polling after the official page has loaded.
    if ready.recv_timeout(Duration::from_secs(15)).is_err() {
        let _ = window.close();
        return Err(QuarkError::Transport("迅雷搜索页面加载超时".into()));
    }
    let result = loop {
        if Instant::now() >= deadline {
            break Err(QuarkError::Transport("迅雷网页搜索超时".into()));
        }
        match web_storage_tokens(&window, &script) {
            Ok(data) if data["pending"] == true => {}
            Err(QuarkError::AuthorizationPending) => {}
            Ok(data) => break parse_page(&data),
            Err(error) => break Err(error),
        }
        std::thread::sleep(Duration::from_millis(150));
    };
    let _ = window.close();
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_names_xunlei_preserves_parent_and_cursor() {
        let page = parse_page(&json!({"files":[
            {"id":"1","kind":"drive#file","parent_id":"2","name":"file","size":"42"},
            {"id":"3","kind":"drive#folder","parent_id":"","name":"folder"}
        ],"next_page_token":"p+2"}))
        .unwrap();
        assert_eq!(page.next.as_deref(), Some("p+2"));
        assert_eq!(page.items[0].parent_id, "2");
        assert_eq!(page.items[0].size, Some(42));
        assert_eq!(page.items[1].parent_id, "0");
        assert_eq!(page.items[1].kind, CloudFileKind::Folder);
    }

    #[test]
    fn search_names_xunlei_distinguishes_errors_from_zero_hits() {
        assert!(matches!(
            parse_page(&json!({"mismatch":true})),
            Err(QuarkError::AccountMismatch)
        ));
        assert!(parse_page(&json!({"failed":true})).is_err());
        assert!(parse_page(&json!({"files":[],"next_page_token":""}))
            .unwrap()
            .items
            .is_empty());
    }
}
