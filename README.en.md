# VersaDown (VD)

[中文](./README.md) | [English](./README.en.md)

**Manage file downloads, web videos, and cloud-drive files in one app.**

VersaDown is a local-first desktop download client for Windows, macOS, and Linux. Open **New download** to add regular files, magnet links or torrents, video pages, and cloud-drive share links. Choose what to download and where to save it, then manage everything in the same task list.

[Official website](https://www.versadown.com/) · [Download](https://github.com/liuwenhuan/versadown/releases/latest) · [Getting started](docs/getting-started.en.md) · [CLI and MCP](docs/cli.en.md) · [Report an issue](https://github.com/liuwenhuan/versadown/issues)

![VersaDown V019 downloads with status filters, showing each task's name, size, progress, and speed](docs/screenshots/v019/en/downloads.png)

This guide covers the current source code. Screenshots show the V019 interface with sample tasks, accounts, and paths. Some controls and layouts have changed. See [GitHub Releases](https://github.com/liuwenhuan/versadown/releases/latest) for available installers.

## Download and install

| Platform | Package | Installation |
| --- | --- | --- |
| Windows 10 / 11 · x64 | `.exe` installer | Run the installer. WebView2 Runtime is required. |
| macOS 12+ · Apple Silicon / Intel | `.dmg` for your Mac's architecture | Drag `VersaDown.app` into Applications. |
| Linux · x86_64 | `.deb`, `.rpm`, `.AppImage` | Choose the package for your distribution or run the AppImage. |

The packages include the download engine, yt-dlp, and FFmpeg. To run from source, see [Development and builds](docs/development.en.md).

Before installing, run `sha256sum "filename"` (Linux), `shasum -a 256 "filename"` (macOS), or `Get-FileHash "filename" -Algorithm SHA256` (Windows PowerShell) and compare the result with the entry for that filename in the `SHA256SUMS*` file for your [release](https://github.com/liuwenhuan/versadown/releases) and platform.

On first launch, a six-step tour shows how to start a download, connect a drive, and choose where to search. You can skip the tour and restart it from **About → How to use → Replay tour**.

## Start with a link

1. Click **New download** in the upper-right corner (`Ctrl+N` / `⌘N`) and paste one or more links, or text containing links, in the left pane. VD detects and parses supported links automatically.
2. In **Parsed results** on the right, select individual items or use **Select all downloadable items**. If an item needs an access code or cloud-drive authorization, complete that step and return to the item. Your other selections and save location are kept.
3. Check the **Save to** location at the bottom or use **Choose folder** to select another one. Click **Start download** to submit the selected items. When private tasks are enabled, **Private download** is available in the dropdown next to the button.

![New download dialog with links on the left, selected results on the right, and the save location at the bottom](docs/screenshots/v019/en/new-download.png)

Unfinished items stay in the dialog when you close it. To find existing tasks or cloud files, click the magnifying glass in the upper-right corner (`Ctrl+K` / `⌘K`) and choose **Downloads** or **My cloud drives**.

In **Downloads**, hover over a task row to reveal start, pause, and more actions in the **Size** column. Click the task name to open its details on the right. For torrents and magnet links that support file-level controls, choose the files you want in the details panel and apply your selection.

<details>
<summary>View task details and file selection</summary>

![Task details in the dark theme, showing file sizes, status, progress, and controls to apply a file selection](docs/screenshots/v019/en/task-details.png)

</details>

See [Getting started](docs/getting-started.en.md) for cloud-drive authorization, recovering failed downloads, common settings, and private tasks.

## What you can download

| Content | What VD does |
| --- | --- |
| Regular files | Handles HTTP/HTTPS, FTP, ED2K, and Xunlei links, with batch entry, queue management, and download resuming. |
| Magnet links and torrents | Reads magnet links and `.torrent` files and lets you choose which files to download once the list is available. |
| Web videos | Extracts videos from playback pages, shows the title, thumbnail, and duration, and lets you pick a resolution. Separate audio and video streams are merged automatically. |
| Direct media URLs | Supports HLS (`.m3u8`) and MPEG-DASH (`.mpd`). |
| Cloud-drive files | Browse, upload, download, and manage files after authorizing an account. Available operations depend on the provider. |
| Cloud-drive shares | Detects share links and access codes, lets you select files, and guides you through any authorization or saving to your drive that the provider requires. |

Keep the `#key` in public MEGA file and folder URLs. VD can download them without signing in and decrypt them locally. Gofile links open in a dedicated browser window where you can enter the password, select files, and hand them off to VD.

Resuming a download depends on the source service, whether the link is still valid, and whether the local resume data is intact. Cloud-drive speeds and available operations depend on account permissions, the provider's API, and network conditions.

## Extract and download videos

Paste a video playback page into **New download** to see the available resolutions. You can parse several links at once or select more than one resolution for the same video. VD supports short links from YouTube and Bilibili and multi-part Bilibili video pages.

![Parsed video results showing the title, duration, format, and available resolutions](docs/screenshots/v019/en/video-download.png)

On-demand sources such as CCTV, AcFun, Weibo, PeerTube, and Wikimedia use the same local extraction process. VD also looks for videos on ordinary web pages. If it finds none, you can switch to a regular download when prompted.

For videos that require sign-in, open **Settings → Advanced & diagnostics → Video extraction**, select a Netscape-format `cookies.txt` file you are authorized to use, and save the settings. VD does not read browser cookies automatically.

VD extracts on-demand video. Live stream recording, full-playlist downloads, and DRM-protected content are unsupported. Available formats depend on what the site serves to you, and site or regional restrictions may affect downloads. [Video tools and licenses](src-tauri/video-tool-notices/SOURCE.md)

### Videos in WeChat Official Account articles

Paste an article link such as `mp.weixin.qq.com/s/…` into **New download**. VD detects the article automatically. Once parsing finishes, choose the video and resolution on the right and click **Start download**. If the article contains several downloadable videos, you can select them individually.

| Video in the article | Support |
| --- | --- |
| Video uploaded directly to the Official Account | VD can extract and download it when the article is accessible and WeChat returns a usable video URL. You can choose from the available resolutions. |
| Embedded WeChat Channels video | VD cannot extract it from the article URL. It may report that no native video was found even when the video plays in WeChat. |
| Embedded Tencent Video, live streams, and live replays | Unsupported through the article downloader. |

If WeChat restricts access or asks you to verify your identity, open the original article from the parsed results to check it. Download only videos you have permission to save. See [WeChat article videos](docs/wechat-video.en.md) for details.

![WeChat Official Account article link on the left and video resolution choices on the right](docs/screenshots/v019/en/wechat-article-video.png)

## Manage and search cloud drives

Open **My cloud drives** in the sidebar, hover over a provider, and click the key icon to sign in. Click a folder name or double-click its row to open it, then select files to download. Uploads, folder creation, sharing, and trash are available where supported by the provider.

**[Search across drives](docs/getting-started.en.md#search-across-drives)** works with Quark Drive, PikPak, Baidu Netdisk, Aliyun Drive, Xunlei Drive, UC Drive, and MEGA. In the search dialog, choose **My cloud drives**, enter a file or folder name, and press Enter to search your connected personal drives. Select a result to locate a file or open a folder.

**Google Drive and OneDrive Personal** public share links work in **New download** without signing in. To browse your own files, you need a build with the provider's OAuth client configured. Browser authorization grants read-only access for browsing and downloading. Neither provider supports cross-drive search. Google Drive also includes **Shared with me** and **Shared drives**.

![Cloud-drive workspace with a file selected and download, share, and more actions in the toolbar](docs/screenshots/v019/en/cloud-files.png)

## Lists and appearance

In the download and cloud file lists, drag a divider between column headers to resize columns or double-click it to restore the default widths.

In **Settings → General → Color scheme**, choose **Year of the Sheep · First Snow** for falling snow and a glacier icon on the floating launcher. Click the sheep in the sidebar for a New Year greeting.

<details>
<summary>View cloud accounts and settings</summary>

**My cloud drives** shows account details and authorization status for each provider.

![My cloud drives showing providers and their authorization status](docs/screenshots/v019/en/cloud-accounts.png)

Set your default save location in **Settings → Downloads & transfers** and choose your language and appearance in **Settings → General**.

![General settings showing language, appearance, and desktop behavior controls](docs/screenshots/v019/en/settings.png)

</details>

## CLI and MCP

Since 0.4.0, the desktop distribution has included `vd-cli` and `vd-mcp-server`. Scripts and AI clients that support local stdio MCP can use VD's download and cloud-drive features.

Open **Settings → Advanced & diagnostics → Agent access**, turn on **Allow local Agent access**, and select **Save access and permissions**. Use **Copy MCP JSON** and add the copied configuration to your client. Once connected, call `vd_health` to check the host and download engine.

> Use VD to download this link and let me choose where to save it. Tell me the file path when the download finishes.

The CLI and MCP start the background host as needed. The VD window asks for confirmation when an operation needs local file access or cloud account authorization. A desktop environment is required. Headless servers and remote MCP deployments are unsupported.

[Setup walkthrough, command examples, and tool reference](docs/cli.en.md)

## Data, privacy, and updates

VD stores task history and settings locally and protects cloud-drive credentials with the system credential store. In **Settings → Advanced & diagnostics → Private tasks**, you can hide private tasks and set a password. Hiding tasks changes their visibility in the app. Files on disk stay unencrypted, and the CLI and MCP cannot access private tasks.

Optional AI analysis sends redacted, human-readable text from the current task to the service you configure. Debug logging is off by default. Review diagnostic logs and remove private URLs and account information before sharing them.

VD checks the official website for version information in the background after launch. You can also select **Check for updates** in **About**. When an update is available, use **Download from official website** to choose an installer. Downloads continue normally if the update check fails.

## Development and contributing

VD uses Tauri 2, React, TypeScript, and Rust. The desktop UI runs in the system WebView. File and media downloads use aria2-next, a Rust FTP engine, and tools including yt-dlp and FFmpeg.

- [Getting started](docs/getting-started.en.md) covers the updated interface, downloading, cloud drives, and settings.
- [CLI and MCP](docs/cli.en.md) covers Agent setup, commands, resuming after authorization, and looking up results.
- [Development and builds](docs/development.en.md) covers environment setup, platform builds, and verification.
- [Development and verification guidelines](AGENTS.en.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
- For [issues and suggestions](https://github.com/liuwenhuan/versadown/issues), include the app version, your operating system, and steps to reproduce the issue.

## Community

- [LINUX DO](https://linux.do/), a community for technical discussion and open-source sharing.
