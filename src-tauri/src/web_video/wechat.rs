//! Native WeChat article extraction. Page scripts are data, never executable code.
use super::{
    extractor::{VideoFormat, VideoPreview},
    PlaybackPage,
};
use crate::network_proxy::ProxyRoute;
use futures_util::{stream, StreamExt, TryStreamExt};
use regex::Regex;
use std::{
    collections::{HashMap, HashSet},
    sync::OnceLock,
    time::Duration,
};
use url::Url;
use uuid::Uuid;

pub(super) const REFERER: &str = "https://mp.weixin.qq.com/";
pub(super) const USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const DEADLINE: Duration = Duration::from_secs(12);
const MAX_BODY: usize = 8 * 1024 * 1024;
const MAX_VIDEOS: usize = 32;

fn trusted_url(url: &Url, host: &str) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.host_str() == Some(host)
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
}

pub(crate) fn is_article_url(url: &Url) -> bool {
    if !trusted_url(url, "mp.weixin.qq.com") {
        return false;
    }
    if let Some(id) = url.path().strip_prefix("/s/") {
        return token(id, 128);
    }
    url.path() == "/s"
        && ["__biz", "mid", "idx", "sn"].iter().all(|key| {
            url.query_pairs()
                .any(|(name, value)| name == *key && !value.is_empty())
        })
}

pub(crate) fn is_media_url(url: &Url) -> bool {
    trusted_url(url, "mpvideo.qpic.cn") && url.path().to_ascii_lowercase().ends_with(".mp4")
}

fn token(value: &str, limit: usize) -> bool {
    !value.is_empty()
        && value.len() <= limit
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

fn native_vid(value: &str) -> bool {
    token(value, 80)
        && (value.strip_prefix("wxv_").is_some_and(|id| !id.is_empty())
            || (value.len() >= 10 && value.bytes().all(|b| b.is_ascii_digit())))
}

fn client(proxy: &ProxyRoute) -> Result<reqwest::Client, String> {
    let builder = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(4))
        .timeout(DEADLINE)
        .user_agent(USER_AGENT)
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 3 || !trusted_url(attempt.url(), "mp.weixin.qq.com") {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }));
    proxy
        .apply_reqwest(builder)?
        .build()
        .map_err(|_| "video.error.network".into())
}

fn network_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "video.error.wechatTimeout"
    } else {
        "video.error.network"
    }
    .into()
}

async fn text(client: &reqwest::Client, url: Url) -> Result<String, String> {
    let mut response = client
        .get(url)
        .header("Referer", REFERER)
        .header("Accept-Encoding", "identity")
        .send()
        .await
        .map_err(network_error)?;
    match response.status().as_u16() {
        200 => (),
        301..=399 | 401 | 403 | 429 => return Err("video.error.wechatVerification".into()),
        404 | 410 => return Err("video.error.wechatUnavailable".into()),
        _ => return Err("video.error.wechatResponse".into()),
    }
    if response.url().path().contains("wappoc_appmsgcaptcha") {
        return Err("video.error.wechatVerification".into());
    }
    if response
        .content_length()
        .is_some_and(|n| n > MAX_BODY as u64)
    {
        return Err("video.error.wechatResponse".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        if bytes.len().saturating_add(chunk.len()) > MAX_BODY {
            return Err("video.error.wechatResponse".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    String::from_utf8(bytes).map_err(|_| "video.error.wechatResponse".into())
}

#[derive(Clone, Debug)]
struct Variant {
    id: String,
    url: String,
    width: u32,
    height: u32,
    quality: u32,
    bytes: Option<u64>,
    duration: Option<f64>,
}

#[derive(Debug)]
pub(super) struct ResolvedMedia {
    pub url: String,
    pub width: u32,
    pub height: u32,
}

fn fields(value: &str) -> HashMap<String, String> {
    static FIELDS: OnceLock<Regex> = OnceLock::new();
    FIELDS.get_or_init(|| Regex::new(r#"["']?\b([a-zA-Z_][a-zA-Z_0-9]*)["']?\s*:\s*\(?\s*('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|[0-9]+(?:\.[0-9]+)?)"#).unwrap())
        .captures_iter(value).map(|c| {
            let raw = &c[2];
            let raw = if raw.starts_with(['\'', '"']) { &raw[1..raw.len()-1] } else { raw };
            (c[1].to_owned(), decode(raw))
        }).collect()
}

// Decode the limited literal escaping emitted by WeChat. No eval or JS runtime.
fn decode(value: &str) -> String {
    let mut decoded = String::with_capacity(value.len());
    let mut chars = value.chars();
    while let Some(c) = chars.next() {
        if c != '\\' {
            decoded.push(c);
            continue;
        }
        match chars.next() {
            Some('x') => {
                let hex: String = chars.by_ref().take(2).collect();
                if let Some(c) = u32::from_str_radix(&hex, 16).ok().and_then(char::from_u32) {
                    decoded.push(c);
                }
            }
            Some('u') => {
                let hex: String = chars.by_ref().take(4).collect();
                if let Some(c) = u32::from_str_radix(&hex, 16).ok().and_then(char::from_u32) {
                    decoded.push(c);
                }
            }
            Some('n') => decoded.push('\n'),
            Some('r') => decoded.push('\r'),
            Some('t') => decoded.push('\t'),
            Some(c) => decoded.push(c),
            None => decoded.push('\\'),
        }
    }
    html_decode(&decoded)
}

fn html_decode(value: &str) -> String {
    static ENTITY: OnceLock<Regex> = OnceLock::new();
    ENTITY
        .get_or_init(|| Regex::new(r"&(#x[0-9a-fA-F]+|#[0-9]+|amp|quot|apos|lt|gt|nbsp);").unwrap())
        .replace_all(value, |c: &regex::Captures<'_>| match &c[1] {
            "amp" => "&".into(),
            "quot" => "\"".into(),
            "apos" => "'".into(),
            "lt" => "<".into(),
            "gt" => ">".into(),
            "nbsp" => " ".into(),
            numeric => {
                let number = if let Some(hex) = numeric.strip_prefix("#x") {
                    u32::from_str_radix(hex, 16).ok()
                } else {
                    numeric[1..].parse::<u32>().ok()
                };
                number
                    .and_then(char::from_u32)
                    .map(|c| c.to_string())
                    .unwrap_or_else(|| c[0].into())
            }
        })
        .into_owned()
}

fn attributes(tag: &str) -> HashMap<String, String> {
    static ATTRS: OnceLock<Regex> = OnceLock::new();
    ATTRS
        .get_or_init(|| {
            Regex::new(r#"([a-zA-Z_][a-zA-Z_0-9-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')"#).unwrap()
        })
        .captures_iter(tag)
        .map(|c| {
            (
                c[1].to_ascii_lowercase(),
                html_decode(c.get(2).or_else(|| c.get(3)).unwrap().as_str()),
            )
        })
        .collect()
}

struct Article {
    title: String,
    vids: Vec<String>,
    variants: HashMap<String, Vec<Variant>>,
}

fn parse_article(page: &str) -> Result<Article, String> {
    if page.len() > MAX_BODY {
        return Err("video.error.wechatResponse".into());
    }
    static TAGS: OnceLock<Regex> = OnceLock::new();
    static IDS: OnceLock<Regex> = OnceLock::new();
    static ARRAY: OnceLock<Regex> = OnceLock::new();
    let mut title = String::new();
    let mut vids = Vec::new();
    let mut external = false;
    let mut add = |vid: &str| {
        if native_vid(vid) && !vids.iter().any(|v| v == vid) {
            vids.push(vid.to_owned());
        }
    };
    for tag in TAGS
        .get_or_init(|| Regex::new(r"(?is)<(mpvideo|iframe|video|meta)\b[^>]*>").unwrap())
        .captures_iter(page)
    {
        let attrs = attributes(&tag[0]);
        if tag[1].eq_ignore_ascii_case("meta") {
            if attrs.get("property").is_some_and(|s| s == "og:title") {
                title = attrs.get("content").cloned().unwrap_or_default();
            }
            continue;
        }
        for name in ["vid", "data-vid", "data-mpvid"] {
            if let Some(vid) = attrs.get(name) {
                add(vid);
            }
        }
        for name in ["src", "data-src"] {
            if let Some(src) = attrs.get(name).and_then(|s| {
                Url::options()
                    .base_url(Some(&Url::parse(REFERER).unwrap()))
                    .parse(s)
                    .ok()
            }) {
                external |= src
                    .host_str()
                    .is_some_and(|host| host == "v.qq.com" || host.ends_with(".v.qq.com"));
                for (_, vid) in src.query_pairs().filter(|(name, _)| name == "vid") {
                    add(&vid);
                }
            }
        }
    }
    let ids = IDS.get_or_init(|| Regex::new(r#"["']?\b(?:video_id|vid)["']?\s*[:=]\s*['"]((?:wxv_[a-zA-Z0-9_-]+)|(?:[0-9]{10,}))['"]"#).unwrap());
    let mut variants: HashMap<String, Vec<Variant>> = HashMap::new();
    let mut processed = HashSet::new();
    for (occurrence, capture) in ids.captures_iter(page).enumerate() {
        if occurrence >= MAX_VIDEOS * 8 {
            return Err("video.error.wechatResponse".into());
        }
        let vid = &capture[1];
        add(vid);
        let matched = capture.get(0).unwrap();
        // Find the containing object, then stay inside it. A following video's
        // array must never be assigned to an earlier video without variants.
        let Some(start) = page[..matched.start()].rfind('{') else {
            continue;
        };
        if !processed.insert((vid.to_owned(), start)) {
            continue;
        }
        let Some(body) = balanced(&page[start..], b'{', b'}') else {
            continue;
        };
        let offset = matched.end() - start;
        if offset >= body.len() {
            continue;
        }
        let tail = &body[offset..];
        let Some(array_match) = ARRAY
            .get_or_init(|| Regex::new(r#"["']?\bmp_video_trans_info["']?\s*:\s*\["#).unwrap())
            .find(tail)
        else {
            continue;
        };
        let Some(array) = balanced(&tail[array_match.end() - 1..], b'[', b']') else {
            continue;
        };
        let mut remaining = &array[1..array.len() - 1];
        while let Some(start) = remaining.find('{') {
            let Some(object) = balanced(&remaining[start..], b'{', b'}') else {
                break;
            };
            if let Some(variant) = variant(fields(object)) {
                let values = variants.entry(vid.into()).or_default();
                if !values.iter().any(|v| v.id == variant.id) {
                    values.push(variant);
                }
            }
            remaining = &remaining[start + object.len()..];
        }
    }
    if vids.len() > MAX_VIDEOS {
        return Err("video.error.wechatResponse".into());
    }
    if vids.is_empty() {
        // Only inspect page-level markers; normal article JS contains generic
        // captcha and deletion code, so broad keyword matching is incorrect.
        static SCRIPTS: OnceLock<Regex> = OnceLock::new();
        let visible = SCRIPTS
            .get_or_init(|| Regex::new(r"(?is)<script\b[^>]*>.*?</script>|<!--.*?-->").unwrap())
            .replace_all(page, "");
        let error = if visible.contains("id=\"js_verify\"")
            || visible.contains("id=\"captcha\"")
            || visible.contains("环境异常")
            || visible.contains("访问过于频繁")
        {
            "video.error.wechatVerification"
        } else if visible.contains("该内容已被发布者删除")
            || visible.contains("此内容因违规无法查看")
            || visible.contains("该内容暂时无法查看")
            || visible.contains("此内容已被删除")
        {
            "video.error.wechatUnavailable"
        } else if external {
            "video.error.wechatExternal"
        } else {
            "video.error.wechatNoVideo"
        };
        return Err(error.into());
    }
    if title.trim().is_empty() {
        static TITLE: OnceLock<Regex> = OnceLock::new();
        title = TITLE
            .get_or_init(|| Regex::new(r"(?is)<title[^>]*>(.*?)</title>").unwrap())
            .captures(page)
            .map(|c| html_decode(&c[1]).trim().to_owned())
            .unwrap_or_default();
    }
    if title.is_empty() {
        title = "WeChat".into();
    }
    title = title.chars().take(300).collect();
    Ok(Article {
        title,
        vids,
        variants,
    })
}

async fn parse_article_async(page: String) -> Result<Article, String> {
    // Multi-megabyte article templates must not occupy a Tokio I/O worker.
    // Bound CPU work even if several dialogs are preparing at the same time.
    static SLOTS: OnceLock<std::sync::Arc<tokio::sync::Semaphore>> = OnceLock::new();
    let permit = SLOTS
        .get_or_init(|| std::sync::Arc::new(tokio::sync::Semaphore::new(3)))
        .clone()
        .acquire_owned()
        .await
        .map_err(|_| "video.error.state")?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        parse_article(&page)
    })
    .await
    .map_err(|_| "video.error.wechatResponse")?
}

// Return one balanced object/array, ignoring delimiters in quoted strings.
fn balanced(value: &str, open: u8, close: u8) -> Option<&str> {
    if value.as_bytes().first().copied() != Some(open) {
        return None;
    }
    let mut depth = 0usize;
    let mut quote = None;
    let mut escape = false;
    for (index, byte) in value.bytes().enumerate() {
        if escape {
            escape = false;
            continue;
        }
        if let Some(q) = quote {
            if byte == b'\\' {
                escape = true;
            } else if byte == q {
                quote = None;
            }
            continue;
        }
        if matches!(byte, b'\'' | b'"' | b'`') {
            quote = Some(byte);
        } else if byte == open {
            depth += 1;
        } else if byte == close {
            depth = depth.checked_sub(1)?;
            if depth == 0 {
                return Some(&value[..=index]);
            }
        }
    }
    None
}

fn variant(mut data: HashMap<String, String>) -> Option<Variant> {
    let raw = data.remove("url")?;
    let mut url = Url::parse(&raw).ok()?;
    if !is_media_url(&url) {
        return None;
    }
    // The official page upgrades its embedded HTTP media URLs to HTTPS.
    url.set_scheme("https").ok()?;
    let number = |key: &str| {
        data.get(key)
            .and_then(|s| s.parse::<u32>().ok())
            .unwrap_or(0)
    };
    let width = number("width");
    let height = number("height");
    if width > 65535 || height > 65535 {
        return None;
    }
    let quality = number("video_quality_level").max(number("quality_level"));
    let id = data
        .get("format_id")
        .filter(|id| token(id, 32))
        .cloned()
        .unwrap_or_else(|| format!("{width}x{height}q{quality}"));
    Some(Variant {
        id,
        url: url.into(),
        width,
        height,
        quality,
        bytes: data
            .get("filesize")
            .and_then(|n| n.parse().ok())
            .filter(|n| *n > 0),
        duration: data
            .get("duration")
            .and_then(|n| n.parse::<f64>().ok())
            .filter(|n| n.is_finite() && *n > 0.),
    })
}

fn api_variants(body: &str) -> Result<Vec<Variant>, String> {
    let json: serde_json::Value =
        serde_json::from_str(body).map_err(|_| "video.error.wechatVerification")?;
    if let Some(code) = json.get("base_resp").and_then(|b| b.get("ret")) {
        if code != 0 && code != "0" {
            return Err("video.error.wechatVerification".into());
        }
    }
    let values = json
        .get("url_info")
        .and_then(|v| v.as_array())
        .ok_or("video.error.wechatResponse")?;
    let variants: Vec<_> = values
        .iter()
        .filter_map(|v| {
            let object = v.as_object()?;
            variant(
                object
                    .iter()
                    .filter_map(|(key, value)| {
                        let value = value
                            .as_str()
                            .map(decode)
                            .or_else(|| value.as_u64().map(|n| n.to_string()))?;
                        Some((key.clone(), value))
                    })
                    .collect(),
            )
        })
        .collect();
    if variants.is_empty() {
        return Err("video.error.wechatUnavailable".into());
    }
    Ok(variants)
}

async fn fallback(client: &reqwest::Client, vid: &str) -> Result<Vec<Variant>, String> {
    let mut endpoint = Url::parse("https://mp.weixin.qq.com/mp/videoplayer").unwrap();
    endpoint
        .query_pairs_mut()
        .append_pair("action", "get_mp_video_play_url")
        .append_pair("vid", vid);
    api_variants(&text(client, endpoint).await?)
}

fn preview(page: PlaybackPage, article: Article) -> Result<VideoPreview, String> {
    let count = article.vids.len() as u32;
    let mut formats = Vec::new();
    let mut duration = None;
    for (index, vid) in article.vids.iter().enumerate() {
        let Some(variants) = article.variants.get(vid) else {
            return Err("video.error.wechatUnavailable".into());
        };
        // Pixels determine quality. Format IDs are opaque and do not imply 1080p.
        let mut ranked: Vec<_> = variants.iter().collect();
        ranked.sort_by_key(|v| {
            std::cmp::Reverse((u64::from(v.width) * u64::from(v.height), v.quality))
        });
        let mut dimensions = Vec::new();
        for variant in ranked {
            if dimensions.contains(&(variant.width, variant.height)) {
                continue;
            }
            dimensions.push((variant.width, variant.height));
            if count == 1 {
                duration = variant.duration;
            }
            formats.push(VideoFormat {
                id: format!("wechat:{vid}:{}", variant.id),
                width: variant.width,
                height: variant.height,
                ext: "mp4".into(),
                bytes: variant.bytes,
                estimated: false,
                video_id: Some(vid.clone()),
                video_index: Some(index as u32 + 1),
                video_count: Some(count),
            });
        }
    }
    if formats.is_empty() {
        return Err("video.error.wechatUnavailable".into());
    }
    Ok(VideoPreview {
        preview_id: Uuid::new_v4(),
        media_id: "wechat".into(),
        page_url: page.url.into(),
        site: "WeChat".into(),
        title: article.title,
        thumbnail: None,
        duration,
        formats,
    })
}

pub(super) async fn inspect(
    page: PlaybackPage,
    proxy: &ProxyRoute,
) -> Result<VideoPreview, String> {
    if is_media_url(&page.url) {
        let title = page
            .url
            .path_segments()
            .and_then(|mut s| s.next_back())
            .unwrap_or("WeChat.mp4")
            .strip_suffix(".mp4")
            .unwrap_or("WeChat")
            .to_owned();
        return Ok(VideoPreview {
            preview_id: Uuid::new_v4(),
            media_id: "wechat:direct".into(),
            page_url: page.url.into(),
            site: "WeChat".into(),
            title,
            thumbnail: None,
            duration: None,
            formats: vec![VideoFormat {
                id: "wechat:direct".into(),
                width: 0,
                height: 0,
                ext: "mp4".into(),
                bytes: None,
                estimated: false,
                video_id: None,
                video_index: None,
                video_count: None,
            }],
        });
    }
    if !is_article_url(&page.url) {
        return Err("video.error.unsupported".into());
    }
    tokio::time::timeout(DEADLINE, async {
        let client = client(proxy)?;
        let body = text(&client, page.url.clone()).await?;
        let mut article = parse_article_async(body).await?;
        let missing: Vec<_> = article
            .vids
            .iter()
            .filter(|id| !article.variants.contains_key(*id))
            .cloned()
            .collect();
        let resolved: Vec<_> = stream::iter(missing.into_iter().map(|vid| {
            let client = &client;
            async move { fallback(client, &vid).await.map(|values| (vid, values)) }
        }))
        .buffer_unordered(3)
        .try_collect()
        .await?;
        article.variants.extend(resolved);
        preview(page, article)
    })
    .await
    .map_err(|_| "video.error.wechatTimeout")?
}

pub(super) async fn resolve(
    page: &str,
    _media_id: Option<&str>,
    selector: &str,
    proxy: &ProxyRoute,
) -> Result<ResolvedMedia, String> {
    let url = Url::parse(page).map_err(|_| "video.error.unsupported")?;
    if is_media_url(&url) && selector == "wechat:direct" {
        return Ok(ResolvedMedia {
            url: page.to_owned(),
            width: 0,
            height: 0,
        });
    }
    if !is_article_url(&url) {
        return Err("video.error.unsupported".into());
    }
    let (vid, format) = selector
        .strip_prefix("wechat:")
        .and_then(|s| s.split_once(':'))
        .filter(|(vid, format)| native_vid(vid) && token(format, 32))
        .ok_or("video.error.formatGone")?;
    tokio::time::timeout(DEADLINE, async {
        let client = client(proxy)?;
        let body = text(&client, url).await?;
        let mut article = parse_article_async(body).await?;
        if !article.vids.iter().any(|id| id == vid) {
            return Err("video.error.formatGone".into());
        }
        let variants = match article.variants.remove(vid) {
            Some(variants) => variants,
            None => fallback(&client, vid).await?,
        };
        let selected = variants
            .into_iter()
            .find(|v| v.id == format)
            .ok_or("video.error.formatGone")?;
        Ok(ResolvedMedia {
            url: selected.url,
            width: selected.width,
            height: selected.height,
        })
    })
    .await
    .map_err(|_| "video.error.wechatTimeout")?
}

#[cfg(test)]
mod tests {
    use super::*;
    const PAGE: &str = r#"<meta property="og:title" content="文章 &amp; 视频" />
        <iframe data-mpvid="wxv_1234567890" data-src="/mp/readtemplate?vid=wxv_1234567890"></iframe>
        <mpvideo vid="wxv_2234567890"></mpvideo>
        <script>var data = { video_page_infos: [
        {video_id: 'wxv_1234567890', mp_video_trans_info: [
          {format_id:'10002' * 1,width:'540' * 1,height:'960' * 1,video_quality_level:'3',filesize:'12345',duration:'182',url:'http:\/\/mpvideo.qpic.cn/a.f10002.mp4?dis_k=test\x26amp;auth_key=key'},
          {format_id:'10003',width:540,height:960,video_quality_level:2,url:'https://mpvideo.qpic.cn/a.f10003.mp4?auth_key=x'},
          {format_id:'10004',width:'480',height:'854',url:'https://mpvideo.qpic.cn/a.f10004.mp4?auth_key=x'}
        ]},
        {video_id:'wxv_2234567890',mp_video_trans_info:[{format_id:'10102',width:1920,height:1080,url:'https://mpvideo.qpic.cn/b.mp4?dis_k=2&amp;auth_key=k'}]}
        ]}; var duplicate = {video_id:'wxv_1234567890'};</script>"#;

    #[test]
    fn exact_host_and_article_shape_are_required() {
        for input in [
            "https://mp.weixin.qq.com/s/example",
            "http://mp.weixin.qq.com/s?__biz=abc&mid=123&idx=1&sn=xyz",
        ] {
            assert!(is_article_url(&input.parse().unwrap()), "{input}");
        }
        for input in [
            "https://mp.weixin.qq.com.evil.org/s/id",
            "https://mp.weixin.qq.com@evil.org/s/id",
            "https://mp.weixin.qq.com/",
            "https://mp.weixin.qq.com/s/",
            "https://mp.weixin.qq.com/s/id/extra",
            "https://mp.weixin.qq.com/s?__biz=abc&mid=123",
            "https://mp.weixin.qq.com:444/s/id",
            "https://user@mp.weixin.qq.com/s/id",
        ] {
            assert!(!is_article_url(&input.parse().unwrap()), "{input}");
        }
        assert!(is_media_url(
            &"https://mpvideo.qpic.cn/a.mp4?auth_key=x".parse().unwrap()
        ));
        assert!(!is_media_url(
            &"https://mpvideo.qpic.cn.evil.org/a.mp4".parse().unwrap()
        ));
    }

    #[test]
    fn native_page_preserves_video_identity_and_orders_by_pixels() {
        let article = parse_article(PAGE).unwrap();
        assert_eq!(article.title, "文章 & 视频");
        assert_eq!(article.vids, ["wxv_1234567890", "wxv_2234567890"]);
        assert_eq!(
            article.variants["wxv_1234567890"][0].url,
            "https://mpvideo.qpic.cn/a.f10002.mp4?dis_k=test&auth_key=key"
        );
        let preview = preview(
            super::super::sites::playback_url(&Url::parse("https://mp.weixin.qq.com/s/example").unwrap()).unwrap(),
            article,
        )
        .unwrap();
        assert_eq!(preview.formats.len(), 3);
        assert_eq!(
            (preview.formats[0].width, preview.formats[0].height),
            (540, 960)
        );
        assert_eq!(preview.formats[0].id, "wechat:wxv_1234567890:10002");
        assert_eq!(preview.formats[2].video_index, Some(2));
        assert_eq!(preview.formats[2].video_count, Some(2));
        assert_ne!(preview.formats[0].video_id, preview.formats[2].video_id);
    }

    #[test]
    fn missing_transcode_array_cannot_borrow_following_video() {
        let page = r#"<mpvideo vid='wxv_first'></mpvideo><mpvideo vid='wxv_second'></mpvideo>
        <script>var videos=[{video_id:'wxv_first'}, {video_id:'wxv_second',mp_video_trans_info:[
        {format_id:'10002',width:640,height:360,url:'https://mpvideo.qpic.cn/second.mp4'}]}];</script>"#;
        let article = parse_article(page).unwrap();
        assert!(!article.variants.contains_key("wxv_first"));
        assert_eq!(article.variants["wxv_second"][0].width, 640);
    }

    #[test]
    fn errors_distinguish_verification_unavailable_external_and_no_video() {
        for (page, expected) in [
            ("<h1>环境异常</h1>", "video.error.wechatVerification"),
            (
                "<h1>该内容已被发布者删除</h1>",
                "video.error.wechatUnavailable",
            ),
            (
                r#"<iframe src="https://v.qq.com/iframe/player.html?vid=wx0clsqxat6lzly601"></iframe>"#,
                "video.error.wechatExternal",
            ),
            ("<article>文字文章</article>", "video.error.wechatNoVideo"),
            (
                "<script>const error = '环境异常';</script><article>文字文章</article>",
                "video.error.wechatNoVideo",
            ),
        ] {
            assert_eq!(parse_article(page).err().unwrap(), expected);
        }
    }

    #[test]
    fn api_accepts_strings_and_numbers_but_never_untrusted_media_hosts() {
        let values = api_variants(r#"{"base_resp":{"ret":0},"url_info":[
          {"url":"https://evil.org/a.mp4","width":9999},
          {"url":"https://mpvideo.qpic.cn/a.mp4?x=1&amp;y=2","width":"540","height":960,"format_id":10002,"quality_level":3}
        ]}"#).unwrap();
        assert_eq!(values.len(), 1);
        assert_eq!((values[0].width, values[0].height), (540, 960));
        assert_eq!(values[0].id, "10002");
        assert!(values[0].url.ends_with("?x=1&y=2"));
        assert_eq!(
            api_variants("<html>验证</html>").unwrap_err(),
            "video.error.wechatVerification"
        );
    }

    #[tokio::test]
    async fn direct_preview_has_no_network_or_extractor_dependency() {
        let url = Url::parse("https://mpvideo.qpic.cn/a.mp4?auth_key=test").unwrap();
        let result = inspect(
            super::super::sites::playback_url(&url).unwrap(),
            &ProxyRoute::Manual("not a valid proxy".into()),
        )
        .await
        .unwrap();
        assert_eq!(result.formats[0].id, "wechat:direct");
        assert_eq!(
            resolve(url.as_str(), None, "wechat:direct", &ProxyRoute::System)
                .await
                .unwrap()
                .url,
            url.as_str()
        );
    }

}
