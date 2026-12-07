// Copyright 2021-2023 Tauri Programme within The Commons Conservancy
// SPDX-License-Identifier: Apache-2.0

/// Convert a client size to an outer size using the insets retained by WM_NCCALCSIZE.
/// Insets are ordered left, top, right, bottom and come from the window's current DPI.
pub(crate) fn outer_size_for_client_size(
  (width, height): (u32, u32),
  [left, top, right, bottom]: [i32; 4],
) -> (u32, u32) {
  (
    (width as i32 + left + right) as u32,
    (height as i32 + top + bottom) as u32,
  )
}

#[cfg(test)]
mod tests {
  use super::outer_size_for_client_size;

  #[test]
  fn shadow_frame_preserves_minimum_client_size_at_common_dpi_scales() {
    // The configured 960 x 640 logical minimum after conversion to physical pixels.
    // Windows 10 keeps no top inset; Windows 11 keeps a DPI-scaled top pixel row.
    let cases = [
      ((960, 640), [8, 0, 8, 8], (976, 648)),
      ((960, 640), [8, 1, 8, 8], (976, 649)),
      ((1200, 800), [10, 0, 10, 10], (1220, 810)),
      ((1200, 800), [10, 1, 10, 10], (1220, 811)),
      ((1440, 960), [12, 0, 12, 12], (1464, 972)),
      ((1440, 960), [12, 2, 12, 12], (1464, 974)),
      ((1920, 1280), [16, 0, 16, 16], (1952, 1296)),
      ((1920, 1280), [16, 2, 16, 16], (1952, 1298)),
    ];

    for (client_size, insets, expected_outer_size) in cases {
      let outer_size = outer_size_for_client_size(client_size, insets);
      assert_eq!(outer_size, expected_outer_size);
      // Apply WM_NCCALCSIZE's client-area contraction to the track limit.
      assert_eq!(
        (
          outer_size.0 as i32 - insets[0] - insets[2],
          outer_size.1 as i32 - insets[1] - insets[3],
        ),
        (client_size.0 as i32, client_size.1 as i32),
      );
    }
  }
}
