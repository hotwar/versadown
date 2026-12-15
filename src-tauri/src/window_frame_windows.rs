//! The main HWND owns the window outline, including WebView2 and its background.
use std::{cell::Cell, ffi::c_void, mem::size_of};
use windows::Win32::{
    Foundation::{HWND, RECT},
    Graphics::{
        Dwm::{DwmSetWindowAttribute, DWMWA_BORDER_COLOR},
        Gdi::{
            CreateRoundRectRgn, DeleteObject, GetMonitorInfoW, MonitorFromWindow, SetWindowRgn,
            HGDIOBJ, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        },
    },
    UI::{
        HiDpi::GetDpiForWindow,
        WindowsAndMessaging::{GetWindowRect, IsIconic, IsZoomed},
    },
};

// Match --vd-radius-window. Win32 takes the ellipse diameter in physical pixels.
const RADIUS_DIP: i32 = 16;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Outline {
    Square,
    Rounded {
        width: i32,
        height: i32,
        diameter: i32,
    },
}

#[derive(Default)]
pub(crate) struct WindowFrame(Cell<Option<Outline>>);

impl WindowFrame {
    pub(crate) fn suppress_system_border(hwnd: HWND) {
        // Windows 11 suppresses the non-client border with DWMWA_COLOR_NONE.
        // Older systems reject this attribute and use the shadowless frame.
        let no_border = 0xffff_fffe_u32;
        let _ = unsafe {
            DwmSetWindowAttribute(
                hwnd,
                DWMWA_BORDER_COLOR,
                (&no_border as *const u32).cast::<c_void>(),
                size_of::<u32>() as u32,
            )
        };
    }

    pub(crate) fn sync(&self, hwnd: HWND) {
        if unsafe { IsIconic(hwnd) }.as_bool() {
            return;
        }
        let mut bounds = RECT::default();
        if unsafe { GetWindowRect(hwnd, &mut bounds) }.is_err() {
            return;
        }
        let width = bounds.right - bounds.left;
        let height = bounds.bottom - bounds.top;
        if width <= 0 || height <= 0 {
            return;
        }

        let outline = if unsafe { IsZoomed(hwnd) }.as_bool() || covers_monitor(hwnd, bounds) {
            Outline::Square
        } else {
            let dpi = unsafe { GetDpiForWindow(hwnd) };
            let dpi = if dpi == 0 { 96 } else { dpi as i32 };
            Outline::Rounded {
                width,
                height,
                diameter: (2 * RADIUS_DIP * dpi + 48) / 96,
            }
        };
        if self.0.get() == Some(outline) {
            return;
        }

        // SetWindowRgn synchronously sends window position messages. Record the
        // outline first so the reentrant notification does not set it again.
        let previous = self.0.replace(Some(outline));
        let applied = unsafe {
            match outline {
                Outline::Square => SetWindowRgn(hwnd, None, true) != 0,
                Outline::Rounded {
                    width,
                    height,
                    diameter,
                } => {
                    // GDI's rounded region is one pixel smaller at the right and
                    // bottom than the supplied bounds. Include the final row and
                    // column of the HWND without changing its corner radius.
                    let region =
                        CreateRoundRectRgn(0, 0, width + 1, height + 1, diameter, diameter);
                    if region.0.is_null() {
                        false
                    } else if SetWindowRgn(hwnd, Some(region), true) != 0 {
                        true // Windows now owns the region.
                    } else {
                        let _ = DeleteObject(HGDIOBJ(region.0));
                        false
                    }
                }
            }
        };
        if !applied {
            self.0.set(previous);
        }
    }
}

fn covers_monitor(hwnd: HWND, bounds: RECT) -> bool {
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    let monitor = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) };
    if !unsafe { GetMonitorInfoW(monitor, &mut info) }.as_bool() {
        return false;
    }
    let screen = info.rcMonitor;
    bounds.left <= screen.left
        && bounds.top <= screen.top
        && bounds.right >= screen.right
        && bounds.bottom >= screen.bottom
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::{
        core::w,
        Win32::{
            Graphics::Gdi::{CreateRectRgn, GetRgnBox, GetWindowRgn, PtInRegion},
            UI::WindowsAndMessaging::{
                CreateWindowExW, DestroyWindow, SetWindowPos, SWP_NOACTIVATE, SWP_NOMOVE,
                SWP_NOZORDER, WINDOW_EX_STYLE, WS_POPUP,
            },
        },
    };

    #[test]
    fn clips_the_actual_window_corners_after_resize() {
        let hwnd = unsafe {
            CreateWindowExW(
                WINDOW_EX_STYLE::default(),
                w!("STATIC"),
                w!("Frame test"),
                WS_POPUP,
                -1000,
                -1000,
                960,
                640,
                None,
                None,
                None,
                None,
            )
        }
        .unwrap();
        let frame = WindowFrame::default();
        let region = unsafe { CreateRectRgn(0, 0, 0, 0) };
        assert!(!region.0.is_null());
        for (width, height) in [(960, 640), (1120, 760)] {
            unsafe {
                SetWindowPos(
                    hwnd,
                    None,
                    0,
                    0,
                    width,
                    height,
                    SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOZORDER,
                )
                .unwrap();
            }
            frame.sync(hwnd);
            assert_ne!(unsafe { GetWindowRgn(hwnd, region) }.0, 0);
            let mut bounds = RECT::default();
            assert_ne!(unsafe { GetRgnBox(region, &mut bounds) }.0, 0);
            assert_eq!(
                (bounds.left, bounds.top, bounds.right, bounds.bottom),
                (0, 0, width, height)
            );
            for (x, y) in [
                (0, 0),
                (width - 1, 0),
                (0, height - 1),
                (width - 1, height - 1),
            ] {
                assert!(!unsafe { PtInRegion(region, x, y) }.as_bool());
            }
            for (x, y) in [
                (0, height / 2),
                (width - 1, height / 2),
                (width / 2, 0),
                (width / 2, height - 1),
            ] {
                assert!(
                    unsafe { PtInRegion(region, x, y) }.as_bool(),
                    "missing edge pixel at ({x}, {y}) in a {width}x{height} window"
                );
            }
        }
        unsafe {
            let _ = DeleteObject(HGDIOBJ(region.0));
            DestroyWindow(hwnd).unwrap();
        }
    }
}
