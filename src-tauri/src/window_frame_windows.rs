//! A full-size, opaque WebView2 client with a square DWM shadow.
use std::{ffi::c_void, mem::size_of};
use windows::Win32::{
    Foundation::HWND,
    Graphics::{
        Dwm::{
            DwmExtendFrameIntoClientArea, DwmSetWindowAttribute, DWMWA_BORDER_COLOR,
            DWMWA_COLOR_NONE, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND,
        },
        Gdi::SetWindowRgn,
    },
    UI::Controls::MARGINS,
};

pub(crate) fn configure(hwnd: HWND) -> windows::core::Result<()> {
    // Regions clip the whole HWND (including its shadow) and cannot provide
    // antialiased edges. Keep an ordinary rectangular window on every Windows
    // version; do not replace the old rounded region with a rectangular region.
    unsafe { SetWindowRgn(hwnd, None, true) };
    refresh_appearance(hwnd)
}

pub(crate) fn refresh_appearance(hwnd: HWND) -> windows::core::Result<()> {
    // The Windows config disables Tao's shadow insets *before* Wry installs
    // resize handles. WebView2 spans all four edges, including on Windows 10
    // where DWM cannot suppress the three-sided non-client border by color.
    // One physical pixel behind the opaque client keeps DWM's external shadow
    // without reserving a visible margin or changing the tracking limits.
    let margins = MARGINS {
        cyBottomHeight: 1,
        ..Default::default()
    };
    let corner_preference = DWMWCP_DONOTROUND.0;
    unsafe {
        // Both optional attributes are available starting with Windows 11.
        let corners = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            (&corner_preference as *const i32).cast::<c_void>(),
            size_of::<i32>() as u32,
        );
        let border = DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR,
            (&DWMWA_COLOR_NONE as *const u32).cast::<c_void>(),
            size_of::<u32>() as u32,
        );
        DwmExtendFrameIntoClientArea(hwnd, &margins)?;
        // Older DWM versions reject both attributes. Their border is removed
        // by the full client area alone. A partial failure needs our own edge.
        if corners.is_ok() {
            border?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::{
        core::w,
        Win32::{
            Foundation::RECT,
            Graphics::{
                Dwm::DwmGetWindowAttribute,
                Gdi::{CreateRectRgn, CreateRoundRectRgn, DeleteObject, GetWindowRgn, HGDIOBJ},
            },
            UI::WindowsAndMessaging::{
                CreateWindowExW, DestroyWindow, GetClientRect, GetWindowLongPtrW, GetWindowRect,
                SetWindowPos, GWL_STYLE, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOZORDER, WINDOW_EX_STYLE,
                WS_OVERLAPPEDWINDOW,
            },
        },
    };

    struct TestWindow(HWND);

    impl TestWindow {
        fn new() -> Self {
            Self(
                unsafe {
                    CreateWindowExW(
                        WINDOW_EX_STYLE::default(),
                        w!("STATIC"),
                        w!("Frame test"),
                        WS_OVERLAPPEDWINDOW,
                        -2000,
                        -2000,
                        960,
                        640,
                        None,
                        None,
                        None,
                        None,
                    )
                }
                .unwrap(),
            )
        }
    }

    impl Drop for TestWindow {
        fn drop(&mut self) {
            unsafe { DestroyWindow(self.0).unwrap() };
        }
    }

    fn bounds(hwnd: HWND, client: bool) -> (i32, i32, i32, i32) {
        let mut rect = RECT::default();
        unsafe {
            if client {
                GetClientRect(hwnd, &mut rect)
            } else {
                GetWindowRect(hwnd, &mut rect)
            }
        }
        .unwrap();
        (rect.left, rect.top, rect.right, rect.bottom)
    }

    #[test]
    fn clears_old_clipping_and_preserves_native_geometry_and_resize_styles() {
        let window = TestWindow::new();
        let hwnd = window.0;
        let region = unsafe { CreateRectRgn(0, 0, 0, 0) };
        assert!(!region.0.is_null());
        let style = unsafe { GetWindowLongPtrW(hwnd, GWL_STYLE) };
        for (width, height) in [(960, 640), (1200, 800), (1440, 960)] {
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
                let old = CreateRoundRectRgn(0, 0, width, height, 32, 32);
                assert_ne!(SetWindowRgn(hwnd, Some(old), true), 0);
            }
            let outer = bounds(hwnd, false);
            let client = bounds(hwnd, true);
            configure(hwnd).unwrap();
            // No application region: the system can render all four straight
            // corners and its external shadow, including after a resize.
            assert_eq!(unsafe { GetWindowRgn(hwnd, region) }.0, 0);
            assert_eq!(bounds(hwnd, false), outer);
            assert_eq!(bounds(hwnd, true), client);
            assert_eq!(unsafe { GetWindowLongPtrW(hwnd, GWL_STYLE) }, style);
        }
        unsafe {
            let _ = DeleteObject(HGDIOBJ(region.0));
        }
    }

    #[test]
    fn requests_square_corners_and_no_system_border_when_supported() {
        let window = TestWindow::new();
        let hwnd = window.0;
        let read = |attribute| {
            let mut value = 0u32;
            unsafe {
                DwmGetWindowAttribute(
                    hwnd,
                    attribute,
                    (&mut value as *mut u32).cast::<c_void>(),
                    size_of::<u32>() as u32,
                )
            }
            .map(|()| value)
        };
        let supports_corners = read(DWMWA_WINDOW_CORNER_PREFERENCE).is_ok();
        let supports_border = read(DWMWA_BORDER_COLOR).is_ok();
        configure(hwnd).unwrap();
        // Refreshes after theme/composition changes must keep the same policy.
        refresh_appearance(hwnd).unwrap();
        if supports_corners {
            assert_eq!(
                read(DWMWA_WINDOW_CORNER_PREFERENCE).unwrap(),
                DWMWCP_DONOTROUND.0 as u32
            );
        }
        if supports_border {
            assert_eq!(read(DWMWA_BORDER_COLOR).unwrap(), DWMWA_COLOR_NONE);
        }
        if !supports_corners || !supports_border {
            eprintln!("Runner lacks Windows 11 frame attributes; square-region/geometry checks still apply, visual Windows 11 acceptance remains separate.");
        }
    }
}
