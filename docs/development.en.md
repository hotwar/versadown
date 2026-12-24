# Development and builds

[中文](./development.md) | [English](./development.en.md)

[Project overview](../README.en.md)

Run the commands below from the repository root. Follow the [development and verification guidelines](../AGENTS.en.md), choose checks appropriate to the scope, and use quick builds for everyday verification.

## Technology stack

- Tauri 2, React, and TypeScript for the desktop interface using the system WebView.
- Rust backend and local SQLite task storage.
- CLI and stdio MCP use the desktop host, tasks, and download engine through an authenticated local API. Users confirm permissions and sign in to cloud drives in VD.
- aria2-next handles HTTP/HTTPS, BitTorrent, ED2K, and HLS/DASH. The in-process Rust FTP engine supports resuming downloads.
- yt-dlp extracts video from playback pages, FFmpeg merges audio and video, and QuickJS supplies the JavaScript runtime.

See [Third-party protocol references](../THIRD_PARTY_NOTICES.md) and [Web video tools and corresponding source](../src-tauri/video-tool-notices/SOURCE.md) for licenses and source locations.

## Preparing aria2-next

Tauri development and the platform build scripts use Node.js 24+ and curl to prepare [aria2-next 3.0.9](https://github.com/AnInsomniacy/aria2-next/releases/tag/v3.0.9). Linux and Windows fetch the x86_64 binary. macOS fetches both Apple Silicon and Intel binaries. Installers include the engine so users can start the app offline.

Run `pnpm run prepare:aria2` before calling Cargo directly. Use `pnpm run prepare:aria2 --all` for cross-platform engine tests. Prepare the Git-ignored cache in `src-tauri/binaries/` ahead of time for offline builds. Each run verifies the size and SHA-256 pinned in the [script](../scripts/prepare-aria2.mjs). A mismatch stops the build.

To use a mirror, set `VERSADOWN_ARIA2_MIRROR` in the environment or as a GitHub Actions repository variable to an HTTPS directory such as `https://mirror.example/aria2-next/v3.0.9/`. Keep the original release filenames. A failed transfer falls back to GitHub. An integrity error stops the build immediately. Set `HTTPS_PROXY` if needed.

## Video development tools

When running from source, use `yt-dlp[default,curl-cffi]` in the `.tools/video` Python virtual environment with local FFmpeg and Node.js 22 or later. macOS packaging downloads and verifies the official `yt-dlp_macos.zip`, extracts it ahead of time into `src-tauri/binaries/video-macos/yt-dlp-macos/`, and bundles the launcher with its `_internal` runtime. The installed app runs `yt-dlp` from that directory, avoiding the single-file executable's extraction step on each launch. macOS development builds also prefer that directory. Run `node scripts/prepare-video-extractor-macos.mjs` to prepare it separately. Windows and Linux use the official yt-dlp and QuickJS binaries. Builds cache the trimmed FFmpeg build and the macOS 12-compatible QuickJS build. The macOS build host also needs CMake.

## macOS (Apple Silicon and Intel)

Requires macOS 12+, Xcode Command Line Tools, Node 24+, pnpm 10, and stable Rust. The app uses system WKWebView. It bundles aria2-next 3.0.9 for both architectures and checks the official SHA-256 before building.

Xunlei Drive tasks can use a locally installed Xunlei download engine. On macOS, install the official Xunlei app in `/Applications` or `~/Applications`. On all platforms, see **Settings → Advanced & diagnostics → Xunlei engine** for detection status and the switch. Windows, Linux, and macOS check the required interfaces and initialize the engine in an isolated process. This needs no drive account, task, or version allowlist. The switch becomes available when a usable engine is detected. New tasks without acceleration credentials or with an active proxy use aria2 and follow the configured proxy route. Resuming existing Xunlei partial downloads requires a compatible Xunlei engine in direct-connection mode.

The info icon after a task's filename shows the actual download engine, task state, and whether acceleration-channel traffic has been received. Acceleration depends on the Xunlei account signed in to VD, the resource, and channel availability.

Xunlei web login captures identity and verification information from current requests to the official site and obtains the signing steps from the official scripts loaded by the page. Before saving authorization, VD obtains an operation ticket using the refreshed signature and successfully reads the root folder. This check also runs when the site reuses a cached ticket. The site version binds the current authorization context. Listing, upload, and share operations obtain their own verification tickets. Changes to the version number or signing parameters alone need no new version check. Changes that break protocol or engine compatibility still require detection or integration updates.

```bash
pnpm install --frozen-lockfile
pnpm run build:macos:quick       # Incremental debug binary
pnpm run build:macos:installer   # Debug .app / .dmg for local verification
pnpm run build:macos:release     # Release compilation and packaging
```

Installers and checksums are in `artifacts/macos-arm64/` or `artifacts/macos-x86_64/`. Drag `VersaDown.app` from the DMG into Applications. The default location for downloads is the user's Downloads folder.

Downloads continue when the main window closes. Click the Dock icon to reopen it. Quit from the menu bar or press ⌘Q to save the engine session. If the system Keychain is unavailable, VD displays a message and regular downloads still work. Credential operations report an error and private tasks stay locked. Builds without Developer ID credentials are signed ad hoc locally and have no Apple notarization.

Package-level black-box checks cover launch, verification of a real download, unavailable credentials, and child-process cleanup.

```bash
python3 scripts/smoke-macos.py src-tauri/target/release/bundle/macos/VersaDown.app
cargo test --manifest-path src-tauri/Cargo.toml --features native-smoke --test macos_native_smoke
```

## Linux x86_64 debug binary

Install Node 24+, stable Rust, and the GTK and WebKitGTK development dependencies. The commands below embed the static frontend into the local debug binary. A plain `cargo build` without `custom-protocol` expects the Vite development server at `localhost:1420`.

```bash
pnpm install --frozen-lockfile
pnpm run build:linux:quick
./src-tauri/target/debug/versadown
```

The build includes the Linux x86_64 aria2-next 3.0.9 sidecar and produces a debug binary. Use the release command below for packages and installers.

## Linux x86_64 release packages

Run this on Linux x86_64 with the dependencies above.

```bash
pnpm install --frozen-lockfile
pnpm run build:linux:release
```

Tauri creates `.deb`, `.rpm`, and `.AppImage` packages containing the Linux aria2-next sidecar. Packages and `SHA256SUMS` go into `artifacts/linux/`. This runs a full release build. See [Continuous integration and releases](#continuous-integration-and-releases) for cross-platform releases.

## Windows

Requires Windows 10 or 11, WebView2 Runtime, Node 24+, stable Rust MSVC, and Visual Studio C++ Build Tools. For a local NSIS build, FFmpeg uses GCC, binutils, and MSYS make from MSYS2 UCRT64. Set `VD_MSYS2_ROOT` to specify the MSYS2 directory. CI cross-compiles FFmpeg with MinGW-w64 and runs and verifies the packaged tools on Windows.

```powershell
# Fetch and verify aria2-next, then check the version and HLS/DASH support
powershell -ExecutionPolicy Bypass -File scripts/download-sidecars.ps1

# Install dependencies, run tests, and build the web frontend
npm install
npm run test:run
npm run build

# Desktop development mode
npm run tauri:dev

# Quick build for local verification in a separate target directory
pnpm run build:windows:quick

# Release: production frontend, Release build, Thin LTO, and stripped symbols
pnpm run build:windows:release

# Release installers (MSI / NSIS)
pnpm run build:windows:installer

# Verify release artifacts were produced
powershell -ExecutionPolicy Bypass -File scripts/smoke-download.ps1
```

Quick builds for local verification go into `artifacts/quick/`. The release executable goes into `artifacts/versadown.exe` and installers into `.tools/release-target/release/bundle/`. The `build:windows` alias still runs `build:windows:release` for existing automation.

The default download directory is the current user's `Downloads` folder. The task database is `VersaDown/tasks.sqlite` in Windows application data. Avoid manually copying data that may be associated with authorization sessions.

## CLI and MCP development and verification

Agent features shipped in 0.4.0. For an installed copy, see [CLI and MCP](cli.en.md). For development and verification, Windows Quick collects `versadown.exe`, `vd-cli.exe`, and `vd-mcp-server.exe` in `artifacts/quick/`. Test with the complete directory from one build. The 0.4.0 release includes the companion programs for Windows, macOS, and Linux. End-to-end desktop acceptance on macOS and Linux still needs separate results.

Running Vite or `tauri dev` alone may not produce the CLI and MCP programs. If advanced settings report that `vd-mcp-server` is missing, build Windows Quick, enable Agent access in that build, and copy its configuration. Use the complete Quick build to test on-demand startup after exiting the hot-reload session. The MCP configuration should work independently of a Vite server.

```powershell
pnpm run build:windows:quick
.\artifacts\quick\vd-cli.exe version
.\artifacts\quick\vd-cli.exe doctor --lang en
.\artifacts\quick\vd-cli.exe mcp-config --lang en
```

In the corresponding VD build, open **Settings → Advanced & diagnostics → Agent access**, enable **Allow local Agent access**, and select **Save access and permissions**. Add the MCP JSON to your client. Complete its trust and reload steps, then call `vd_health`. Diagnostics leave authorizations unchanged. File and cloud-account approvals are completed by the user in VD.

Record the program versions, data directory, tool calls, authorization continuation, and final task results separately. After a successful upload, list the destination again, download the file, and verify its contents. Record cold startup, desktop restart, third-party client interaction, and each platform separately. See the [Baidu Netdisk acceptance report](baidu-session-acceptance.en.md) for the Windows upload tests and [CLI and MCP](cli.en.md) for the protocol and workflow.

When app navigation or a workflow changes, update both copies of the README, [Getting started](getting-started.en.md), [CLI and MCP](cli.en.md), and their screenshots. The 0.5 screenshots in `docs/screenshots/v050/` and V019 screenshots in `docs/screenshots/v019/` are grouped by capture set. English V019 screenshots live in `docs/screenshots/v019/en/`. Keep the README focused on common workflows and put detailed instructions in the relevant guide. Capture the actual interface using demonstration accounts and paths. Identify the scope of any third-party client screenshots. Tool-list and configuration screenshots only document setup.

## Continuous integration and releases

The `Desktop checks` workflow checks Windows, Linux, and Apple Silicon and Intel Macs on pull requests. Run `Desktop release` manually to download build artifacts. After a `v*` tag matching the app version is pushed, the workflow publishes one GitHub Release once all platform builds succeed.
