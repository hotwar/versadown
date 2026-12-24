# 参与 VersaDown

[中文](CONTRIBUTING.md) · [English](CONTRIBUTING.en.md)

## 报告问题

先查阅[路线图](ROADMAP.md)并搜索[上游 Issues](https://github.com/liuwenhuan/versadown/issues)。反馈时选择错误报告、网盘问题或功能建议。网盘问题请写清服务商和失败的操作。请先从日志和截图中移除账号、Cookie、令牌、提取码及私人链接。

## 提交改动

1. 按[开发与构建](docs/development.md)准备环境。Fork 仓库，从上游最新的 `master` 创建独立分支，例如 `fix/linux-download-path`。
2. 用 `git config user.name` 和 `git config user.email` 核对作者身份。使用自己的真实 Git 署名和经 GitHub 验证的邮箱，也可使用 GitHub 分配给你的隐私邮箱。避免使用工具默认的占位身份。
3. 每次解决一个问题。提交标题沿用 `类型(范围): 简述`，例如 `fix(linux): 保留 AppImage 中的原始下载引擎` 或 `feat(cloud): 支持选择下载目录`。
4. 按[开发与验证约定](AGENTS.md)运行与改动相关的检查。修改界面文案时同步更新中英文翻译。
5. 推送到自己的分支，向上游 `master` 发起 PR。说明改动原因、影响的平台、验证结果和未验证的部分。有相关 Issue 时请关联，界面改动可附截图。

## 贡献许可

提交贡献即表示你同意按本项目采用的许可证授权该贡献，并有权这样做。引入第三方代码或资源时，请注明来源并保留其许可证和版权声明。
