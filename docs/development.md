# 开发与构建

[中文](./development.md) | [English](./development.en.md)

[返回项目介绍](../README.md)

以下命令均在仓库根目录执行。开发与验证约定见 [AGENTS.md](../AGENTS.md)；按改动范围选择检查，日常验证优先使用 quick 构建。

## 技术组成

- Tauri 2 + React + TypeScript 桌面界面，使用系统 WebView。
- Rust 后端与本地 SQLite 任务存储。
- CLI 和 stdio MCP 通过鉴权的本机接口复用桌面宿主、任务与下载引擎，权限确认和网盘登录在 VD 完成。
- aria2-next 负责 HTTP/HTTPS、BT、ED2K、HLS/DASH 下载；FTP 使用进程内 Rust 引擎，支持断点续传。
- yt-dlp 解析视频播放页，FFmpeg 合并音视频，QuickJS 提供所需的脚本运行环境。

组件许可证和对应源码见 [第三方说明](../THIRD_PARTY_NOTICES.zh-CN.md)及[视频工具说明](../src-tauri/video-tool-notices/SOURCE.zh-CN.md)。

## 准备 aria2-next

Tauri 开发和各平台构建脚本会用 Node.js 24+ 和 curl 准备 [aria2-next 3.0.9](https://github.com/AnInsomniacy/aria2-next/releases/tag/v3.0.9)。Linux 和 Windows 下载 x86_64 版，macOS 同时准备 Apple Silicon 和 Intel 版。安装包内含引擎，用户启动时无需下载。

直接运行 Cargo 前，先执行 `pnpm run prepare:aria2`。跨平台引擎测试使用 `pnpm run prepare:aria2 --all`。文件缓存在 Git 忽略的 `src-tauri/binaries/` 下，离线构建可提前准备。每次都按 [脚本](../scripts/prepare-aria2.mjs) 中的固定大小和 SHA-256 校验，校验失败会停止构建。

可将环境变量或 GitHub Actions 仓库变量 `VERSADOWN_ARIA2_MIRROR` 设为 HTTPS 目录，例如 `https://mirror.example/aria2-next/v3.0.9/`。镜像需保留上游发布文件名。镜像下载失败时重试 GitHub，校验失败时直接停止。使用代理可设置 `HTTPS_PROXY`。

## 视频开发工具

从源码运行开发版时可使用 `.tools/video` Python 虚拟环境中的 `yt-dlp[default,curl-cffi]`，以及本机的 FFmpeg 和 Node.js 22+。macOS 打包时下载并校验官方 `yt-dlp_macos.zip`，预先解压到 `src-tauri/binaries/video-macos/yt-dlp-macos/`，将启动器与 `_internal` 运行环境一起放入应用。安装后直接调用该目录中的 `yt-dlp`，避免单文件版每次启动时自解压；macOS 开发版也优先使用此目录，可用 `node scripts/prepare-video-extractor-macos.mjs` 单独准备。Windows 和 Linux 继续使用官方 yt-dlp 与 QuickJS 二进制。精简版 FFmpeg 和兼容 macOS 12 的 QuickJS 会缓存编译结果，macOS 构建机另需 CMake。

## macOS（Apple Silicon / Intel）

需要 macOS 12+、Xcode Command Line Tools、Node 24+、pnpm 10 与 Rust stable。
两种架构的 aria2-next 3.0.9 引擎随包提供，构建前检查官方 SHA-256；应用使用系统 WKWebView。

迅雷网盘任务可使用本机安装的迅雷下载引擎。macOS 上将官方迅雷安装在 `/Applications` 或 `~/Applications`。各平台均可在「设置 → 高级与诊断 → 迅雷引擎」查看检测结果并设置是否启用。Windows、Linux 和 macOS 都在隔离进程中检查所需接口并初始化引擎，无需网盘账号、下载任务或版本白名单。检测到可用引擎后才能修改开关。文件没有加速凭据或配置了有效代理时，新任务由 aria2 下载，并遵循所配置的代理路由。已有迅雷断点需要在直连模式下由兼容的迅雷引擎续传。

任务文件名后的信息图标显示实际下载引擎、任务状态和是否收到加速通道流量。加速取决于 VD 中登录的迅雷账号权益、资源和通道状态。

迅雷网页登录从当前官网实际请求中捕获身份与验证信息，并从已加载的官网脚本解析签名步骤。登录完成前，必须用新签名向迅雷服务端取得操作票据，并成功读取根目录，才会保存授权；官网复用缓存票据时也执行此验证。网页版本号用于绑定当前授权上下文，不作为支持名单；目录、上传和分享分别获取对应操作的验证票据。仅版本号或签名参数变化无需新增版本判断；如果官网实际协议或引擎接口不再兼容，则仍需重新探测或适配。

```bash
pnpm install --frozen-lockfile
pnpm run build:macos:quick       # 增量调试二进制
pnpm run build:macos:installer   # 调试 .app / .dmg，供本地验证
pnpm run build:macos:release     # 正式 Release 编译与打包
```

安装产物和校验文件在 `artifacts/macos-arm64/` 或 `artifacts/macos-x86_64/`。
将 DMG 中的 `VersaDown.app` 拖入 Applications；默认下载目录为用户的 Downloads。
关闭主窗口后下载继续，点击 Dock 图标可重开；菜单栏菜单或 ⌘Q 退出时保存引擎会话。
系统钥匙串不可用时会显示提示，普通下载仍可用，凭据操作报错且隐私任务保持锁定。
没有 Developer ID 凭据时只做本地 ad-hoc 签名，产物不代表已通过 Apple 公证。

包级黑盒检查（启动、真实下载校验、凭据不可用和子进程回收）：

```bash
python3 scripts/smoke-macos.py src-tauri/target/release/bundle/macos/VersaDown.app
cargo test --manifest-path src-tauri/Cargo.toml --features native-smoke --test macos_native_smoke
```

## Linux x86_64 调试二进制

安装 Node 24+、Rust stable、GTK/WebKitGTK 开发依赖后，执行以下命令生成嵌入静态前端资源的本机调试二进制。不要直接执行不含 `custom-protocol` 功能的 `cargo build` 产物，它会尝试连接 Vite 开发服务器的 `localhost:1420`。

```bash
pnpm install --frozen-lockfile
pnpm run build:linux:quick
./src-tauri/target/debug/versadown
```

产物包含 Linux x86_64 的 aria2-next 3.0.9 sidecar。该命令生成调试二进制，不生成 Release 包或安装包。

## Linux x86_64 发布包

在具备上述依赖的 Linux x86_64 系统执行：

```bash
pnpm install --frozen-lockfile
pnpm run build:linux:release
```

脚本使用 Tauri 生成 `.deb`、`.rpm` 和 `.AppImage`，只打包 Linux 版 aria2-next，并把安装包及 `SHA256SUMS` 放在 `artifacts/linux/`。该命令是完整 Release 编译，不是日常调试入口。跨平台发布流程见下文。

## Windows

Windows 10/11、WebView2 runtime、Node 24+、Rust stable MSVC、Visual Studio C++ Build Tools。本地生成 NSIS 安装包时，FFmpeg 使用 MSYS2 UCRT64 的 GCC、binutils 和 MSYS make；可用 `VD_MSYS2_ROOT` 指定 MSYS2 目录。CI 使用 MinGW-w64 交叉编译 FFmpeg，并在 Windows 上运行和验证打包后的工具。

```powershell
# 下载并校验 aria2-next，检查版本和 HLS/DASH 支持
powershell -ExecutionPolicy Bypass -File scripts/download-sidecars.ps1

# 安装依赖，运行测试与 Web 构建
npm install
npm run test:run
npm run build

# 桌面开发模式
npm run tauri:dev

# 快速构建：适合日常本机验证；独立目标目录，不覆盖正式发布文件
pnpm run build:windows:quick

# 正式发布：生产前端构建 + Release + Thin LTO + 符号剥离
pnpm run build:windows:release

# 正式安装包（MSI / NSIS）
pnpm run build:windows:installer

# 验证正式发布包已产出
powershell -ExecutionPolicy Bypass -File scripts/smoke-download.ps1
```

快速构建输出到 `artifacts/quick/`，用于本机验证；正式主程序输出到
`artifacts/versadown.exe`，安装包位于
`.tools/release-target/release/bundle/`。`build:windows` 继续等同于
`build:windows:release`，以保持旧自动化命令兼容。

默认下载目录为当前 Windows 用户的 `Downloads`。任务数据库位于 Windows 应用数据目录中的 `VersaDown/tasks.sqlite`；不要手动复制其中可能关联授权会话的信息。

## CLI/MCP 开发与验收

Agent 能力已随 0.4.0 正式版发布，普通用户可直接使用安装包中的 CLI/MCP，接入步骤见 [CLI 与 MCP 文档](cli.md)。以下说明面向源码开发与验收：Windows Quick 会在 `artifacts/quick/` 中同时收集 `versadown.exe`、`vd-cli.exe` 和 `vd-mcp-server.exe`，使用同次构建的完整目录测试，不从不同版本的缓存中拼装程序。0.4.0 已提供 Windows、macOS 和 Linux 配套发行包；macOS/Linux 的端到端实机验收仍待补充，不能以 Windows Quick 结果替代。

仅启动 Vite 或 `tauri dev`，不保证已经生成 CLI/MCP 辅助程序。若高级设置显示缺少 `vd-mcp-server`，先通过 Windows Quick 构建生成配套程序，再从这份 Quick 启用 Agent 并复制配置。退出热运行进程后的按需启动也应使用完整 Quick 验收；MCP 配置不应依赖仍在运行的 Vite 服务。

```powershell
pnpm run build:windows:quick
.\artifacts\quick\vd-cli.exe version
.\artifacts\quick\vd-cli.exe doctor --lang zh-CN
.\artifacts\quick\vd-cli.exe mcp-config --lang zh-CN
```

首次在对应 VD 的「设置 → 高级与诊断 → Agent 接入」启用「允许本机 Agent 调用」，点击「保存调用与授权」，再将生成的 MCP JSON 配置交给客户端。完成其信任与重新加载后实际调用 `vd_health`。诊断命令不修改授权，客户端也不能代替用户批准文件读写或网盘账号使用。

验收应分别记录配套程序版本、使用的数据目录、实际工具调用、授权接续和最终任务结果。上传成功后重新列目录并下载回读校验；冷启动、桌面重启、第三方客户端交互和不同平台结果分别记录。Windows 百度上传的开发期实测记录见 [网盘登录与操作验收](baidu-session-acceptance.md)，协议和使用步骤见 [CLI 与 MCP 文档](cli.md)。

界面入口或使用流程变更时，同步更新中英文 README、[快速上手](getting-started.md)、[CLI 与 MCP](cli.md) 和相关截图。已有 0.5 和 V019 截图按拍摄批次放在 `docs/screenshots/v050/` 和 `docs/screenshots/v019/`，V019 英文界面截图放在 `docs/screenshots/v019/en/`。README 展示常用流程，详细操作放在对应指南。公开截图使用真实界面和演示账号与路径。第三方客户端截图注明展示范围，工具列表或配置截图只用于说明接入步骤。

## 持续集成与发布

`Desktop checks` 工作流在 PR 中检查 Windows、Linux、Apple Silicon 与 Intel Mac。`Desktop release` 可手动运行并下载构建产物；推送与应用版本一致的 `v*` 标签后，各平台构建全部成功才会统一发布 GitHub Release。

## Google Drive 登录凭据（可选）

公开的 Google Drive 分享链接无需任何配置即可下载。若要在“网盘”中登录 Google 账号浏览自己的云端硬盘，发布构建需要内置一个 Google OAuth“桌面应用”客户端，仓库不保存真实值：

1. 在 Google Cloud 控制台启用 Google Drive API，配置 OAuth 同意屏幕，并创建类型为“桌面应用”的 OAuth 客户端 ID。
2. 编译时通过环境变量注入：`VERSADOWN_GOOGLE_CLIENT_ID`（必需）与 `VERSADOWN_GOOGLE_CLIENT_SECRET`（桌面客户端的 secret 不属于机密，但仍不入库）。在 GitHub Actions 中把它们保存为同名 Secrets，`linux-release.yml` 的 Linux、Windows、macOS 三个发布构建步骤都会传入；本地构建在运行构建脚本的 shell 中先设置这两个变量。
3. 未注入时登录入口自动禁用并提示，公开链接下载不受影响。
4. 应用只申请 `https://www.googleapis.com/auth/drive.readonly`。该范围属于 Google 的受限范围：面向公众发布前需要通过 OAuth 应用验证和 CASA 安全评估；验证通过前应用处于“测试”状态，最多 100 个测试用户，且测试状态下的刷新令牌 7 天后失效。

## OneDrive 个人版登录（可选构建参数）

OneDrive 公开分享链接（`1drv.ms`、`onedrive.live.com`）无需登录即可解析下载。登录个人 OneDrive 以浏览、下载自己的文件，需要在 Microsoft Entra 注册一个免费的公共客户端应用，并在**编译时**注入其应用（客户端）ID：

1. 在 [Microsoft Entra 管理中心](https://entra.microsoft.com) 的“应用注册”新建应用；受支持的账户类型选“仅个人 Microsoft 账户”（或“任何组织目录中的账户和个人 Microsoft 账户”）。
2. 平台选“移动和桌面应用程序”，重定向 URI 添加 `http://localhost`（回环地址，端口由应用临时选择，注册时不写端口）。不需要客户端密码。
3. API 权限只需 Microsoft Graph 委托权限 `Files.Read` 与 `offline_access`。
4. 构建前设置环境变量 `VERSADOWN_ONEDRIVE_CLIENT_ID=<应用 ID>`；CI 中把它存为仓库 Variables（应用 ID 不是密钥），`linux-release.yml` 的 Linux、Windows、macOS 三个发布构建步骤已通过 `${{ vars.VERSADOWN_ONEDRIVE_CLIENT_ID }}` 传入。

未注入时应用仍可下载公开分享链接，OneDrive 的登录按钮会禁用并给出提示。仓库不保存任何真实应用 ID。
