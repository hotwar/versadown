# aria2-next sidecar

VersaDown bundles the following executables from the [aria2-next v3.0.9 release](https://github.com/AnInsomniacy/aria2-next/releases/tag/v3.0.9) with native HLS/DASH support.

| Upstream asset | Bundled filename | Original executable SHA-256 |
| --- | --- | --- |
| `aria2-next-3.0.9-linux-x86_64` | `aria2-next-x86_64-unknown-linux-gnu` | `ca0bfc952f15d5aa79afa73189f6665694a61b6ed0f55d44009389f8f08cc6db` |
| `aria2-next-3.0.9-windows-x86_64.exe` | `aria2-next-x86_64-pc-windows-msvc.exe` | `e74899ce4a39815a509bc663d29aca5028f9bdd6b390fe33141eb11d478d1c13` |
| `aria2-next-3.0.9-macos-arm64` | `aria2-next-aarch64-apple-darwin` | `be6e8ee76a8124fca03d20fa2a8446bac35ea0f24df7e159aa9206106bcfe47c` |
| `aria2-next-3.0.9-macos-x86_64` | `aria2-next-x86_64-apple-darwin` | `68b4c64c338b27b2bf929b9110393420908f79de4e33e6037973b38577b715a5` |

Compare the original files with the [upstream checksums](https://github.com/AnInsomniacy/aria2-next/releases/download/v3.0.9/aria2-next-3.0.9-checksums.sha256) before packaging. At runtime, [EngineBinary](../src/engine_binary.rs) checks the full file on Windows and macOS. On Linux it checks normalized ELF `PT_LOAD` segments to allow deepin/UOS store signing.
