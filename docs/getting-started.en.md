# Getting started with VersaDown

[中文](./getting-started.md) | [English](./getting-started.en.md)

[Project overview](../README.en.md) · [CLI and MCP](cli.en.md) · [Download](https://github.com/liuwenhuan/versadown/releases/latest)

This guide covers the VersaDown 0.5 interface. **New download** and **Search tasks** have separate entry points. Cloud drives and settings are grouped by purpose. See GitHub Releases for available installers.

The screenshots show the app with sample tasks, accounts, and paths. They illustrate the workflow. Platform acceptance tests and real transfer results are recorded separately.

## Get to know the main window

![Downloads workspace](screenshots/v019/en/downloads.png)

| Entry point | What it does |
| --- | --- |
| Downloads | View and manage tasks with the **All**, **Downloading**, **Completed**, and **Issues** filters. |
| My cloud drives | Manage account authorization and browse files in connected drives. |
| Settings | Adjust appearance, save locations, transfers, networking, and advanced features such as Agent access. |
| About | Check the version and updates or reopen the getting-started guide. |
| Search button in the upper-right corner | Find tasks by name or source. Shortcut: `Ctrl+K` / `⌘K`. |
| New button in the upper-right corner | Paste links and select what to download. Shortcut: `Ctrl+N` / `⌘N`. |

Use `Ctrl` on Windows and Linux or `⌘` on macOS. Close any other open dialog before using these shortcuts.

## Create a download

![New download dialog](screenshots/v019/en/new-download.png)

1. Click **New** and paste links in the left pane. Put multiple links on separate lines or paste a block of text containing links and access codes.
2. Wait for **Parsed results** to update on the right and select what you want. Expand folders or torrents to select files, or choose video resolutions. Use **Select all downloadable items** to select everything that is ready.
3. Check the **Save to** location at the bottom. Edit the path or use **Choose folder** to change it.
4. Click **Start download**. Submitted items appear in the task list. Unfinished items stay in the dialog so you can return to them.

Closing the dialog keeps unfinished items. Reopen it to continue or click **Clear** on the left to start over.

If an item needs an access code or authorization, complete the prompt on that item. You can submit other selected items while it is pending. For a duplicate source, follow the prompt to resume the existing task, open its file location, or download it again.

**Post-processing and password options** records passwords and post-processing notes. The notes do not run arbitrary extraction, renaming, or merging operations. Video audio and picture streams are merged as part of the video download workflow.

## Track progress and handle failures

The task list shows file names, status, size, and speed. Open a task's details to see its source. Select one or more tasks to pause, start, or remove them in bulk. Available actions for individual tasks depend on their status.

- **Find an existing task.** Search by name or source using the search button in the upper-right corner, then select a result.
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

Click **My cloud drives** in the sidebar, choose a provider, and follow its authorization prompts. Connected drives appear in the sidebar for direct access. When sign-in is required or authorization expires, use the VD authorization window. Keep passwords and verification codes within that window.

![Cloud-drive file workspace](screenshots/v019/en/cloud-files.png)

Open a drive, browse folders, select files, and download them. Upload, new folder, rename, share, and trash actions depend on the provider. Review the on-screen feedback and the file list after each operation. Follow any item-specific error messages.

To download someone else's share, paste the share link and access code into **New download**. VD shows the steps for any required authorization or saving to your drive. Keep the full `#key` in a public MEGA link. For a Gofile share, choose files in the dedicated browser window to hand the download to VD.

## Find the right settings

![General settings](screenshots/v019/en/settings.png)

| Category | Common settings |
| --- | --- |
| General | Language, system appearance or manual palette, floating launcher, download notifications, and link associations. |
| Downloads & transfers | Default save location, last-used location, download and connection limits, BitTorrent seed ratio, and cleanup of transferred copies. |
| Network | Download and upload bandwidth limits, system proxy, manual proxy, and direct connection. |
| Advanced & diagnostics | Agent access, private tasks, video cookies, AI analysis, aria2 RPC, and diagnostic logs. |

Settings are saved by group. If a group has a save button, click it after making changes and check the feedback. Language and palette changes apply immediately.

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
