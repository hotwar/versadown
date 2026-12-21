# Local Tao patch

Base: crates.io `tao 0.35.3`, copied without Cargo cache metadata.
Upstream license: `LICENSE` and `LICENSE.spdx` (unchanged).

Backport: https://github.com/tauri-apps/tao/pull/1252

In `src/platform_impl/windows/dpi.rs`, the backport moves `GetDC` to the
legacy DPI fallback and pairs it with `ReleaseDC`.
An additional Windows-only regression test checks that invalid HWNDs take
the documented modern DPI fallback rather than failing at an unnecessary
`GetDC`. This removes redundant work in hit testing and frame calculation;
it is not a claim that all observed resizing latency came from an HDC leak.

The local Windows frame fix in `event_loop.rs`, `util.rs`, `mod.rs` and
`frame_size.rs` uses the shadow insets retained by `WM_NCCALCSIZE` when
converting client constraints to `WM_GETMINMAXINFO` tracking limits.
The `window_config` test covers 100%, 125%, 150% and 200% DPI.

Remove this directory and `[patch.crates-io]` when the selected Tauri runtime
supports a Tao release containing both fixes. Do not modify the global
Cargo registry cache. Other platforms and dependency versions are unchanged.
