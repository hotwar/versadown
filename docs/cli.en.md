# VD CLI and MCP

[中文](./cli.md) | [English](./cli.en.md)

[Project overview](../README.en.md) · [Getting started](getting-started.en.md) · [Set up MCP](#set-up-mcp) · [Commands](#commands) · [MCP tools](#mcp)

Scripts and Agents can use the CLI. AI clients supporting local **stdio MCP** can use the MCP adapter. Both use the same VD background host, download queue, and authorization settings.

CLI and MCP have shipped with the Windows, macOS, and Linux desktop releases since **0.4.0**. Keep the complete program directory from a single release. This guide shows the **0.5 interface**. Installers are available from [GitHub Releases](https://github.com/liuwenhuan/versadown/releases/latest).

## Set up MCP

1. Open **Settings → Advanced & diagnostics → Agent access** in VD.
2. Enable **Allow local Agent access** and select **Save access and permissions**. VD asks for access to folders or cloud accounts as needed. You can leave the permissions lists empty at setup.
3. In **MCP connection**, choose **Copy MCP JSON** and add it to a client that supports local stdio MCP. You can also choose **Copy AI setup prompt** for assistance. Configuration entry points and formats vary by client.
4. Complete your client's trust and reload steps. Call `vd_health` and check the host connection and `engine_available`. Tool discovery alone verifies neither the download engine nor file transfer.

![Agent access in VersaDown 0.5, showing the access toggle, save button, and MCP configuration buttons](screenshots/v019/en/agent-settings.png)

The screenshot uses the 0.5 interface with sample account, path, and settings data. Use the actual `vd_health` result to verify your connection.

The configuration contains the path to the installed companion program. Keep the program directory intact when moving or upgrading the app. Copy a fresh configuration if its path changes. The CLI's `mcp-config` command can generate the same connection information. Add its `data.config` value to the client.

Example requests after setup:

> Use VD to download this link and let me choose where to save it. Tell me the file path when the download finishes.

> Upload my local report.pdf to the root of my Baidu Netdisk with VD. Let me know if you need authorization, then list the folder again to verify the file.

## First CLI session

Open a terminal in the program directory. These examples use Windows PowerShell. On macOS or Linux, replace `.\vd-cli.exe` with the path to the bundled `vd-cli`. Replace sample URLs and IDs with your own values.

```powershell
# Read-only diagnostics and connection configuration
.\vd-cli.exe doctor --lang en
.\vd-cli.exe mcp-config --lang en

# Check the host and start it on demand
.\vd-cli.exe health

# Submit a download and let VD ask for the save directory
.\vd-cli.exe add "https://example.com/file.zip" --request-id first-download-001

# If prompted, complete the action in VD and check the same interaction
.\vd-cli.exe interaction status INTERACTION_ID

# Use the returned task ID to look up status and final files
.\vd-cli.exe status TASK_ID
.\vd-cli.exe result TASK_ID
```

Commands return JSON. Reuse the original request ID and arguments when retrying the same submission. A successful `doctor` call produces a report without starting the host. Inspect `ready` and `health` in the report. A successful `add` means the host accepted the task. Use `status` and `result` to confirm completion.

## How the host runs

`vd-cli.exe` (`vd-cli` on macOS and Linux) connects to VD through an authenticated local API. If the default instance is unavailable, the CLI and MCP launch the sibling `versadown --agent-host` on demand and wait for the local API. The host owns the database, accounts, and engine. Clients do not open the task database directly.

The background host starts without a main window, launcher, or tray. It shows the appropriate VD window when user input is required. Opening VD normally creates the desktop UI in the same process. The host uses Tauri and the existing runtime. This mode requires a supported desktop environment. Headless servers and remote MCP deployments are unsupported.

Requests that require local permissions, cloud sign-in, or cloud account consent return `USER_ACTION_REQUIRED` with `error.interaction_id`. The Agent explains the request. The user chooses the download folder, approves access to specified files, or signs in through the **VD window**. Agents cannot approve on the user's behalf. Third-party clients may separately prompt for their own permission to call tools.

The CLI and MCP share host permissions and have no access to private tasks, even if the desktop has unlocked them. The current operating-system user is the trust boundary. Different Agents under that same user are not strongly isolated from each other.

## Task permissions and continuation

Local permission is scoped to the current task by default. Downloads get write access to the chosen folder, and uploads get read access to the specified files. Background execution, result lookup, and recovery reuse that durable grant. Other tasks do not inherit it. Existing ongoing directory grants can be viewed and revoked in Settings.

Cloud consent applies to the actual account. VD asks whether the local Agent may use it. If sign-in is needed, VD opens the provider's login page and continues the original operation once sign-in succeeds and the account matches. Consent covers folders within that account and can be revoked in Settings. Switching accounts requires selecting resources again. Passwords, verification codes, and cookies stay out of Agent requests. Uploads and share creation still use preparation, confirmation, and result lookup. Share creation applies to existing cloud items.

```powershell
.\vd-cli.exe add "https://example.com/file.zip" --request-id download-001
# VD opens its native directory picker when the directory is omitted.
.\vd-cli.exe interaction status INTERACTION_ID
.\vd-cli.exe interaction cancel INTERACTION_ID
# Resume only at the user’s explicit request. Polling does not reopen the window.
.\vd-cli.exe interaction resume INTERACTION_ID
```

Interaction states are `awaiting_user`, `awaiting_login`, `resuming`, `succeeded`, `failed`, `cancelled`, `expired`, and `interrupted`. Poll at `poll_interval_ms`. When the state is `succeeded`, `data.result` holds the original operation result. Use its task or cloud operation ID to check whether the transfer finished. Polling does not reopen declined, cancelled, expired, or interrupted interactions. Resume with the original request ID and check uncertain cloud results before retrying. The user can explicitly resume failed reads or preview preparation. Pending authorization records are persisted. After a restart they show as interrupted until explicitly resumed.

## Commands

```powershell
.\vd-cli.exe help --lang en
.\vd-cli.exe version
.\vd-cli.exe doctor --lang en
.\vd-cli.exe mcp-config --lang en
.\vd-cli.exe health --json
.\vd-cli.exe health --no-start --json
.\vd-cli.exe add "https://example.com/file.zip" --directory "C:\Downloads\example folder" --request-id download-001 --json
.\vd-cli.exe list --status downloading --query file --json
.\vd-cli.exe list --parent-id DIRECTORY_TASK_ID --limit 50 --json
.\vd-cli.exe list --parent-id DIRECTORY_TASK_ID --limit 50 --cursor NEXT_CURSOR --json
.\vd-cli.exe status TASK_ID --json
.\vd-cli.exe pause TASK_ID --json
.\vd-cli.exe resume TASK_ID --json
.\vd-cli.exe cancel TASK_ID --json
.\vd-cli.exe wait TASK_ID --timeout 300 --json
.\vd-cli.exe result TASK_ID --json
.\vd-cli.exe batch-add --file requests.json
.\vd-cli.exe prepare --file resource.json
.\vd-cli.exe confirm --file selection.json
```

Every command emits one JSON result. `--json` is optional. stdout contains results and stderr contains diagnostics. `--lang en|zh-CN` selects help and error text. Error codes and field names stay the same across languages. `--no-start` connects only to an existing host. `help` and `version` never start one.

`add` accepts a single HTTP, HTTPS, or FTP file and requires a request ID. Use an absolute path if supplying the save directory. Otherwise the user chooses one in VD. Batch items and resource confirmations can also omit `directory`. A request ID has 1–128 ASCII letters, digits, or characters from `-_.:`. Retry with the same ID and arguments. Reusing an ID with different arguments returns `REQUEST_CONFLICT`. Submitting an existing source under a different ID returns `DUPLICATE`. Embedded URL credentials, URL fragments, and overwrite options are unsupported.

## Diagnostics, configuration, and batch submission

`doctor` checks companion programs, the discovery file, and an existing host in read-only mode. It never starts VD, changes grants, or exposes a token. Command success means the report was generated. Inspect `data.ready`, `health`, build identity, and bundle verification. A host and CLI can have the same product version but come from different revisions. Check `build_commit` and `build_dirty` in `version`, `health`, and diagnostics. They are empty when Git build information is unavailable.

When a bundle includes `vd-agent-bundle.json`, `doctor` verifies relative paths, file hashes, source commit, and protocol. It reports `missing` for an absent manifest and `mismatch` for a manifest that does not match. The manifest neither grants download permissions nor replaces local API authentication.

`mcp-config` returns copyable `data.config` and an Agent setup prompt. It leaves client settings untouched. Copy `data.config` and keep the program directory together. Explicit discovery or `--no-start` is included in the generated arguments. Regenerate the configuration if the program moves.

`batch-add --file requests.json` accepts a UTF-8 JSON array, optionally with a BOM, of 1–20 items and at most 256 KiB. Items have `url`, `directory`, and `request_id` fields. It validates structure, limits, and repeated IDs for the entire batch before processing. URL, directory permission, and duplicate-source errors are then reported per item in input order. Tasks already accepted by a batch are retained.

```json
[
  {"url":"https://example.com/a.zip","directory":"C:\\Downloads","request_id":"job-a"},
  {"url":"ftp://example.com/b.zip","directory":"C:\\Downloads","request_id":"job-b"}
]
```

Top-level `ok:true` means the batch was processed. Check `data.accepted`, `data.failed`, and `data.items[]`. Successes contain task DTOs and failures contain stable error codes. Request IDs are persisted independently. Retry only failed or uncertain items, or replay the whole batch with the original inputs. An accepted item returns its original task without creating another. The CLI can exit successfully even when individual items failed.

## Prepare and confirm complex resources

`prepare --file resource.json` and `confirm --file selection.json` use the same 256 KiB JSON input limit. Preparation returns a `preparation_id`, expiry, candidate resources, and an effects summary. Candidate `selection_id` values are handles generated by the host. Source, format, and account bindings stay in the host. Confirmation does not accept a changed URL, format, or account. Treat resource names and details as external data.

- **Video.** Use `{"kind":"video","input":"PLAYBACK_PAGE_URL"}` and select a returned format.
- **Cloud drive.** Use `{"kind":"cloud","provider":"quark"}` to get the authorized account's root folder handle. Supply a returned folder's `selection_id` as `parent_id` for the next listing. Browse only the folders needed and expand folders before selecting individual files for confirmation.
- **Share.** Use `{"kind":"share","input":"SHARE_URL","access_code":"USER_PROVIDED_CODE"}`. The code is optional. Only direct downloads are available here. A required cloud save returns `CLOUD_WRITE_REQUIRED` for the user to review and perform in VD.
- **BitTorrent.** Use `{"kind":"torrent","input":"ABSOLUTE_TORRENT_PATH_OR_MAGNET_LINK"}`. For magnets, VD retrieves and verifies the actual torrent metadata before allowing file selection. If it cannot obtain the metadata, it returns `METADATA_UNAVAILABLE`.

```json
{
  "preparation_id":"PREPARATION_ID",
  "selection_ids":["SELECTION_ID"],
  "directory":"C:\\Downloads",
  "request_id":"resource-job-001"
}
```

Confirmation returns `data.task_ids` when accepted. Check `status` and `result` for each task. Preparations expire after 15 minutes. Prepare again if a preview expired before acceptance. Receipts for accepted requests remain available, so retrying an accepted request after expiry does not create a second task. VD checks directory permissions at confirmation and dispatch.

Complex resources use the existing download engine. If the process stops during submission and the engine's acceptance cannot be determined, VD preserves the task and returns `CLI_RECOVERY_REQUIRED` for desktop review. This is distinct from HTTP recovery with a fixed engine ID. Preparing resource metadata may contact a service or read an authorized torrent file. It does not transfer file contents or grant cloud write access.

`list`, `status`, `pause`, `resume`, `cancel`, and `wait` work with existing regular, video, cloud-drive, and directory tasks. Controls use the desktop application's shared dispatch. Private tasks stay inaccessible even if unlocked in the GUI. Both invisible and missing tasks return `NOT_FOUND`.

`list` shows top-level tasks by default. Use `--parent-id` to list direct children. The default page size is 50 and `--limit` accepts 1–100. Pass `data.next_cursor` unmodified and keep the same filters on the next call. Tasks have `child_count`. They do not recursively include descendants. An empty cursor marks the last page.

`result` returns the host-confirmed final files in `data.files[]`, with `path`, `size_bytes`, `exists`, and an optional `sha256`. Results cover non-private tasks inside authorized directories. The command neither reads file contents nor starts a download. `TASK_NOT_READY` means to check the task later. A moved or deleted result has `exists:false`. Use the returned path to identify the file.

`wait` polls until download and any pending cleanup are complete. Failed, cancelled, or removed tasks return a nonzero exit code. `--timeout` accepts integer seconds from 1 to 86400. The defaults are 300 seconds for `wait` and 30 for other commands. A timeout or Ctrl-C stops waiting in the client and leaves the task running. If `add` times out or is interrupted, retry with its original request ID to find out whether it was accepted.

## Output and exit codes

```json
{"ok":true,"data":{"id":"TASK_ID","status":"downloading"}}
```

```json
{"ok":false,"error":{"code":"HOST_UNAVAILABLE","message":"Unable to connect to the local VD Agent service. Confirm VD is running, enable 'Allow local Agent access' in Settings > Advanced, and check the discovery file configuration.","retryable":false,"next_action":"inspect_desktop"}}
```

The success example omits other task fields. The task representation excludes download URLs, account credentials, and engine tokens. `list` returns `data.tasks` and `next_cursor`. For `status` and `add`, the task is in `data`. A `wait` error for a failed or cancelled task also includes the task representation. Timestamps are Unix epoch seconds, lengths are bytes, and speeds are bytes per second. `ok:true` describes the call itself. A successful status lookup can return a failed task, and successful submission only confirms acceptance.

Errors include `retryable` and may include `next_action` and `retry_after_ms`. Use the stable code to handle errors. Complete any required startup, enablement, sign-in, or authorization action before retrying.

| Exit code | Error code |
| --- | --- |
| 0 | Success |
| 1 | `INTERNAL_ERROR`, `PROTOCOL_ERROR`, `ENGINE_UNAVAILABLE`, `ACTION_FAILED`, `TASK_NOT_READY`, `BUSY`, `CLI_RECOVERY_REQUIRED`, `METADATA_UNAVAILABLE`, `CLOUD_UPLOAD_AUTHORIZATION_REQUIRED`, `CLOUD_UPLOAD_PREPARATION_REJECTED`, `CLOUD_UPLOAD_SESSION_REQUIRED`, `CLOUD_UPLOAD_VERIFICATION_REQUIRED`, `CLOUD_RESULT_UNCERTAIN`, `USER_ACTION_REQUIRED` |
| 2 | `INVALID_ARGUMENT`, `UNSUPPORTED`, `RESOURCE_LIMIT`, `CLOUD_DESKTOP_LOGIN_REQUIRED`, `CLOUD_BROWSER_REQUIRED` |
| 3 | `HOST_UNAVAILABLE` |
| 4 | `UNAUTHORIZED`, `FORBIDDEN`, `HOST_DISABLED`, `AUTH_REQUIRED`, `CLOUD_WRITE_REQUIRED`, `ACCESS_CODE_REQUIRED`, `CLOUD_PERMISSION_REQUIRED`, `CLOUD_OPERATION_VERIFICATION_REQUIRED`, `CLOUD_AUTHORIZATION_PENDING`, `ACCOUNT_MISMATCH` |
| 5 | `NOT_FOUND`, `PREPARATION_EXPIRED`, `INTERACTION_EXPIRED`, `SOURCE_CHANGED` |
| 6 | `REQUEST_CONFLICT`, `DUPLICATE`, `FILE_CONFLICT` |
| 7 | `TIMEOUT` |
| 8 | `TASK_FAILED`, `TASK_CANCELLED` |
| 130 | `INTERRUPTED` |

## Discovery and isolated instances

The default Windows discovery file is `%APPDATA%\com.versadown.desktop\cli\connection.json`. Select an instance with `--discovery PATH` or `VD_CLI_DISCOVERY`. The command-line option takes precedence. An explicit file connects only to an existing instance and prevents fallback or automatic startup of another host. The file contains the local API token. Keep it out of shared output and version control.

`HOST_UNAVAILABLE` (exit code 3, `next_action: inspect_desktop`) means the client could not discover or connect to the Agent service. The processes may be running while Agent access is disabled and the discovery file is absent. Confirm VD is running, enable **Allow local Agent access** under **Settings → Advanced & diagnostics → Agent access**, and check that any discovery override points to that instance. `HOST_DISABLED` is an explicit disabled-access response (exit code 4, `enable_desktop_agent`). The client does not infer permissions by reading desktop settings. Run `health` again after the checks.

In default mode, the client checks `health` before starting an unreachable host. Startup waits up to 20 seconds, bounded by the client's overall `--timeout`. A startup timeout leaves any accepted download in place. A missing host executable or startup failure returns `HOST_UNAVAILABLE`, an explicit access rejection returns `HOST_DISABLED`, and a timeout returns `TIMEOUT`. The client neither reads desktop settings nor grants permissions on the user's behalf.

`health.ok` means the local API is available. Check `data.engine_available` separately. The engine can still be initializing after automatic startup, and successful task submission only confirms acceptance.

Clients coordinate through a profile startup lock. The host acquires an exclusive lock for the same profile before opening its task database and engine. Normal CLI exit, MCP disconnect, or client termination does not request host shutdown. Explicitly quitting VD stops the host. A later call with automatic startup allowed can start it again. If an external tool terminates the entire process tree, downloads may stop.

Local API protocol version 1 uses JSON POST to `http://127.0.0.1:PORT/v1/call` with Bearer authentication. The client disables proxies and redirects. The application listens only on loopback and rejects browser-origin calls. Remote hosts are unsupported.

The discovery file is read for each call. An authentication failure is retried once only if the file changed. A submission timeout or disconnect is not replayed automatically because the host may already have accepted it. Retry using the original `request_id`. The CLI and MCP share this local API client.

## MCP

`vd-mcp-server.exe` is the standalone stdio MCP adapter managed by a compatible Agent client. It connects to or starts the shared VD host on demand. The handshake and tool discovery do not start the host. The first tool call connects as needed. Closing the MCP session leaves downloads running. stdout contains only MCP JSON-RPC. Diagnostics and `--help` or `--version` output go to stderr.

For clients using `mcpServers`, replace the example with your actual executable path. Consult the client for its configuration file location.

```json
{
  "mcpServers": {
    "versadown": {
      "command": "C:\\Program Files\\VersaDown\\vd-mcp-server.exe",
      "args": ["--lang", "en"]
    }
  }
}
```

For a test instance, append `--discovery PATH`. Keep tokens out of Agent configuration. The adapter uses the official [Rust MCP SDK](https://github.com/modelcontextprotocol/rust-sdk) with pinned dependencies `rmcp 3.9.0` and `schemars 1.2.3`. The SDK handles transport and protocol negotiation. MCP protocol versions and VD local API v1 are independent.

| Tool | Purpose |
| --- | --- |
| `vd_health` | Check the host, capabilities, and limits. |
| `vd_download_add` | Submit one HTTP, HTTPS, or FTP file. Reuse the request ID on retries. |
| `vd_download_batch_add` | Submit 1–20 independent HTTP, HTTPS, or FTP files with per-item results and idempotency. |
| `vd_resource_prepare` | Prepare and select video, cloud-drive, share, or BitTorrent resources. |
| `vd_resource_confirm` | Confirm a prepared selection and return durable task IDs. |
| `vd_task_list` | Page through tasks with `parent_id`, `cursor`, and `limit`. |
| `vd_task_status` | Check a task's current status. |
| `vd_task_pause` | Pause at the user's request. |
| `vd_task_resume` | Resume at the user's request, subject to host permission checks. |
| `vd_task_cancel` | Cancel at the user's request. The host manages temporary data. |
| `vd_task_result` | Get authorized paths and existence information for completed files. |
| `vd_cloud_accounts` | See redacted account details, authorization state, capabilities, and Agent permissions. |
| `vd_cloud_auth_begin` | Start a VD cloud sign-in or verification without supplying a password or token. |
| `vd_cloud_auth_status` | Check whether authorization succeeded and the account matches. |
| `vd_cloud_auth_cancel` | Cancel pending authorization and leave existing sessions signed in. |
| `vd_cloud_prepare` | Preview uploads or sharing existing cloud items before making changes. |
| `vd_cloud_confirm` | Confirm a prepared cloud operation with a stable `request_id`. |
| `vd_cloud_status` | Check cloud operation progress, per-item errors, and actual results. |
| `vd_cloud_cancel` | Cancel as permitted by `supported_actions`. Existing cloud files are retained. |
| `vd_interaction_status` | Check task authorization, sign-in, and the original operation result. |
| `vd_interaction_cancel` | Cancel a request waiting for user approval or sign-in. |
| `vd_interaction_resume` | At the user's explicit request, resume a cancelled, expired, or interrupted request or a failed preview. |

All 22 tools return the same result envelope in `structuredContent` and JSON in text content. `isError = !ok`, so querying a failed task or a partially failed batch can return `isError:false`. An unknown tool is a protocol error. Known tools return readable result errors for bad arguments or failed operations. Tool `outputSchema` comes from the shared DTOs. Annotations cannot replace VD authorization. MCP has no wait tool. Poll status every 1–5 seconds and then obtain the result. Ending the session does not cancel tasks. Downloading existing shares never automatically saves to the drive or deletes cloud files.

Keep the complete release folder and copy MCP JSON for your current installation from **Settings → Advanced & diagnostics → Agent access**. See [Development and builds](development.en.md#cli-and-mcp-development-and-verification) for source builds and Quick. Windows CLI and MCP checks and Baidu upload readback were recorded for 0.4.0. macOS and Linux end-to-end desktop acceptance still needs separate results.

FTP uses anonymous login and supports neither embedded URL credentials nor the global HTTP proxy. BitTorrent supports v1 metadata, up to 100 files, and safe UTF-8 paths. Magnets require a configured metadata service that returns verifiable torrent data. Confirmation creates a task subdirectory inside the authorized directory to avoid overwriting files belonging to other tasks. Video requires working yt-dlp, FFmpeg, and a supported JavaScript runtime. Keep the complete `binaries/` directory and bundled tools.

## Cloud account authorization, uploads, and share creation

The user signs in and approves Agent use of the account in VD. Consent is per account and does not require separate grants by cloud folder or operation. Upload sources can be left unset. VD asks for one-time read access to the files during preparation. Download write access does not grant upload read access. Agent tools cannot approve these permissions.

```powershell
.\vd-cli.exe cloud accounts --provider quark --json
.\vd-cli.exe cloud auth-begin --file login.json --json
.\vd-cli.exe cloud auth-status AUTHORIZATION_ID --json
.\vd-cli.exe cloud auth-cancel AUTHORIZATION_ID --json
.\vd-cli.exe cloud prepare --file cloud-operation.json --json
.\vd-cli.exe cloud confirm --file cloud-confirm.json --json
.\vd-cli.exe cloud status OPERATION_ID --json
.\vd-cli.exe cloud cancel OPERATION_ID --json
```

`cloud accounts` does not open sign-in. It returns `authorization_state`, a redacted `account_ref`, provider `capabilities`, and Agent `permitted_operations`. A supported operation still needs permission. Put `{"provider":"quark"}` in `login.json`. To reconnect the same account, include the returned `account_ref`. Password, verification code, Cookie, and token fields are not accepted. `auth-begin` explicitly opens or focuses VD's authorization window. The user signs in there. Check the returned `authorization_id`, `poll_interval_ms`, and `expires_at` to poll the result.

Authorization states are `pending`, `succeeded`, `account_mismatch`, `cancelled`, `closed`, `expired`, and `failed`. Query success (`ok:true`) only means the status lookup worked. Continue when authorization succeeded and the account matches. Cancellation, closing, or expiry does not automatically reopen the window. If the account changes, reselect files and prepare again. Cancelling authorization does not sign out an existing account. Prepare again when a preview expires. Use the original ID to check already accepted transfers.

Before uploading, browse the destination with `prepare` or `vd_resource_prepare`, then use the server-returned folder `selection_id` in `cloud-operation.json`.

```json
{"input":{"operation":"upload","destination_id":"FOLDER_SELECTION_ID","paths":["C:\\Users\\example\\Documents\\report.pdf"]}}
```

Local files must be in authorized upload locations. Version 0.4.0 accepts 1–20 regular files per operation. Uploading a directory returns `UNSUPPORTED` and does not expand it. The returned `items`, `effects`, account, and provider describe the pending operation. Review them before submitting `cloud-confirm.json` with a stable request ID.

```json
{"preparation_id":"CLOUD_PREPARATION_ID","request_id":"upload-report-001"}
```

After confirmation, query `data.id` using `cloud status`. Check `status`, per-item `failures`, and `error`. Acceptance alone does not mean success. Successfully uploaded `files[].selection_id` values can be used to create shares. Follow `supported_actions` for controls. Pause or resume may be unavailable. Cancelling keeps files already uploaded and shares already created.

**Creating a cloud share** takes selected existing files or folders the signed-in account can share. Upload local files first, or select existing cloud items from the browse result.

```json
{"input":{"operation":"create_share","selection_ids":["CLOUD_FILE_SELECTION_ID"],"name":"Course material","expires_in_days":7,"pass_code":"aB12","generate_pass_code":false}}
```

Set `expires_in_days` explicitly. `0` requests permanent access, subject to provider support. Use either a specific `pass_code` or `generate_pass_code:true`. Providers determine whether automatic code generation is available. Read the actual link, code, and expiry from the `share` value returned by `cloud status`. `share.expires_at` preserves the provider's time string or `null`. Authorization and preparation deadlines use Unix seconds.

Quark, UC, and Aliyun do not generate pass codes automatically. PikPak can generate a code or create a share without one, and does not accept a custom code. Xunlei requires server-generated codes. Baidu requires a generated or explicit code. UC supports permanent access or 1, 7, 30, 60, or 180 days. The provider makes the final decision after local validation.

**Parsing and downloading an existing share** uses resource `prepare` and `confirm` with `kind:share`. Account, pass-code, and cloud-save requirements depend on the provider and link. If a cloud save is required, the result remains `CLOUD_WRITE_REQUIRED` for desktop review. Share creation permission does not authorize saving someone else's share.

Retry upload or share confirmation with the same `preparation_id`, `request_id`, and arguments. For `CLOUD_RESULT_UNCERTAIN`, inspect whether the provider accepted the original operation before trying again. `CLOUD_PERMISSION_REQUIRED` asks the user to approve account use in VD. `ACCOUNT_MISMATCH` requires checking the account. `FILE_CONFLICT` never silently overwrites a file. `SOURCE_CHANGED` requires checking the source and preparing again. Use `cloud prepare --file` or `vd_cloud_prepare` to prepare, then `cloud confirm --file` or `vd_cloud_confirm` to confirm. The MCP tools take the same arguments as the JSON files and reject any extra `action` field.

For `CLOUD_OPERATION_VERIFICATION_REQUIRED`, have the user complete the operation verification on the provider's official page. For `CLOUD_AUTHORIZATION_PENDING`, wait for the current authorization. Stop polling cancelled, expired, or interrupted interactions. Resume the original interaction when explicitly requested by the user.

For Baidu upload errors `CLOUD_UPLOAD_SESSION_REQUIRED` or `CLOUD_UPLOAD_VERIFICATION_REQUIRED`, ask the user to verify upload availability or complete verification on the provider's website. For `CLOUD_RESULT_UNCERTAIN`, first check the original operation and destination.

MEGA uses a dedicated VD login form, including two-factor authentication when required. Sign in there before retrying an Agent resource request. MEGA's `cloud auth-begin` returns `CLOUD_DESKTOP_LOGIN_REQUIRED`, `next_action: sign_in_in_vd`, and exit code 2 without starting authorization. Approved Agent operations reuse the existing account session. Public share parsing and downloads require no login. Create a MEGA share for one item with `expires_in_days: 0`, no pass code, and `generate_pass_code: false`.

Gofile uses a VD browser window to capture files the user selects on the official share page. CLI and MCP share preparation returns `CLOUD_BROWSER_REQUIRED`, `next_action: open_desktop_share`, and exit code 2. It does not open a drive sign-in or retry automatically. In VD's **New download** dialog, choose a save directory and regular or private download, then select a file on the official share page. Gofile has no drive account API and is excluded from Agent account lists.

### MEGA public share quotas and integrity checks

Agent downloads of public MEGA shares use the anonymous/IP quota. Signed-in membership quota is not used automatically. Tasks stay in `processing` after transfer until MEGA integrity verification succeeds. Failed or unavailable verification never returns a successful file result.
