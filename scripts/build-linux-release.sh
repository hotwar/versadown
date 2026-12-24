#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
sidecar="$repo_root/src-tauri/binaries/aria2-next-x86_64-unknown-linux-gnu"
target_dir="$repo_root/.tools/linux-release-target"
bundle_dir="$target_dir/release/bundle"
output_dir="$repo_root/artifacts/linux"

if [[ "$(uname -s)" != Linux || "$(uname -m)" != x86_64 ]]; then
  echo 'Linux release packaging requires Linux x86_64.' >&2
  exit 1
fi
node "$repo_root/scripts/prepare-aria2.mjs"
if [[ ! -x "$sidecar" ]]; then
  echo "Missing executable Linux aria2 sidecar: $sidecar" >&2
  exit 1
fi

export CARGO_TARGET_DIR="$target_dir"
marker="$(mktemp)"
trap 'rm -f "$marker"' EXIT

cd "$repo_root"
node scripts/prepare-video-tools.mjs
pnpm exec tauri build --bundles deb,rpm,appimage --config .tools/video-bundle.config.json --ci

mapfile -d '' deb_files < <(find "$bundle_dir/deb" -maxdepth 1 -type f -name '*.deb' -newer "$marker" -print0)
mapfile -d '' rpm_files < <(find "$bundle_dir/rpm" -maxdepth 1 -type f -name '*.rpm' -newer "$marker" -print0)
mapfile -d '' appimage_files < <(find "$bundle_dir/appimage" -maxdepth 1 -type f -name '*.AppImage' -newer "$marker" -print0)
if (( ${#deb_files[@]} != 1 )); then
  echo "Expected exactly one newly built .deb in $bundle_dir/deb; found ${#deb_files[@]}." >&2
  exit 1
fi
if (( ${#rpm_files[@]} != 1 )); then
  echo "Expected exactly one newly built .rpm in $bundle_dir/rpm; found ${#rpm_files[@]}." >&2
  exit 1
fi
if (( ${#appimage_files[@]} != 1 )); then
  echo "Expected exactly one newly built AppImage in $bundle_dir/appimage; found ${#appimage_files[@]}." >&2
  exit 1
fi

# linuxdeploy rewrites ELF rpaths under usr/lib, including the pinned aria2
# resource. Run only the output plugin again, never its ELF dependency pass.
app_dir="$bundle_dir/appimage/VersaDown.AppDir"
engine="usr/lib/VersaDown/binaries/${sidecar##*/}"
if [[ ! -x "$app_dir/AppRun" || ! -f "$app_dir/$engine" || -L "$app_dir/$engine" ]]; then
  echo "Missing AppRun or unexpected aria2 resource in $app_dir." >&2
  exit 1
fi
install -m 755 "$sidecar" "$app_dir/$engine"

# The host EGL driver needs its own matching Wayland client libraries.
wayland_names=( -name 'libwayland-client.so*' -o -name 'libwayland-server.so*'
                -o -name 'libwayland-cursor.so*' -o -name 'libwayland-egl.so*' )
find "$app_dir/usr/lib" \( "${wayland_names[@]}" \) -delete

scratch="$(mktemp -d "$bundle_dir/appimage/.verify.XXXXXXXX")"
trap 'rm -f "$marker"; rm -rf "$scratch"' EXIT
image="$scratch/${appimage_files[0]##*/}"
plugin="${XDG_CACHE_HOME:-$HOME/.cache}/tauri/linuxdeploy-plugin-appimage.AppImage"
export ARCH=x86_64
if [[ -x "$plugin" ]]; then
  APPIMAGE_EXTRACT_AND_RUN=1 LDAI_OUTPUT="$image" "$plugin" --appdir "$app_dir"
elif command -v appimagetool >/dev/null; then
  APPIMAGE_EXTRACT_AND_RUN=1 appimagetool "$app_dir" "$image"
else
  echo 'Missing Tauri AppImage output plugin. Install appimagetool or retry the Tauri tools download.' >&2
  exit 1
fi
(
  cd "$scratch"
  env -u APPIMAGE_EXTRACT_AND_RUN "$image" --appimage-extract >/dev/null
  if [[ ! -x "squashfs-root/$engine" || -L "squashfs-root/$engine" ]] ||
      ! cmp -s "$sidecar" "squashfs-root/$engine"; then
    echo 'AppImage aria2 must match the original executable byte for byte.' >&2
    exit 1
  fi
  bundled="$(find squashfs-root/usr/lib \( "${wayland_names[@]}" \) -print -quit)"
  if [[ -n "$bundled" ]]; then
    echo "Unexpected bundled Wayland library: $bundled" >&2
    exit 1
  fi
)
mv "$image" "${appimage_files[0]}"

mkdir -p "$output_dir"
cp "${deb_files[0]}" "${rpm_files[0]}" "${appimage_files[0]}" "$output_dir/"
deb_name="$(basename "${deb_files[0]}")"
rpm_name="$(basename "${rpm_files[0]}")"
appimage_name="$(basename "${appimage_files[0]}")"
(
  cd "$output_dir"
  sha256sum "$deb_name" "$rpm_name" "$appimage_name" > SHA256SUMS
  sha256sum --check SHA256SUMS
)
echo "Linux release packages: $output_dir"
