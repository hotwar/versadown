# VD 桌面架构与使用统计

本分支基于产品仓库 `origin/master` 的 `7e89ef8`，对应 0.3.2 源码。入口以 Windows、macOS、Linux 的 VD 桌面主程序为准。

## 桌面程序如何工作

| 代码层 | 职责 |
| --- | --- |
| [React 主窗口](../../src/App.tsx)、[悬浮窗](../../src/components/LauncherWindow.tsx)、[Tauri 调用封装](../../src/lib/api.ts) | 接收粘贴、拖入链接和文件，显示解析、确认、下载队列、网盘及设置。通过 Tauri 命令提交用户操作，从事件和本地快照同步状态。窗口关闭及应用退出有独立生命周期。 |
| [原生入口](../../src-tauri/src/lib.rs)、[下载命令](../../src-tauri/src/commands.rs)、[解析器](../../src-tauri/src/parser.rs)、[下载规则](../../src-tauri/src/downloader.rs) | 初始化任务库、运行时和平台窗口行为。识别链接类型、合并批量选择、检查重复任务、落实目标目录和隐私状态，再将任务交给相应路径。仅解析或预览也可能生成暂存任务。 |
| [引擎管理](../../src-tauri/src/engine_runtime.rs)、[aria2 服务](../../src-tauri/src/aria2/service.rs)、[FTP](../../src-tauri/src/ftp.rs) | aria2-next 子进程经本机 RPC 提交、同步、暂停和恢复任务。FTP 使用进程内引擎。底层进度、错误和文件状态写回任务库。 |
| [网盘层](../../src-tauri/src/cloud/mod.rs)、[网盘下发](../../src-tauri/src/cloud/download_dispatch.rs)、[网页视频](../../src-tauri/src/web_video/mod.rs) | 网盘授权和分享解析由对应连接器处理，并按任务获取可用下载地址。目录任务由成员任务推进。网页视频先解析可用格式，再选择下载和合并路径。 |
| [任务模型](../../src-tauri/src/models.rs)、[任务库](../../src-tauri/src/store.rs)、[后处理](../../src-tauri/src/processing.rs)、[隐私下载](../../src-tauri/src/privacy.rs) | SQLite 保全任务、文件选择、目录成员和恢复信息。任务状态区分准备、排队、下载、后处理和完成。隐私任务按锁定状态限制显示，凭据由本机系统凭据机制管理。 |
| [更新检测](../../src-tauri/src/update.rs) | 独立读取官网更新清单并提供官方下载入口。下载引擎、网盘服务、可选 AI 处理和更新具有各自的网络用途。 |

## 统计数据流

```mermaid
flowchart LR
    A[设置中的主动同意] --> B[原生同意状态]
    C[启动与已提交任务的状态变化] --> D[有限字段的本地队列]
    B --> D
    D -->|同域 HTTPS| E[官网 Nginx]
    E -->|本机回环| F[Go 接收与删除]
    F --> G[(独立 SQLite)]
    H[关闭统计] --> I[清除本地待发送事件]
    I -->|尝试过上报时发送删除请求| E
    G --> J[SSH 只读终端汇总与 CSV]
```

- [桌面设置](../../src/components/UsageStatisticsSettings.tsx)提供中文和英文告知。只在支持的构建中显示统计操作。用户在「设置 → 高级」选择允许，退出或拒绝不会影响下载。界面版本与原生同意版本对应。
- [Rust 统计模块](../../src-tauri/src/usage_statistics.rs)使用独立本地 SQLite 和有限字段的队列。支持统计的构建初始化本机设置存储，在首次明确允许前没有统计标识、待发送事件或统计请求。入口位于原生启动和任务库的提交、状态转换路径，前端刷新历史任务不会增加统计。暂存任务需要进入可统计的提交状态。新同意之后创建的普通任务才具备上报资格，迁入的引擎历史和隐私任务被排除。需要后处理的任务以持久状态变为完成为准。
- 安装、事件和统计任务标识独立随机生成。服务端用事件标识去重，客户端含一次成功的任务状态追踪。失败或取消事件用于统计状态转换，重试可能产生多次终态事件。既有配置、首进程中的新本地配置和无法判断的情况按首报分别归类。重新安装或清空配置会改变可观测的本地配置。
- 关闭操作撤回本地同意并丢弃待发送事件。发送过或可能正在发送时，原生后台保留最小删除凭据进行重试。服务端验证凭据哈希、删除在线关联事件，并短期拒绝同一标识的迟到报文。重新允许时生成新的安装标识。
- [Go 接收服务和查询说明](../../telemetry-server/README.md)定义协议、保留和报表口径。报表统计主动同意样本中的安装实例。启动、成功任务、七日激活及再次使用基于 UTC 日期和已收到的数据。

## 交付入口

- [中文统计隐私说明](notice.zh-CN.md) · [English privacy notice](notice.en.md)
- [中文用户协议](terms.zh-CN.md) · [English terms of use](terms.en.md)
- [发布前核对](release-checklist.md) · [官网部署与复核运维](deployment.md)
