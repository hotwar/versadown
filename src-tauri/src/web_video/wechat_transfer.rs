//! Native transfer of WeChat's signed MP4 files. The task keeps the article and
//! stable selection; signed URLs are refreshed in memory, never checkpointed.
use super::{transfer::Progress, wechat};
use crate::network_proxy::ProxyRoute;
use reqwest::{header, Client, Response, StatusCode};
use serde::{Deserialize, Serialize};
use std::{path::Path, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    sync::oneshot,
    time::Instant,
};

const STALL_TIMEOUT: Duration = Duration::from_secs(15);
const CHECKPOINT_FILE: &str = "wechat-transfer.json";
const PAYLOAD_FILE: &str = "payload.mp4.part";

#[derive(Serialize, Deserialize)]
struct Checkpoint {
    selector: String,
    etag: String,
    total: u64,
}

fn client(proxy: &ProxyRoute) -> Result<Client, String> {
    let builder = Client::builder()
        .connect_timeout(Duration::from_secs(4))
        .read_timeout(STALL_TIMEOUT)
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() < 4 && wechat::is_media_url(attempt.url()) {
                attempt.follow()
            } else {
                attempt.error("untrusted media redirect")
            }
        }));
    proxy
        .apply_reqwest(builder)?
        .build()
        .map_err(|_| "video.error.network".into())
}

fn network_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "video.error.wechatTimeout".into()
    } else {
        "video.error.network".into()
    }
}

fn strong_etag(response: &Response) -> Option<String> {
    let value = response.headers().get(header::ETAG)?.to_str().ok()?;
    (value.starts_with('"') && value.ends_with('"') && value.len() <= 512).then(|| value.to_owned())
}

fn mp4_header(bytes: &[u8]) -> bool {
    bytes.len() >= 12 && &bytes[4..8] == b"ftyp"
}

async fn resumable(folder: &Path, selector: &str) -> Option<(Checkpoint, u64)> {
    let checkpoint_path = folder.join(CHECKPOINT_FILE);
    if tokio::fs::metadata(&checkpoint_path).await.ok()?.len() > 4096 {
        return None;
    }
    let bytes = tokio::fs::read(checkpoint_path).await.ok()?;
    let checkpoint: Checkpoint = serde_json::from_slice(&bytes).ok()?;
    if checkpoint.selector != selector
        || !checkpoint.etag.starts_with('"')
        || !checkpoint.etag.ends_with('"')
        || checkpoint.etag.len() > 512
    {
        return None;
    }
    let mut partial = tokio::fs::File::open(folder.join(PAYLOAD_FILE))
        .await
        .ok()?;
    let length = partial.metadata().await.ok()?.len();
    let mut header = [0; 12];
    partial.read_exact(&mut header).await.ok()?;
    (mp4_header(&header) && length < checkpoint.total).then_some((checkpoint, length))
}

fn response_length(
    response: &Response,
    resume: Option<&(Checkpoint, u64)>,
) -> Result<(u64, Option<u64>), String> {
    match response.status() {
        StatusCode::OK => Ok((0, response.content_length())),
        StatusCode::PARTIAL_CONTENT => {
            let (checkpoint, offset) = resume.ok_or("video.error.wechatResponse")?;
            if strong_etag(response).as_deref() != Some(checkpoint.etag.as_str()) {
                return Err("video.error.wechatResponse".into());
            }
            let value = response
                .headers()
                .get(header::CONTENT_RANGE)
                .and_then(|v| v.to_str().ok())
                .ok_or("video.error.wechatResponse")?;
            let (range, total) = value
                .strip_prefix("bytes ")
                .and_then(|v| v.split_once('/'))
                .ok_or("video.error.wechatResponse")?;
            let (start, end) = range.split_once('-').ok_or("video.error.wechatResponse")?;
            let number = |v: &str| v.parse::<u64>().map_err(|_| "video.error.wechatResponse");
            let (start, end, total) = (number(start)?, number(end)?, number(total)?);
            if start != *offset
                || start >= total
                || total != checkpoint.total
                || end.checked_add(1) != Some(total)
                || response
                    .content_length()
                    .is_some_and(|length| length != total - start)
            {
                return Err("video.error.wechatResponse".into());
            }
            Ok((*offset, Some(total)))
        }
        StatusCode::FORBIDDEN | StatusCode::UNAUTHORIZED => Err("video.error.wechatExpired".into()),
        StatusCode::NOT_FOUND | StatusCode::GONE => Err("video.error.wechatUnavailable".into()),
        _ => Err("video.error.download".into()),
    }
}

/// Like the shared video worker, None means paused/cancelled and leaves only
/// private staging files. No extractor, subprocess, or FFmpeg is involved.
pub(super) async fn download_attempt(
    page: &str,
    selector: &str,
    media_id: Option<&str>,
    proxy: &ProxyRoute,
    rate: u64,
    folder: &Path,
    output: &Path,
    stop: &mut oneshot::Receiver<()>,
    report: impl FnMut(&Progress),
) -> Result<Option<u64>, String> {
    let client = client(proxy)?;
    let resume = resumable(folder, selector).await;
    let article = url::Url::parse(page)
        .ok()
        .is_some_and(|url| wechat::is_article_url(&url));
    let mut refresh = true;
    let response = loop {
        let media = tokio::select! {
            biased;
            _ = &mut *stop => return Ok(None),
            result = wechat::resolve(page, media_id, selector, proxy) => result?,
        };
        let mut request = client
            .get(&media.url)
            .header(header::REFERER, wechat::REFERER)
            .header(header::USER_AGENT, wechat::USER_AGENT)
            .header(header::ACCEPT_ENCODING, "identity");
        if let Some((checkpoint, length)) = &resume {
            request = request
                .header(header::RANGE, format!("bytes={length}-"))
                .header(header::IF_RANGE, &checkpoint.etag);
        }
        let response = tokio::select! {
            biased;
            _ = &mut *stop => return Ok(None),
            result = request.send() => result.map_err(network_error)?,
        };
        // One new signature can repair a stale CDN response. Repeated rejection
        // immediately becomes an actionable error rather than an endless retry.
        if article
            && refresh
            && matches!(
                response.status(),
                StatusCode::FORBIDDEN | StatusCode::UNAUTHORIZED
            )
        {
            refresh = false;
            continue;
        }
        break response;
    };
    receive(
        response,
        resume.as_ref(),
        selector,
        rate,
        folder,
        output,
        stop,
        report,
    )
    .await
}

async fn receive(
    mut response: Response,
    resume: Option<&(Checkpoint, u64)>,
    selector: &str,
    rate: u64,
    folder: &Path,
    output: &Path,
    stop: &mut oneshot::Receiver<()>,
    mut report: impl FnMut(&Progress),
) -> Result<Option<u64>, String> {
    let (offset, total) = response_length(&response, resume)?;
    if response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|value| value.starts_with("text/") || value.contains("json"))
    {
        return Err("video.error.wechatResponse".into());
    }
    tokio::fs::create_dir_all(folder)
        .await
        .map_err(|_| "video.error.output")?;
    let partial = folder.join(PAYLOAD_FILE);
    let mut file = tokio::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(offset == 0)
        .append(offset > 0)
        .open(&partial)
        .await
        .map_err(|_| "video.error.output")?;
    let checkpoint_path = folder.join(CHECKPOINT_FILE);
    if let (Some(etag), Some(total)) = (strong_etag(&response), total) {
        let checkpoint = Checkpoint {
            selector: selector.to_owned(),
            etag,
            total,
        };
        tokio::fs::write(&checkpoint_path, serde_json::to_vec(&checkpoint).unwrap())
            .await
            .map_err(|_| "video.error.output")?;
    } else {
        let _ = tokio::fs::remove_file(checkpoint_path).await;
    }
    let start = Instant::now();
    let mut last_report = start;
    let mut last_bytes = offset;
    let mut progress = Progress::default();
    progress.downloaded = offset;
    progress.total = total;
    report(&progress);
    let mut header = Vec::with_capacity(12);
    let mut header_verified = offset > 0;
    loop {
        let chunk = tokio::select! {
            biased;
            _ = &mut *stop => {
                file.flush().await.map_err(|_| "video.error.output")?;
                return Ok(None);
            },
            result = tokio::time::timeout(STALL_TIMEOUT, response.chunk()) => {
                result.map_err(|_| "video.error.wechatTimeout".to_owned()).and_then(|result| result.map_err(network_error))
            },
        };
        let chunk = match chunk {
            Ok(chunk) => chunk,
            Err(error) => {
                file.flush().await.map_err(|_| "video.error.output")?;
                return Err(error);
            }
        };
        let Some(chunk) = chunk else { break };
        let mut bytes = chunk.as_ref();
        if !header_verified {
            let prefix = (12 - header.len()).min(bytes.len());
            header.extend_from_slice(&bytes[..prefix]);
            bytes = &bytes[prefix..];
            if header.len() < 12 {
                continue;
            }
            if !mp4_header(&header) {
                return Err("video.error.wechatResponse".into());
            }
            file.write_all(&header)
                .await
                .map_err(|_| "video.error.output")?;
            progress.downloaded += header.len() as u64;
            header_verified = true;
        }
        // Bound filesystem writes and rate-limit increments independently of
        // the HTTP transport's chosen frame size. Finish each write before stop.
        let write_size = if rate > 0 {
            (rate / 4).clamp(1, 64 * 1024) as usize
        } else {
            64 * 1024
        };
        for bytes in bytes.chunks(write_size) {
            file.write_all(bytes)
                .await
                .map_err(|_| "video.error.output")?;
            progress.downloaded += bytes.len() as u64;
            if total.is_some_and(|total| progress.downloaded > total) {
                file.flush().await.map_err(|_| "video.error.output")?;
                return Err("video.error.wechatResponse".into());
            }
            if rate > 0 {
                let due = start
                    + Duration::from_secs_f64((progress.downloaded - offset) as f64 / rate as f64);
                tokio::select! {
                    biased;
                    _ = &mut *stop => {
                        file.flush().await.map_err(|_| "video.error.output")?;
                        return Ok(None);
                    },
                    _ = tokio::time::sleep_until(due) => {},
                }
            }
            let now = Instant::now();
            if now.duration_since(last_report) >= Duration::from_millis(500) {
                progress.speed = ((progress.downloaded - last_bytes) as f64
                    / now.duration_since(last_report).as_secs_f64())
                    as u64;
                report(&progress);
                last_report = now;
                last_bytes = progress.downloaded;
            }
        }
    }
    if !header_verified || total.is_some_and(|total| total != progress.downloaded) {
        file.flush().await.map_err(|_| "video.error.output")?;
        return Err("video.error.wechatResponse".into());
    }
    file.flush().await.map_err(|_| "video.error.output")?;
    file.sync_all().await.map_err(|_| "video.error.output")?;
    drop(file);
    if !matches!(stop.try_recv(), Err(oneshot::error::TryRecvError::Empty)) {
        return Ok(None);
    }
    let completed = tempfile::TempPath::try_from_path(partial).map_err(|_| "video.error.output")?;
    if let Err(error) = completed.persist_noclobber(output) {
        let _ = error.path.keep();
        return Err("video.error.output".into());
    }
    progress.speed = 0;
    report(&progress);
    let _ = tokio::fs::remove_dir_all(folder).await;
    Ok(Some(progress.downloaded))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;

    const MP4: &[u8] = b"\0\0\0\x18ftypisom\0\0\0\0isommp42sample-video-bytes";

    async fn mock_response(status: &str, headers: &str, body: &[u8]) -> Response {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let response = format!("HTTP/1.1 {status}\r\n{headers}\r\nConnection: close\r\n\r\n");
        let body = body.to_vec();
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = [0; 8192];
            stream.read(&mut request).await.unwrap();
            stream.write_all(response.as_bytes()).await.unwrap();
            stream.write_all(&body).await.unwrap();
        });
        Client::builder()
            .no_proxy()
            .build()
            .unwrap()
            .get(format!("http://{address}/video.mp4"))
            .send()
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn streams_mp4_and_never_overwrites_existing_output() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("staging");
        let output = root.path().join("video.mp4");
        let (_sender, mut stop) = oneshot::channel();
        let response =
            mock_response("200 OK", &format!("Content-Length: {}", MP4.len()), MP4).await;
        assert_eq!(
            receive(
                response,
                None,
                "wechat:direct",
                0,
                &folder,
                &output,
                &mut stop,
                |_| {}
            )
            .await
            .unwrap(),
            Some(MP4.len() as u64)
        );
        assert_eq!(tokio::fs::read(&output).await.unwrap(), MP4);
        assert!(!folder.exists());
        let response =
            mock_response("200 OK", &format!("Content-Length: {}", MP4.len()), MP4).await;
        assert_eq!(
            receive(
                response,
                None,
                "wechat:direct",
                0,
                &folder,
                &output,
                &mut stop,
                |_| {}
            )
            .await
            .unwrap_err(),
            "video.error.output"
        );
        assert_eq!(tokio::fs::read(&output).await.unwrap(), MP4);
    }

    #[tokio::test]
    async fn rejects_html_and_truncated_body_without_publishing_output() {
        for (body, declared) in [
            (b"<html>verification required</html>".as_slice(), 34),
            (MP4, MP4.len() + 50),
        ] {
            let root = tempfile::tempdir().unwrap();
            let output = root.path().join("video.mp4");
            let (_sender, mut stop) = oneshot::channel();
            let response =
                mock_response("200 OK", &format!("Content-Length: {declared}"), body).await;
            assert!(receive(
                response,
                None,
                "wechat:direct",
                0,
                &root.path().join("staging"),
                &output,
                &mut stop,
                |_| {}
            )
            .await
            .is_err());
            assert!(!output.exists());
        }
    }

    #[tokio::test]
    async fn resumes_only_with_matching_strong_validator_and_exact_range() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("staging");
        let output = root.path().join("video.mp4");
        tokio::fs::create_dir_all(&folder).await.unwrap();
        tokio::fs::write(folder.join(PAYLOAD_FILE), &MP4[..16])
            .await
            .unwrap();
        let checkpoint = Checkpoint {
            selector: "wechat:direct".into(),
            etag: "\"stable\"".into(),
            total: MP4.len() as u64,
        };
        tokio::fs::write(
            folder.join(CHECKPOINT_FILE),
            serde_json::to_vec(&checkpoint).unwrap(),
        )
        .await
        .unwrap();
        let resume = resumable(&folder, "wechat:direct").await.unwrap();
        assert!(resumable(&folder, "different-video").await.is_none());
        let (_sender, mut stop) = oneshot::channel();
        let headers = format!(
            "Content-Length: {}\r\nETag: \"stable\"\r\nContent-Range: bytes 16-{}/{}",
            MP4.len() - 16,
            MP4.len() - 1,
            MP4.len()
        );
        let response = mock_response("206 Partial Content", &headers, &MP4[16..]).await;
        assert_eq!(
            receive(
                response,
                Some(&resume),
                "wechat:direct",
                0,
                &folder,
                &output,
                &mut stop,
                |_| {}
            )
            .await
            .unwrap(),
            Some(MP4.len() as u64)
        );
        assert_eq!(tokio::fs::read(output).await.unwrap(), MP4);
    }

    #[tokio::test]
    async fn invalid_ranges_fail_before_touching_partial_file() {
        let resume = (
            Checkpoint {
                selector: "wechat:direct".into(),
                etag: "\"stable\"".into(),
                total: MP4.len() as u64,
            },
            16,
        );
        for (etag, start) in [("\"changed\"", 16), ("\"stable\"", 0)] {
            let headers = format!(
                "Content-Length: {}\r\nETag: {etag}\r\nContent-Range: bytes {start}-{}/{}",
                MP4.len() - 16,
                MP4.len() - 1,
                MP4.len()
            );
            let response = mock_response("206 Partial Content", &headers, &MP4[16..]).await;
            assert!(response_length(&response, Some(&resume)).is_err());
        }
    }

    #[tokio::test]
    async fn changed_etag_with_full_response_restarts_instead_of_appending() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("staging");
        let output = root.path().join("video.mp4");
        tokio::fs::create_dir_all(&folder).await.unwrap();
        tokio::fs::write(folder.join(PAYLOAD_FILE), &MP4[..16])
            .await
            .unwrap();
        let resume = (
            Checkpoint {
                selector: "wechat:direct".into(),
                etag: "\"old\"".into(),
                total: MP4.len() as u64,
            },
            16,
        );
        let (_sender, mut stop) = oneshot::channel();
        let response = mock_response(
            "200 OK",
            &format!("Content-Length: {}\r\nETag: \"new\"", MP4.len()),
            MP4,
        )
        .await;
        assert_eq!(
            receive(
                response,
                Some(&resume),
                "wechat:direct",
                0,
                &folder,
                &output,
                &mut stop,
                |_| {}
            )
            .await
            .unwrap(),
            Some(MP4.len() as u64)
        );
        assert_eq!(tokio::fs::read(output).await.unwrap(), MP4);
    }

    #[tokio::test]
    async fn cancellation_interrupts_stalled_network_read() {
        let root = tempfile::tempdir().unwrap();
        let output = root.path().join("video.mp4");
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut request = [0; 4096];
            stream.read(&mut request).await.unwrap();
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 1024\r\n\r\n")
                .await
                .unwrap();
            std::future::pending::<()>().await;
        });
        let response = Client::builder()
            .no_proxy()
            .build()
            .unwrap()
            .get(format!("http://{address}/video.mp4"))
            .send()
            .await
            .unwrap();
        let (sender, mut stop) = oneshot::channel();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(30)).await;
            sender.send(()).unwrap();
        });
        let result = tokio::time::timeout(
            Duration::from_secs(1),
            receive(
                response,
                None,
                "wechat:direct",
                0,
                &root.path().join("staging"),
                &output,
                &mut stop,
                |_| {},
            ),
        )
        .await;
        server.abort();
        assert!(result.unwrap().unwrap().is_none());
        assert!(!output.exists());
    }

    #[tokio::test]
    async fn cancelled_transfer_keeps_partial_and_has_no_completed_output() {
        let root = tempfile::tempdir().unwrap();
        let output = root.path().join("video.mp4");
        let (sender, mut stop) = oneshot::channel();
        sender.send(()).unwrap();
        let response =
            mock_response("200 OK", &format!("Content-Length: {}", MP4.len()), MP4).await;
        assert!(receive(
            response,
            None,
            "wechat:direct",
            0,
            &root.path().join("staging"),
            &output,
            &mut stop,
            |_| {}
        )
        .await
        .unwrap()
        .is_none());
        assert!(!output.exists());
    }

}
