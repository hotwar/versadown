#!/usr/bin/env bash
set -euo pipefail

# Mutates a packaging copy, never the pinned download/cache. Framework signing
# creates resource seals as well as changing executable bytes.
extractor_dir="${1:?Usage: sign-macos-extractor.sh DIRECTORY [IDENTITY]}"
identity="${2:--}"
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
entitlements="$script_dir/../src-tauri/macos/yt-dlp.entitlements.plist"
[[ -x "$extractor_dir/yt-dlp" && -d "$extractor_dir/_internal" ]] || {
  echo "Missing macOS yt-dlp environment: $extractor_dir" >&2; exit 1;
}

# The official ZIP expands framework symlinks into duplicate files/directories.
# codesign rejects that layout as an ambiguous app/framework. Restore Apple's
# versioned framework layout on the packaging copy before sealing resources.
framework="$extractor_dir/_internal/Python.framework"
versions=("$framework"/Versions/[0-9]*)
[[ ${#versions[@]} -eq 1 && -d "${versions[0]}" ]] || {
  echo "Unexpected Python framework layout: $framework" >&2; exit 1;
}
rm -rf "$framework/Versions/Current" "$framework/Python" "$framework/Resources"
ln -s "${versions[0]##*/}" "$framework/Versions/Current"
ln -s Versions/Current/Python "$framework/Python"
ln -s Versions/Current/Resources "$framework/Resources"

options=(--force --options runtime --sign "$identity")
if [[ "$identity" == - ]]; then
  options+=(--timestamp=none)
else
  options+=(--timestamp)
fi
# Dependencies first, then the framework resource seal, then its launcher.
# find does not follow the canonical framework symlinks, avoiding duplicate work.
while IFS= read -r -d '' tool; do
  if [[ "$(file -b "$tool")" == Mach-O* ]]; then
    codesign "${options[@]}" "$tool"
    codesign --verify --strict "$tool"
  fi
done < <(find "$extractor_dir/_internal" -type f -print0)
codesign "${options[@]}" "$framework"
codesign --verify --deep --strict "$framework"
codesign "${options[@]}" --entitlements "$entitlements" "$extractor_dir/yt-dlp"
codesign --verify --strict "$extractor_dir/yt-dlp"
