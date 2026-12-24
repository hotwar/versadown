# 第三方协议参考

[中文](./THIRD_PARTY_NOTICES.zh-CN.md) | [English](./THIRD_PARTY_NOTICES.md)

- 随桌面安装包分发的命令行工具、版本、构建说明和许可证见[网页视频工具和对应源码](src-tauri/video-tool-notices/SOURCE.zh-CN.md)。

- [Aria2 Next 3.0.9](https://github.com/AnInsomniacy/aria2-next/releases/tag/v3.0.9) 作为独立进程运行，处理 HTTP/HTTPS、BitTorrent、ED2K 和原生 HLS/MPEG-DASH 下载。详见[对应源码](https://github.com/AnInsomniacy/aria2-next/tree/v3.0.9)、[GPLv2 许可证](https://github.com/AnInsomniacy/aria2-next/blob/v3.0.9/COPYING)和 [OpenSSL 链接例外](https://github.com/AnInsomniacy/aria2-next/blob/v3.0.9/docs/licenses/OPENSSL.md)。

  | 平台 | 随包文件名 | 原始可执行文件 SHA-256 |
  | --- | --- | --- |
  | Linux x86_64 | `aria2-next-x86_64-unknown-linux-gnu` | `ca0bfc952f15d5aa79afa73189f6665694a61b6ed0f55d44009389f8f08cc6db` |
  | Windows x86_64 | `aria2-next-x86_64-pc-windows-msvc.exe` | `e74899ce4a39815a509bc663d29aca5028f9bdd6b390fe33141eb11d478d1c13` |
  | macOS arm64 | `aria2-next-aarch64-apple-darwin` | `be6e8ee76a8124fca03d20fa2a8446bac35ea0f24df7e159aa9206106bcfe47c` |
  | macOS x86_64 | `aria2-next-x86_64-apple-darwin` | `68b4c64c338b27b2bf929b9110393420908f79de4e33e6037973b38577b715a5` |

  以上为上游原始文件在打包、签名前的完整文件摘要。为兼容 deepin/UOS 商店签名，Linux 运行时校验规范化后的 ELF 加载段。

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
