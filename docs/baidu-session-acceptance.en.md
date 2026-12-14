# Baidu Netdisk sign-in and operation acceptance

[中文](./baidu-session-acceptance.md) | [English](./baidu-session-acceptance.en.md)

[Development and builds](development.en.md)

**Latest Windows result on 2026-11-20: passed.** On the fixed build, the user signed in using the first button, completed SMS verification, and uploaded successfully in VD. A separate process downloaded the 72-byte file and verified it byte for byte. The user restarted VD with the same profile and uploaded again without signing in. The new process logged successful precreation and commit. A separate process also uploaded, downloaded and verified, and trashed synthetic files of 1,048,592 and 8,388,624 bytes. The larger file spanned three 4 MiB chunks. The earlier failures and investigation are recorded below.

## How long sign-in lasts

Baidu Account Help says users can reuse their account on the next visit by enabling automatic sign-in and retaining the same browser's data. Netdisk Help says some deletions require the user's verification. The official references reviewed on November 20, 2026 did not specify a fixed number of days before a personal web or desktop Netdisk session expires or guarantee that only explicit sign-out ends a session. Password changes, clearing local data, and provider security decisions can affect access. A successful run only proves the session worked during that observation. [Automatic sign-in](https://help.baidu.com/question?class=9&id=2126&prod_id=28) · [Unusual sign-in verification](https://help.baidu.com/question2?class=9&id=2106&prod_id=28) · [Baidu Netdisk Help](https://wangpan.baidu.com/disk/help)

The open platform offers a separate integration. After the user approves application permissions, the provider returns an access token, refresh token, scopes, and expiry. The integration tracks access-token lifetime using `expires_in` and saves replacement tokens after refresh. The general Baidu OAuth documentation lists a ten-year refresh-token lifetime. The Netdisk platform also imposes conditions on upload destinations and business sharing. Before migrating, verify the intended directories and sharing capabilities with the application credentials actually approved for VD. [Baidu OAuth guide](https://openauth.baidu.com/doc/doc.html) · [Official Netdisk SDK](https://github.com/baidu-netdisk/baidu-drive-sdk-go) · [Upload paths](https://help.baidu.com/question?class=0&id=1002129&prod_id=257) · [Sharing requirements](https://help.baidu.com/question?class=0&id=1002133&prod_id=257)

VD uses the Baidu session the user authorizes locally. The desktop app retains the user's Netdisk authorization and data from the official sign-in window. This integration has no open-platform refresh token and does not assign its own Baidu sign-out date. Portable Quick builds can use separate data directories. Record the profile directory when comparing versions.

## Provider requirements for native uploads

The Baidu open platform provides an official upload API. The SDK demonstrates precreating a file in the application directory, uploading chunks as required, committing the file, and downloading it for verification. The standard chunk-upload API lists application-directory restrictions. Baidu's own MCP tools also allow a destination path. Access depends on the integration identity and grants. The SDK argument alone does not establish write access to a user's root folder. [Official SDK](https://github.com/baidu-netdisk/baidu-drive-sdk-go) · [Official live-account integration tests](https://github.com/baidu-netdisk/baidu-drive-sdk-go/blob/main/baidudriver/scene/integration_test.go) · [Upload directory FAQ](https://help.baidu.com/question?class=0&id=1002125&prod_id=257) · [Official Baidu MCP](https://github.com/baidu-netdisk/mcp#使用准备)

Two other projects offer a comparison. OpenList uses open-platform OAuth to maintain account authorization and passes the selected directory to its upload driver. The maintained BaiduPCS-Go fork supports uploading to a specified Netdisk folder using a personal session and the PCS upload flow. These references describe those projects. VD's own session and target directory still require their own acceptance test. [OpenList Baidu driver](https://doc.oplist.org/guide/drivers/baidu) · [BaiduPCS-Go upload documentation](https://github.com/qjfoidnh/BaiduPCS-Go/blob/1b9131817aaf8ca7dee24bc00e33ebc4c7a5cc73/README.md#L616-L636)

VD had no registered Baidu open-platform application for this test. The test used its existing local account authorization and native uploader. The user chose the file and destination in VD. When verification required the user, VD opened its established account authorization window.

## Operations and sessions

| Operation | What VD checks | Handling failures |
| --- | --- | --- |
| Sign-in, startup, or recovery | Account identity matches local authorization. | Reuse the session for the same account. Retain explicit sign-out. Open the official page when user verification is required. |
| Root folder, nested folders, pagination, capacity, trash, and the user's shares | The account and the applicable read API. | For a possible session rejection, verify the account in the same HTTP session and retry the read at most once. Report network failures, individual rejections, and official verification requests separately. |
| Upload | Local readability, destination availability, write token, precreation, required chunks, and final commit. | Recovery is possible before writing. Inspect the destination first if the service may have committed the operation so the same write is not replayed. |
| Create folder, rename, move, copy, trash, restore, and permanent deletion | Current account, source item, destination, and permission from Baidu for that write. | Perform one write. Baidu determines when sensitive operations require user verification. Check the destination again after verification. |
| Download personal-drive files | File identity, folder, download URL, and actual returned data. | Targeted tests verify content. Handle an expired URL, missing file, and insufficient permissions separately. |
| Create, list, and revoke shares of files in the drive | Account permissions, pass-code policy, and share ID. | Check the share list after creation or revocation. A pass code for someone else's share is a separate input. |
| Concurrency, sign-out, and account switching | Account binding and session version. | Late responses must not override new navigation, sign-out, or a new account. Concurrent recovery requests for the same account reuse verified results. |

## Verification method

Testing used VD's production adapter. Deterministic tests inject session expiry mid-pagination, network interruption, two rejections, user cancellation, out-of-order responses, and uncertain write outcomes. Live-account testing covers Baidu policies and response formats beyond fixtures. The same implementation served both layers, avoiding reimplementation of session storage and call ordering in a separate client.

On November 20, 2026, the Windows adapter test selected an authorized account in the regular desktop profile. A fresh HTTP client uploaded a synthetic file to a new subfolder, then another client downloaded and checked the bytes. Capacity, listing, rename, copy, move, creating a one-day share with a code, listing and revoking it, trash and restore all succeeded. Permanent deletion requested verification and the directory was left in the trash. The share was revoked. This run did not measure expiry across days or saving a share across accounts.

On the same day, a user could not upload an installer from Windows Quick `e9df4f1` to the root and confirmed the Baidu website could upload it to that location. The desktop backend retest with that Quick's saved session could read the account and root and obtain an upload token. Precreation returned HTTP 200, errno -6 for a distinct 1,048,592-byte synthetic file. The run never reached chunks or commit. Native upload on that Quick failed acceptance. The regular-profile result was recorded separately.

Both profiles were confirmed to use the same Baidu account. With the same desktop upload backend and root and new files of equal length, the Quick session labelled `Password` returned `-6` at precreation. The regular `Web` profile successfully precreated and committed the file, and the folder listed the file ID. A later check found it in the trash. The first trash listing had not updated, so that run did not separately report a byte assertion. A revised acceptance test repeated the upload under the same Web profile, matched all 1,048,592 bytes, and trashed the file. Login labels indicate what VD recorded about the source of each session. They do not establish why the provider rejected the request.

To retest desktop upload, explicitly select the Quick instance's `cloud-sessions` directory and set `VERSADOWN_LIVE_BAIDU_FIXTURE=1`. On Windows use the canonical path used by that instance. `VERSADOWN_BAIDU_DIAGNOSTIC=1` shows the upload phase, HTTP status, and Baidu error code.

```sh
cargo test --manifest-path src-tauri/Cargo.toml --lib desktop_baidu_upload -- --ignored --nocapture
```

The test uploads a uniquely named synthetic file through the desktop batch entry point after file selection. On success it checks file identity in the destination, verifies the download bytes, and moves the test file to the trash. Manual acceptance also requires selecting a file in the actual desktop window and checking the destination. Record a native upload pass only after the upload completes and its file is verified.

For the repeatable live case in `src-tauri/tests/live_baidu_session.rs`, set `VERSADOWN_LIVE_BAIDU_FIXTURE=1` and point `VERSADOWN_LIVE_BAIDU_UPLOAD_PROBE_DIR` to the existing `cloud-sessions` directory the user chose. Run in a terminal with the Windows toolchain configured.

```sh
cargo test --manifest-path src-tauri/Cargo.toml --test live_baidu_session -- --ignored --nocapture
```

The test creates a dedicated directory, small test files, a short-lived share with a code, and trash entries. Each run produces new test data. If permanent deletion requires user verification, record that boundary and stop. Keep live cases ignored in regular regression runs. To measure longer session lifetimes, hold the device and profile fixed and record the most recent success, first rejection date, and whether ordinary use required user action. That observation is the measured lower bound for that account.

## 2026-11-20 Windows native upload investigation

**Early result: native upload in the user's portable Quick window failed.** In Quick `eeae824`, the user selected the file and continued after reauthorizing the same account. Twice, the logs recorded a successful token response (HTTP 200), followed by `Precreate HTTP 200 / errno -6`, with no chunks or commit. A separate root listing found no entry for the 4,352-byte synthetic file. The earlier success on the regular desktop profile used the production backend after file selection and a real drive. It confirms that profile can upload. The user also confirmed the Baidu website could upload the same ChromeSetup.exe to the same root.

### Upstream commits and releases

The upstream repository was `liuwenhuan/versadown`. The review compared 36 first-parent commits from `v0.2.7` through `7e89ef8`, inclusive, and inspected the changes brought in by merges. It traced `BaiduClient::upload_file` to its initial implementation. The scope of source comparison and live tests follows.

| Release or commit | Impact on native upload |
| --- | --- |
| `25e603d`, `e352e3a`, and `fad4b5e`, all in v0.1.0 | Introduced desktop file upload, local file snapshots with streamed chunks, and the integrated picker with Windows link filtering. |
| v0.2.7 `2ac6fdb` through v0.3.0 `06a8a04` | The native uploader method was unchanged. Windows credential storage, shared HTTP transport, and share URL retrieval were checked separately. The picker began hiding dotfiles by default. Both versions were tested with the live account below. |
| v0.3.0 `06a8a04`, v0.3.1 `fd8a0b2`, v0.3.2 `c5cc7bb` | The full `src-tauri/src/cloud` tree was `ed3507ea24ca37ada6db367e82998b8addada2e0` in all three tags, and `CloudManager.tsx` matched. v0.3.1 and v0.3.2 were checked by source comparison in this run. |
| `7e89ef8` (PR #41), after v0.3.2 | First native Baidu upload method change since v0.2.7. It separated failures at token retrieval, precreation, and commit and added bounded session recovery after token failure. Precreation used the same request and form. The commit changed how a rejection was handled. |
| Development commits `24dd7f2`, `8d253a8`, `227ac49`, integrated in `eeae824` | Added a cold-start read-only token retry, made the desktop uploader reuse the account and directory HTTP client, and added one continuation after same-account authorization. `227ac49` inferred that login was needed from a Password label and precreation `-6`, resulting in unnecessary authorization in the real window. None is in the upstream v0.3.2 tag. |

To reproduce the source comparison, use a checkout with upstream history. The first command lists the 36 commits chronologically. The second traces the upload method, and the last two compare the tree and the desktop entry point.

```sh
git log --first-parent --reverse --oneline 2ac6fdb^..7e89ef8
git log --first-parent --format='%h %s' -L '/pub fn upload_file</,/^    }/:src-tauri/src/cloud/baidu.rs' 7e89ef8
git rev-parse 06a8a04:src-tauri/src/cloud fd8a0b2:src-tauri/src/cloud c5cc7bb:src-tauri/src/cloud
git diff 06a8a04 c5cc7bb -- src-tauri/src/cloud src/components/CloudManager.tsx
```

[Upstream v0.2.7](https://github.com/liuwenhuan/versadown/tree/v0.2.7) · [Upstream v0.3.0 to v0.3.2](https://github.com/liuwenhuan/versadown/compare/v0.3.0...v0.3.2) · [Upstream PR #41](https://github.com/liuwenhuan/versadown/pull/41)

### Same account and destination across profiles

The Windows device, Baidu account, and root destination were fixed, with a new unique file for each table cell. Historical runs used the desktop batch upload, Baidu driver, and HTTP transport from the corresponding commits. VD's storage interface loaded the authorized sessions into isolated test storage. As v0.2.7 used an older Windows credential store, the test used the current VD read-only storage adapter solely to load the session. Both sessions were marked Web for this comparison, and the account API confirmed the IDs matched. Historical tests started after file selection without running the historical GUI, opening a WebView through an AppHandle, or using a saved password. Successful cells checked the file ID, 1,048,592 downloaded bytes, and the directory after trashing the file. Failed cells exited with failure.

| Source and entry point tested | Authorized profile from the user's Quick | Regular APPDATA profile for the same account |
| --- | --- | --- |
| v0.2.7 desktop backend | Account and root reads succeeded. Token: `HTTP 200 / -6`, `web_auth_required`. | Upload, byte-for-byte download, and trash succeeded. |
| v0.3.0 desktop backend | Account and root reads succeeded. Token: `HTTP 200 / -6`, `web_auth_required`. | Upload, byte-for-byte download, and trash succeeded. |
| Upstream `7e89ef8` (#41) desktop backend | Account and root reads succeeded. Token: `HTTP 200 / -6`, `baidu_upload_session_required`. The test backend lacked a WebView for silent recovery. | Upload, byte-for-byte download, and trash succeeded. |
| Fixed desktop backend in the development branch | Token retrieval succeeded. Precreation: `HTTP 200 / -6`. The test failed with `baidu_upload_precreate_rejected`. | Upload, byte-for-byte download, and trash succeeded. |
| Actual Quick window in `eeae824` | Before and after reauthorization, precreation returned `HTTP 200 / -6`. The test file was absent from the root. | Manual file selection in this profile was outside this run. |

The same older program gave different results with different saved sessions. The evidence identifies the commit that changed error handling. It does not establish a first upstream commit responsible for the provider's write rejection. The user's earlier success on an old release is consistent with the later comparison. A working token request, readable directory, or running test process alone does not confirm an upload.

Using the same Quick's Web session, the production driver in `eeae824` created a uniquely named folder at the root and listed it successfully. Uploading a new 61-byte text file to that empty folder obtained a token, but precreation still returned `HTTP 200 / -6`. That profile could create folders, and upload failure reproduced both in the root and in a subfolder. Trashing that empty folder from Quick returned `provider_error`, and a read confirmed the folder remained. The request yielded no verifiable provider error code. The two profiles then independently confirmed the same account, directory ID, time of creation, and empty folder. Trashing it once from the regular profile succeeded. Both root listings showed it gone, and it was found in the trash.

Baidu's public `-6` troubleshooting guide addresses OAuth `access_token` for registered apps. VD uses an authorized personal session. The review found no public Baidu promise for the session's `/api/precreate` scope or lifetime. The rejection alone does not identify expiry, required verification, or a blocked file. [Baidu open-platform authentication guide](https://help.baidu.com/question?class=0&id=1002103&prod_id=257)

### Signing in again on installed version 0.3.2

The user reinstalled upstream 0.3.2 on Windows, signed out of Baidu, signed in using the first button, and completed SMS verification. The user reported a successful upload and a successful retry after one failure. The executable was `%LOCALAPPDATA%/VersaDown/versadown.exe`, version 0.3.2, SHA-256 `ae7d3d7332d1265abce3a607fcc2b2fe45a4d6f270e27c6ee8c13d8ea5d606fc`. The inspected install and data directories had no upload logs, and upstream did not persist operation receipts, so the phase of the intermittent failure could not be determined.

Retesting the two authorizations with the same source version, the new installed session uploaded, downloaded and verified 1,048,592 bytes, and moved the file to the trash. The original Quick session still returned -6 at precreation. Read-only diagnostics only reported whether particular fields were present. The installed session was labelled Web and contained STOKEN and PANPSC. Quick was labelled Password and lacked them. This helped investigate sign-in timing, without establishing that either missing field caused the failure.

Both password windows could save the session and close once the account and root were readable, before the official drive page had fully loaded. The fix added the same completion check to both sign-in entry points, saved-session recovery, and operation verification. Uploads were also moved back to a separate HTTP client. A local fixture verified that concurrent account reads could not change the session attached to an upload token. Restoring the separate client by itself still left the old Quick authorization failing at precreation. The fixed live Quick was `updates/auth-completion-20261120053823/app/versadown.exe`. Process 16588 logged `waiting_pan` followed by `ready_pan`, and the Password session contained STOKEN and PANPSC. Native GUI token retrieval, precreation, and commit all succeeded. A separate download verified all 72 bytes of the test file. After exiting, process 16232 reused the profile without another sign-in, the native GUI uploaded again, and the logs matched the second commit. The earlier installed build had no upload logs to identify the phase of the other window's reported failure.

### Local fixes and retest entry points

On a precreation response of `HTTP 200 / -6`, VD reads account status once using the same session. If the account is readable or the query cannot establish expiry, it retains the original precreation rejection. If the account API confirms expiry, session recovery runs. When all uploads fail, the desktop retains the original operation result. When some succeed, it passively refreshes the folder and checks those items. Navigating the folder manually can still trigger regular authorization.

On Windows, `desktop_baidu_saved_web_authorization_cold_restore` used the desktop authorization-save path to write the selected session into isolated in-memory storage, discarded the original HTTP client, and connected again. The older Quick profile, the regular profile, and the new authorization below all restored the same account, read the root, and obtained an upload token. The actual upload entry point was also retested. The regular profile read back 1,048,592 bytes successfully and trashed the file.

#### First web authorization through restart in an isolated profile

The new profile was `fresh-baidu-20261120-1245`. The user chose Web authorization in VD and signed in to Baidu. Restart used the same `Start.cmd`.

| Check | Observed result |
| --- | --- |
| Upload in VD after first sign-in | Process 24572 tried a 35-byte text file at the root. Token retrieval succeeded; precreation returned HTTP 200, errno -6. |
| Restart and restore the same authorization | Process 20948 browsed the root and several nested folders without asking for the password. |
| Other writes after restart | The user created a folder, created a share, and viewed it successfully. |
| Upload after restart | Token retrieval succeeded. Precreation again returned HTTP 200, errno -6. Neither attempt sent chunks. |
| Verify upload result | A separate process used the new authorization to check the root by the unique filename and found no file. |

A local picker issue was reproduced separately. If the user selected folder A and then entered it and selected file B, the old picker submitted all of A. The fixed picker retains B and independent selections in other folders. A regression test separately covers short local reads during chunking. Neither change altered Baidu's precreation response.

Saving authorization checks the account and first page of the root folder. If a fresh HTTP client cannot verify them, the previous session is retained. Shared session handling records temporary provider unavailability separately from explicit user verification. A successful account read does not clear a pending verification requirement. Network interruptions, credential-storage errors, and partial rejections retain their actual reason so the user can retry the affected operation.

A portable acceptance run can use the active `VERSADOWN_RUN_ROOT` and explicit live-test switch `VERSADOWN_LIVE_BAIDU_FIXTURE=1`. If `VERSADOWN_LIVE_BAIDU_UPLOAD_PROBE_DIR` is also set, it must match `data/cloud-sessions` under that root. A mismatch stops before opening the account. Regular-profile acceptance requires explicitly selecting the session directory. Output identifies `portable` or `selected-profile` and specifies that the native backend ran after file selection. For GUI acceptance, record the executable, data directory, destination, user-visible result, and provider readback separately.

## 2026-11-20 Agent MCP upload and readback acceptance

A Windows Quick was already running with Agent access enabled. A real stdio MCP client completed the handshake and discovered 22 tools, then used the host to reach the signed-in Baidu account. The Quick production source matched Agent branch `a0c4549`. The build still recorded the earlier `d4e4d6a dirty` identity and was not relabelled with the new commit.

- `vd_resource_prepare` obtained the actual destination folder handle. `vd_cloud_prepare` prepared a 68-byte text file and an 8,388,625-byte random file.
- Missing local read permission returned `USER_ACTION_REQUIRED`. After the user approved in VD, the same `vd_interaction_status` returned the original upload preview and continued.
- After `vd_cloud_confirm`, `vd_cloud_status` reported two successes and no per-item failures. The larger file covered multiple upload chunks.
- Repeating confirmation with the exact preparation ID, request ID, and arguments returned the original operation ID. A new listing showed one copy of each file with the correct size.
- `vd_resource_confirm` downloaded the files into an isolated directory. The user approved download write access in VD, continuing the original request. Both downloads completed.
- Byte-for-byte comparison and SHA-256 checks matched both local source files. The workflow did not ask for Baidu sign-in again.

This run used an active host. It did not repeat cold startup or host restart. The desktop restart and successful upload without signing in again are documented above. WorkBuddy and other third-party client interactions, and macOS/Linux end-to-end execution, remained pending. The test files were kept for user inspection. The test did not automatically delete them or create shares at the end.

### Known password sign-in issue during this investigation

The Baidu password flow did not fully distinguish a verified existing WebView session from verification of the newly entered password. If a sign-in page reused a session or the user corrected the sign-in details on the page, VD could still save the password from its own input field. The path already existed upstream at the time. That work did not fix it or test repeated incorrect passwords on a live account. These results do not establish it as the cause of the earlier upload rejection.
