# Native videos in WeChat Official Account articles

[中文](./wechat-video.md) | [English](./wechat-video.en.md)

[Project overview](../README.en.md) · [Getting started](getting-started.en.md)

## User workflow

In **New download**, paste `mp.weixin.qq.com/s/<article-id>` or an article link with an `/s` path and the `__biz`, `mid`, `idx`, and `sn` parameters. VD checks the protocol, full hostname, and path locally, identifies the link as a WeChat Official Account video, then reads the article. Detection runs independently of the general video extractor and does not require Python, yt-dlp, or FFmpeg.

The result card shows the article title, actual pixel dimensions, and available file sizes. If the article contains multiple native videos, each format indicates its video number. The highest resolution is selected by default for each video. Deselect unwanted videos or choose other resolutions. Different videos with the same resolution remain separate, and the filename includes the video number. Format IDs such as `10002` do not correspond to fixed resolutions.

Timeouts, WeChat verification requests, unavailable articles, missing native videos, and embedded Tencent Video each have distinct messages. You can retry or open the article in a browser to play it. You can also paste a full `mpvideo.qpic.cn/*.mp4` URL that you obtained manually. VD supplies the required Referer and desktop browser User-Agent automatically. Article extraction supports videos uploaded directly to the Official Account. Embedded WeChat Channels videos can play in the article but cannot be extracted from its URL. Live streams, live replays, and embedded Tencent Video players are also unsupported.

## Frontend and backend responsibilities

- **Frontend.** Shows immediate local detection, parsing status, and video and resolution choices. It caps the wait at 15 seconds, supports retries, and releases results that arrive after the timeout. Chinese and English use the same localization keys.
- **Rust routing.** Routes WeChat articles and direct video URLs through the native flow first and preserves signed query parameters. Other sites use the existing flow.
- **Rust extraction.** Reads data without executing page JavaScript. It prefers transcoding data in the page and requests the WeChat API if that data is missing. Extraction has a 12-second overall deadline, a four-second connection deadline, and an 8 MiB response limit. Redirects are restricted to trusted destinations.
- **Rust download.** Reuses video tasks' queue, concurrency slots, progress, pause/resume/cancel, and output reservation. It streams into a temporary file, validates the MP4 header and any available Content-Length, and publishes the file without overwriting an existing one.

Tasks store the source article and the video and format identifiers. Starting, resuming, or retrying parses the article again. Temporary signatures obtained from the article are not kept as long-term sources. A CDN rejection triggers one attempt to refresh the URL. A manually pasted direct URL has no article to refresh from. Copy a new URL if it expires.

Partial data is reused only if the server provides a strong ETag and the range and length match. If the server returns a full response, the download starts over to keep different versions from being combined. Network stalls have their own deadline. Cancellation and bandwidth-limit waits are interruptible. Resume files do not store signed URLs extracted from the article.

## Verification

Targeted Rust tests cover article link detection, transcoding data extraction, resolution ordering, transfer validation, and resuming. Frontend tests cover detection hints, timeouts, resolution selection, and retries.

The following test uses the live network and task queue. Replace the example with an article containing a video you have permission to save.

```sh
VD_WECHAT_ARTICLE_URL='https://mp.weixin.qq.com/s/example' \
  cargo test --manifest-path src-tauri/Cargo.toml --lib live_wechat_task_queue -- --ignored --nocapture
```

Keep article source, signed media URLs, and downloaded videos out of the repository.
