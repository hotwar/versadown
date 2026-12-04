//! Platform-specific silhouettes from the v001 brand/tray prototype.
//! These are independent of the application window's theme and icon.

use tauri::image::Image;

// tray-icon displays a square macOS image at 18pt. Supply its 2x raster so
// Retina displays keep the prototype's transparent chevrons and smooth edge.
#[cfg(any(target_os = "macos", test))]
const MACOS_ICON: Image<'static> = tauri::include_image!("icons/tray/vdTrayTemplate@2x.png");
#[cfg(any(not(target_os = "macos"), test))]
const WHITE_ICON: Image<'static> = tauri::include_image!("icons/tray/vd-tray-white-32.png");

pub(crate) const IS_TEMPLATE: bool = cfg!(target_os = "macos");

pub(crate) fn image() -> Image<'static> {
    #[cfg(target_os = "macos")]
    {
        MACOS_ICON
    }
    #[cfg(not(target_os = "macos"))]
    {
        WHITE_ICON
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn platform_selects_the_requested_silhouette_and_template_behavior() {
        let icon = image();
        let expected = if cfg!(target_os = "macos") {
            MACOS_ICON
        } else {
            WHITE_ICON
        };
        assert_eq!(icon.rgba(), expected.rgba());
        assert_eq!(IS_TEMPLATE, cfg!(target_os = "macos"));
    }

    #[test]
    fn supplied_assets_keep_monochrome_artwork_and_transparent_chevrons() {
        for (icon, size, color) in [
            (MACOS_ICON, 36, [16, 20, 24]),
            (WHITE_ICON, 32, [255, 255, 255]),
        ] {
            assert_eq!((icon.width(), icon.height()), (size, size));
            assert_eq!(icon.rgba().len(), (size * size * 4) as usize);
            let alpha = |x, y| icon.rgba()[((y * size + x) * 4 + 3) as usize];
            assert_eq!(alpha(0, 0), 0);
            assert!(icon.rgba().chunks_exact(4).any(|pixel| pixel[3] == 255));
            for pixel in icon.rgba().chunks_exact(4).filter(|pixel| pixel[3] == 255) {
                assert_eq!(&pixel[..3], &color);
            }
            // Down the middle: solid cap, cutout, solid band, cutout, solid tip.
            // The optical 18pt template and the 32px white master have
            // slightly different proportions; both must retain two holes.
            let middle: Vec<_> = (0..size).map(|y| alpha(size / 2, y) > 127).collect();
            let solid_runs = middle
                .iter()
                .enumerate()
                .filter(|(y, solid)| **solid && (*y == 0 || !middle[*y - 1]))
                .count();
            assert_eq!(solid_runs, 3, "the double chevron must stay transparent");
        }
    }
}
