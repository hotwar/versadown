$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$destinationRoot = Join-Path $projectRoot 'src-tauri\binaries'
$destination = Join-Path $destinationRoot 'aria2-next-x86_64-pc-windows-msvc.exe'
$expectedVersion = '3.0.9'

& node (Join-Path $PSScriptRoot 'prepare-aria2.mjs')
if ($LASTEXITCODE -ne 0) { throw "Preparing aria2-next failed with exit code $LASTEXITCODE." }

$versionOutput = (& $destination --version 2>&1) -join "`n"
if ($versionOutput -notmatch "aria2[- ]next version $([regex]::Escape($expectedVersion))") {
    throw "Bundled aria2-next is not version $expectedVersion"
}
if ($versionOutput -notmatch 'HLS/DASH') {
    throw 'Bundled aria2-next sidecar does not include native HLS/DASH support'
}
Write-Output "aria2-next sidecar ready: $destination"
