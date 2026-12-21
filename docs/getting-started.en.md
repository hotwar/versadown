# Getting started with VersaDown

[中文](./getting-started.md) | [English](./getting-started.en.md)

[Project overview](../README.en.md) · [CLI and MCP](cli.en.md) · [Download](https://github.com/liuwenhuan/versadown/releases/latest)

This guide covers the current source code. See [GitHub Releases](https://github.com/liuwenhuan/versadown/releases/latest) for available installers. Screenshots show the V019 interface with sample tasks, accounts, and paths. Some controls and layouts have changed.

## Get to know the main window

On first launch, a six-step tour shows where to open **New download**, paste links, start a download, connect a drive, open search, and choose where to search. Select **Skip tour** to leave early. To replay it, open **About** and select **Show getting started guide**.

![Downloads workspace](screenshots/v019/en/downloads.png)

| Entry point | What it does |
| --- | --- |
| Downloads | View and manage tasks with the **All**, **Downloading**, **Completed**, and **Issues** filters. |
| My cloud drives | Manage account authorization and browse files in connected drives. |
| Settings | Adjust appearance, save locations, transfers, networking, and advanced features such as Agent access. |
| About | Check the version and updates or reopen the getting-started guide. |
| Magnifying glass in the upper-right corner | Find local tasks or [search across drives](#search-across-drives) (`Ctrl+K` / `⌘K`). |
| New download in the upper-right corner | Paste links and select what to download (`Ctrl+N` / `⌘N`). |

Use `Ctrl` on Windows and Linux or `⌘` on macOS. Close any other open dialog before using these shortcuts.

Use the arrows next to **My cloud drives** and **Settings** to expand or collapse their menus. In the download and cloud file lists, click a column header to sort, drag a divider to resize columns, or double-click a divider to restore the default widths. VD remembers widths separately for downloads and each drive.

## Create a download

![New download dialog](screenshots/v019/en/new-download.png)

1. Click **New download** and paste links in the left pane. Put multiple links on separate lines or paste a block of text containing links and access codes.
2. Wait for **Parsed results** to update on the right and select what you want. Expand folders or torrents to select files, or choose video resolutions. Use **Select all downloadable items** to select everything that is ready.
3. Check the **Save to** location at the bottom. Edit the path or use **Choose folder** to change it.
4. Click **Start download**. Submitted items appear in the task list. Unfinished items stay in the dialog so you can return to them.

Closing the dialog keeps unfinished items. Reopen it to continue or click **Clear** on the left to start over.

If an item needs an access code or authorization, complete the prompt on that item. You can submit other selected items while it is pending. For a duplicate source, follow the prompt to resume the existing task, open its file location, or download it again.

**Post-processing and password options** records passwords and post-processing notes. The notes do not run arbitrary extraction, renaming, or merging operations. Video audio and picture streams are merged as part of the video download workflow.

## Track progress and handle failures

The task list shows file names, status, size, and speed. Open a task's details to see its source. Select one or more tasks to pause, start, or remove them in bulk. Available actions for individual tasks depend on their status.

- **Find an existing task.** Click the magnifying glass, choose **Downloads**, and search by name, source, or error message. Select a result to locate the task.
- **Retry a failed download.** Read the error before retrying. Reauthorize an account if prompted, or review network settings if the connection mode needs to change.
- **Access a completed download.** Open the file or its folder. Video tasks also offer playback.
- **Remove a task.** Check whether the confirmation dialog will also delete the downloaded files.

Pausing and resuming depend on the source service, download method, URL validity, and the state of local resume data.

## Download web videos

![Video results and resolution options](screenshots/v019/en/video-download.png)

Paste a playback page URL into **New download**. Review the title, thumbnail, duration, and formats, then choose the resolutions you need. You can select multiple videos or multiple resolutions of the same video. Check the save location and click **Start download**. VD downloads the audio and video and merges them as needed.

For a video that requires sign-in, open **Settings → Advanced & diagnostics → Video extraction**, choose a Netscape-format `cookies.txt` file, and save the group. Subsequent extraction, new tasks, and retries use that configuration. Available resolutions depend on what the site serves to your account.

Live stream recording, full-playlist downloads, and DRM-protected content are unsupported. Site behavior, account permissions, region, and network conditions can affect extraction and transfer.

## Use cloud drives

![Cloud providers and account authorization status](screenshots/v019/en/cloud-accounts.png)

Click **My cloud drives** in the sidebar, hover over a provider, and click the key icon to sign in. Connected drives appear in the sidebar. If authorization expires, use the same icon to sign in again.

![Cloud-drive file workspace](screenshots/v019/en/cloud-files.png)

Click a folder name or double-click its row to open it. Select files and download them from the toolbar. Upload, new folder, rename, share, and trash actions depend on the provider.

To download someone else's share, paste the share link and access code into **New download**. VD shows the steps for any required authorization or saving to your drive. Keep the full `#key` in a public MEGA link. For a Gofile share, choose files in the dedicated browser window to hand the download to VD.

### Search across drives

VD searches file and folder names in your connected personal drives on Quark Drive, PikPak, Baidu Netdisk, Aliyun Drive, Xunlei Drive, UC Drive, and MEGA. File contents and public shares are outside the search scope. Tianyi, Google Drive, and OneDrive do not support this search.

1. Click the magnifying glass in the upper-right corner and choose **My cloud drives**. Enter all or part of a name, then press Enter or click **Search**.
2. VD searches the supported drives in parallel and groups results by drive. Select a drive to filter the results or **All** to return to the overview.
3. Click a file to select it in its parent folder, or click a folder to open it. Use **Back to search results** to the left of the folder path to see the other matches.

**Stop search** keeps the results already found. If one drive's search fails, click **Retry** for that drive. If recently added files are missing from PikPak, click **Refresh index** after the search finishes.

### Google Drive and OneDrive Personal

Paste a public file or folder link from either service into **New download** to download without signing in. VD supports personal OneDrive accounts only. OneDrive for Business and SharePoint links are unsupported.

To browse your own files, select **Authorize in browser** and complete sign-in and authorization in your browser. The Google Drive dialog explains read-only access and links to the [Privacy Policy](https://www.versadown.com/privacy/). If your build lacks the provider's OAuth client, the button is disabled. Public links still work.

Both connections are read-only. You can browse and download files, but uploads, renaming, and deletion are unavailable. Google Drive also lists **Shared with me** and **Shared drives** at the root. To export Google Docs, Sheets, or Slides, paste a public share link into **New download** for a `.docx`, `.xlsx`, or `.pptx` file, respectively.

## Find the right settings

![General settings](screenshots/v019/en/settings.png)

| Category | Common settings |
| --- | --- |
| General | Language, appearance mode, color scheme, floating launcher, download notifications, and link associations. |
| Downloads & transfers | Default save location, last-used location, download and connection limits, BitTorrent seed ratio, and cleanup of transferred copies. |
| Network | Download and upload bandwidth limits, system proxy, manual proxy, and direct connection. |
| Advanced & diagnostics | Agent access, private tasks, video cookies, AI analysis, aria2 RPC, and diagnostic logs. |

Settings are saved by group. If a group has a save button, click it after making changes and check the feedback. Language and palette changes apply immediately.

In **General → Color scheme**, choose **Year of the Sheep · First Snow** for falling snow and a glacier icon on the floating launcher. Click the sheep in the sidebar for a greeting. If your system uses reduced motion, the snow stops and greetings still appear.

Under **Downloads & transfers → Save location**, choose a fixed default or enable **Use the last download location** to reuse the location of the last successfully created task.

![Network settings for bandwidth limits and connection mode](screenshots/v019/en/network-settings.png)

Bandwidth fields under **Network** show their units. Enter `0` for no limit. Choose the system proxy, a manual proxy, or a direct connection. For a manual proxy, enter the server and port. Cloud providers may impose their own concurrency and transfer limits.

## Private tasks and Agent access

Under **Settings → Advanced & diagnostics → Private tasks**, enable private tasks and set a password. In **New download**, choose **Private download** from the dropdown next to **Start download**. Use the privacy control in the task list to show or hide private tasks.

![Private task settings](screenshots/v019/en/privacy-settings.png)

Private tasks are hidden in the task list. Files on disk stay unencrypted, and the CLI and MCP cannot access private tasks.

To let scripts or AI clients use VD, open **Agent access** in the same settings category, enable and save access, then copy the MCP configuration. See [Set up MCP](cli.en.md#set-up-mcp) for the full procedure.

## Updates and feedback

Select **Check for updates** in **About** to view the version and release summary, then choose **Download from official website** to install the package for your platform. VD also checks for updates in the background after launch.

When reporting a problem to [GitHub Issues](https://github.com/liuwenhuan/versadown/issues), include the VD version, operating system, steps, and error message. If you need logs, turn them on in **Settings → Advanced & diagnostics → Diagnostic logs**. Remove private links, account information, and credentials before sharing the logs.
