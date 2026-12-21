//! Configures only the launcher to let its transparent canvas extend above
//! the work area. Its visible icon remains clamped by the drag controller.
use crate::launcher_input::{LAUNCHER_ICON_REGION, MENU_ICON_REGION};
use objc2_app_kit::NSWindow;
use objc2_foundation::NSRect;
use std::ffi::{c_char, c_void};
use tauri::WebviewWindow;

#[link(name = "objc")]
unsafe extern "C" {
    fn object_getClass(object: *mut c_void) -> *mut c_void;
    fn sel_registerName(name: *const c_char) -> *mut c_void;
    fn class_respondsToSelector(class: *mut c_void, selector: *mut c_void) -> bool;
    #[link_name = "objc_msgSend"]
    fn send_bool(object: *mut c_void, selector: *mut c_void, value: i8);
}

/// Runs on the AppKit main thread during launcher creation/setup.
pub(super) fn allow_canvas_above_screen(window: &WebviewWindow) -> Result<(), String> {
    let native = window.ns_window().map_err(|e| e.to_string())?;
    // SAFETY: this selector is registered by our pinned Tao window class,
    // takes one Objective-C BOOL, and never changes the object's class or
    // ownership. The NSWindow is alive and this runs on the main thread.
    unsafe {
        let selector = sel_registerName(c"versadownSetAllowsOffscreen:".as_ptr());
        if !class_respondsToSelector(object_getClass(native), selector) {
            return Err("macOS launcher positioning adapter is unavailable".into());
        }
        send_bool(native, selector, 1);
    }
    Ok(())
}

fn canvas_frame(mut frame: NSRect, expanded: bool) -> NSRect {
    let icon = if expanded {
        MENU_ICON_REGION
    } else {
        LAUNCHER_ICON_REGION
    };
    let width = icon.x * 2.0 + icon.width;
    let height = icon.y * 2.0 + icon.height;
    frame.origin.x += (frame.size.width - width) / 2.0;
    frame.origin.y += (frame.size.height - height) / 2.0;
    frame.size.width = width;
    frame.size.height = height;
    frame
}

/// Cursor passthrough does not shrink the surface composited over the manager.
/// Keep the menu slots only while visible. One AppKit frame change preserves
/// the icon's screen center even on a Retina display or above the work area.
pub(crate) fn fit_canvas(window: &WebviewWindow, expanded: bool) -> Result<(), String> {
    let ptr = window.ns_window().map_err(|e| e.to_string())?;
    // SAFETY: called on the main thread with a live launcher WebviewWindow.
    let native = unsafe { &*ptr.cast::<NSWindow>() };
    let current = native.frame();
    let next = canvas_frame(current, expanded);
    if current != next {
        native.setFrame_display(next, true);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use objc2_foundation::{NSPoint, NSSize};

    #[test]
    fn popup_round_trip_keeps_the_icon_center_and_shadow_gutter() {
        let full = NSRect::new(NSPoint::new(-346.5, -328.0), NSSize::new(756.0, 720.0));
        let small = canvas_frame(full, false);
        assert_eq!(small.origin, NSPoint::new(-32.5, -32.0));
        assert_eq!(small.size, NSSize::new(128.0, 128.0));
        assert_eq!(canvas_frame(small, false), small);
        assert_eq!(canvas_frame(small, true), full);
        assert_eq!(canvas_frame(full, true), full);
    }
}
