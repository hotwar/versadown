# 第三方协议参考

[中文](./THIRD_PARTY_NOTICES.zh-CN.md) | [English](./THIRD_PARTY_NOTICES.md)

- 随桌面安装包分发的命令行工具、版本、构建说明和许可证见[网页视频工具和对应源码](src-tauri/video-tool-notices/SOURCE.zh-CN.md)。

- [Aria2 Next 3.0.9](https://github.com/AnInsomniacy/aria2-next/releases/tag/v3.0.9)，GPL-2.0。随包分发官方 Windows x86_64 传输引擎，处理 HTTP/HTTPS、BitTorrent、ED2K 和原生 HLS/MPEG-DASH。固定的可执行文件 SHA-256 为 `e74899dbccda158501a509bc663d29aca5028f9bdd6b390fe33141eb11d478d1c13`，对应源码在链接指向的上游发行标签中。
- [suppaftp 11.0.0](https://github.com/veeso/suppaftp)，MIT OR Apache-2.0。作为进程内异步 FTP 客户端链接，支持流式传输及基于 REST 的续传。
- [aes 0.9.3](https://github.com/RustCrypto/block-ciphers)，MIT OR Apache-2.0。用于 MEGA 公共链接的密钥解密和文件完整性 MAC。
- [ctr 0.10.1](https://github.com/RustCrypto/block-modes)，MIT OR Apache-2.0。用于本地范围网关的 MEGA 下载 AES-128-CTR 流式解密。
- [aes-gcm 0.11.1](https://github.com/RustCrypto/AEADs)，Apache-2.0 OR MIT。用于 MEGA `^!keys` 密钥容器的 AES-128-GCM 加解密。
- [hkdf 0.13.0](https://github.com/RustCrypto/KDFs)，MIT OR Apache-2.0。使用 HKDF-SHA256 从账号主密钥派生 MEGA `^!keys` 容器密钥。

- 夸克网盘官方 skill（`quark-clouddrive/quarkclouddrive_offical`），Apache-2.0。参考其请求结构和文件操作协议，未逐字复制上游源码。
- `lnzx/pikpak`，MIT。参考 PikPak 非官方移动端 API 的密码登录、令牌刷新和文件操作。服务商协议可能变化，验证码或风控要求在网页中交互授权。
- `Bengerthelorf/pikpaktui`，Apache-2.0。参考 PikPak Android 客户端兼容常量、验证码生命周期和支持续传的 OSS 分片上传协议，未逐字复制上游源码。

PikPak 默认使用上述开源客户端采用的公开 Android 兼容标识。打包者可用 `VERSADOWN_PIKPAK_CLIENT_ID` 和 `VERSADOWN_PIKPAK_CLIENT_SECRET` 覆盖。

部分网盘支持保存密码登录凭据，用于恢复账号访问。已保存的密码、刷新令牌和浏览器 Cookie 使用系统凭据存储保护。
