//! Native move/resize lifecycle. No per-frame JavaScript notifications.

const ENTER_SIZE_MOVE: u32 = 0x0231;
const EXIT_SIZE_MOVE: u32 = 0x0232;
const NC_DESTROY: u32 = 0x0082;

#[derive(Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct InteractionState {
    active: AtomicBool,
    frame_outline: AtomicBool,
}

impl InteractionState {
    fn update(&self, message: u32) -> Option<bool> {
        let next = match message {
            ENTER_SIZE_MOVE => true,
            EXIT_SIZE_MOVE | NC_DESTROY => false,
            _ => return None,
        };
        (self.active.swap(next, Ordering::AcqRel) != next).then_some(next)
    }

    fn set_outline(&self, needed: bool) -> bool {
        self.frame_outline.swap(needed, Ordering::AcqRel) != needed
    }
}

use std::ffi::c_void;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::{Emitter, Manager, WebviewWindow};
use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings9;
use windows::core::Interface;
use windows::Win32::{
    Foundation::HWND,
    UI::WindowsAndMessaging::{WM_DWMCOMPOSITIONCHANGED, WM_THEMECHANGED},
};

use crate::window_frame_windows;

pub async fn snapshot(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let window = app.get_webview_window("main").ok_or("主窗口不存在")?;
    let state = app
        .try_state::<Arc<InteractionState>>()
        .ok_or("窗口交互尚未初始化")?;
    let state = Arc::clone(state.inner());
    let (send, receive) = tokio::sync::oneshot::channel();
    window
        .with_webview(move |view| {
            let native_drag = unsafe {
                view.controller()
                    .CoreWebView2()
                    .and_then(|webview| webview.Settings())
                    .and_then(|settings| settings.cast::<ICoreWebView2Settings9>())
                    .and_then(|settings| {
                        let mut enabled = windows::core::BOOL(0);
                        settings.IsNonClientRegionSupportEnabled(&mut enabled)?;
                        Ok(enabled.as_bool())
                    })
                    .unwrap_or(false)
            };
            let _ = send.send(serde_json::json!({
                "active": state.active.load(Ordering::Acquire),
                "frameOutline": state.frame_outline.load(Ordering::Acquire),
                "nativeDrag": native_drag,
            }));
        })
        .map_err(|error| error.to_string())?;
    receive.await.map_err(|error| error.to_string())
}

type SubclassProc =
    unsafe extern "system" fn(*mut c_void, u32, usize, isize, usize, usize) -> isize;

#[link(name = "comctl32")]
extern "system" {
    fn SetWindowSubclass(hwnd: *mut c_void, callback: SubclassProc, id: usize, data: usize) -> i32;
    fn RemoveWindowSubclass(hwnd: *mut c_void, callback: SubclassProc, id: usize) -> i32;
    fn DefSubclassProc(hwnd: *mut c_void, message: u32, wparam: usize, lparam: isize) -> isize;
}

struct Hook {
    window: WebviewWindow,
    state: Arc<InteractionState>,
}

/// Called once on the window thread during setup, before showing the manager.
pub fn install(window: &WebviewWindow) -> Result<(), String> {
    let hwnd = window.hwnd().map_err(|error| error.to_string())?;
    // Keep Tao's full-client resize handles. Re-enabling its shadow here
    // would bring back the native left, right and bottom margins.
    let state = Arc::new(InteractionState::default());
    state.set_outline(window_frame_windows::configure(hwnd).is_err());
    window.app_handle().manage(Arc::clone(&state));
    let hook = Box::into_raw(Box::new(Hook {
        window: window.clone(),
        state,
    }));
    // The callback address + id identifies this subclass independently of
    // Tao/Wry's hooks. Ownership transfers only when registration succeeds.
    if unsafe { SetWindowSubclass(hwnd.0, window_proc, 1, hook as usize) } == 0 {
        unsafe {
            drop(Box::from_raw(hook));
        }
        return Err("无法安装窗口交互监听".to_string());
    }
    Ok(())
}

unsafe extern "system" fn window_proc(
    hwnd: *mut c_void,
    message: u32,
    wparam: usize,
    lparam: isize,
    id: usize,
    data: usize,
) -> isize {
    let hook = data as *mut Hook;
    // Clone before calling DWM or emitting: either can re-enter the window
    // procedure. Do no allocation or IPC during individual resize messages.
    if matches!(
        message,
        WM_DWMCOMPOSITIONCHANGED | WM_THEMECHANGED | ENTER_SIZE_MOVE | EXIT_SIZE_MOVE | NC_DESTROY
    ) {
        let state = Arc::clone(&(*hook).state);
        let window = (*hook).window.clone();
        let changed = match message {
            WM_DWMCOMPOSITIONCHANGED | WM_THEMECHANGED => {
                let fallback = window_frame_windows::refresh_appearance(HWND(hwnd)).is_err();
                state.set_outline(fallback)
            }
            _ => state.update(message).is_some(),
        };
        if changed {
            let _ = window.emit("main-window-interaction", state.as_ref());
        }
    }
    if message == NC_DESTROY {
        RemoveWindowSubclass(hwnd, window_proc, id);
        drop(Box::from_raw(hook));
    }
    DefSubclassProc(hwnd, message, wparam, lparam)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_loop_emits_only_entry_and_exit_not_each_resize() {
        let state = InteractionState::default();
        assert_eq!(state.update(ENTER_SIZE_MOVE), Some(true));
        assert_eq!(state.update(ENTER_SIZE_MOVE), None);
        for message in [0x0005, 0x0214, 0x0216, 0x0007] {
            assert_eq!(state.update(message), None);
        }
        assert_eq!(state.update(EXIT_SIZE_MOVE), Some(false));
        assert_eq!(state.update(EXIT_SIZE_MOVE), None);
    }

    #[test]
    fn destruction_ends_an_active_interaction() {
        let state = InteractionState::default();
        assert_eq!(state.update(NC_DESTROY), None);
        state.update(ENTER_SIZE_MOVE);
        assert_eq!(state.update(NC_DESTROY), Some(false));
    }

    #[test]
    fn frame_fallback_changes_only_the_outline_and_can_recover() {
        let state = InteractionState::default();
        state.update(ENTER_SIZE_MOVE);
        assert!(!state.set_outline(false));
        assert!(state.set_outline(true));
        assert!(!state.set_outline(true));
        assert_eq!(
            serde_json::json!(&state),
            serde_json::json!({ "active": true, "frameOutline": true })
        );
        assert!(state.set_outline(false));
        assert_eq!(state.update(EXIT_SIZE_MOVE), Some(false));
    }
}
