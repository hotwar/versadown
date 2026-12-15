# 网页视频工具和对应源码

[中文](./SOURCE.zh-CN.md) | [English](./SOURCE.md)

VersaDown 将以下工具作为独立的命令行程序调用。

与安装包一同下载 `VersaDown-video-tool-sources.tar.gz`，可取得上游源码归档、打包脚本和许可证说明。对于 CI 测试构建，从同一个 GitHub Actions 运行记录下载 `video-tool-sources` 产物。

## yt-dlp 2026.10.26

VersaDown 打包官方 PyInstaller 构建，并在所需平台上对打包产物签名。其组合许可证为 GPL-3.0-or-later，yt-dlp 源码以 Unlicense 发布。本目录包含上游[许可证](yt-dlp-LICENSE.txt)和[组件声明与许可证](yt-dlp-THIRD_PARTY_LICENSES.txt)。

- [官方发行版、源码归档和可执行文件校验值](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.10.26)
- [该标签的源码和构建脚本（ZIP）](https://github.com/yt-dlp/yt-dlp/archive/refs/tags/2026.10.26.zip)
- [各平台构建说明](https://github.com/yt-dlp/yt-dlp/blob/2026.10.26/.github/workflows/build.yml)与[固定的组件版本](https://github.com/yt-dlp/yt-dlp/blob/2026.10.26/pyproject.toml)

组件声明列出了每个内置依赖的上游项目。固定版本的 Python 包在 [PyPI](https://pypi.org) 提供源码分发包，包括 [mutagen 1.48.1](https://pypi.org/project/mutagen/1.48.1/#files) 和 [yt-dlp-ejs 0.8.0](https://pypi.org/project/yt-dlp-ejs/0.8.0/#files)。声明也标明了原生库及其上游源码位置。

## FFmpeg 8.1.3

VersaDown 从 [8.1.3 版源码](https://ffmpeg.org/releases/ffmpeg-8.1.3.tar.xz)构建 FFmpeg，用于合并音视频。此构建使用 FFmpeg 自身的库，按 GNU Lesser General Public License 2.1 或更新版本授权。见 [FFmpeg 许可证概述](FFmpeg-LICENSE.txt)和 [LGPL 2.1 正文](FFmpeg-LGPL-2.1.txt)。

与安装包一同提供的源码下载包含 `ffmpeg-8.1.3.tar.xz`（SHA-256 `7138d28c96d9d3e3af4ee3d8cad72741f8ffb40da90c1112235dea3ecd3178a3`）和构建脚本 `prepare-video-ffmpeg.mjs`。该脚本在 VersaDown 源码树的 `scripts/` 中，指定了配置参数、启用的组件和各目标平台的构建命令。

## QuickJS-NG 0.18.0

`qjs` 为 yt-dlp 提供 JavaScript 运行时。macOS 构建使用 [v0.18.0 源码归档](https://github.com/quickjs-ng/quickjs/archive/refs/tags/v0.18.0.tar.gz)、上游 CMake 脚本和系统内存分配器。见 [MIT 许可证](QuickJS-NG-LICENSE.txt)和 [C 原子操作与 Unicode 数据声明](QuickJS-NG-component-notices.txt)。

Windows 和 Linux 随包提供上游 [x86_64 发行版可执行文件](https://github.com/quickjs-ng/quickjs/releases/tag/v0.18.0)。两者均包含按 [MIT 许可证](mimalloc-LICENSE.txt)发布的 mimalloc。[v0.18.0 发行工作流](https://github.com/quickjs-ng/quickjs/blob/v0.18.0/.github/workflows/release.yml)列出了 MSYS2 和 Alpine 构建环境。

- Windows 可执行文件包含 [mimalloc 3.5.3](https://github.com/microsoft/mimalloc/tree/v3.5.3) 和 MinGW-w64 运行时代码。见 [MinGW-w64 声明](mingw-w64-COPYING.txt)。
- Linux 可执行文件包含 [mimalloc 3.5.0](https://github.com/microsoft/mimalloc/tree/v3.5.0) 和 [musl 1.2.6](https://musl.libc.org/releases/musl-1.2.6.tar.gz)。见 [musl 版权和许可证声明](musl-COPYRIGHT.txt)。
