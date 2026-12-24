import { chmod, lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchesAsset, preparePinnedAsset } from './prepare-video-extractor.mjs';

const version = '3.0.9';
const release = `https://github.com/AnInsomniacy/aria2-next/releases/download/v${version}/`;
const binaries = fileURLToPath(new URL('../src-tauri/binaries/', import.meta.url));
const engines = [
  {
    platform: 'linux', suffix: 'linux-x86_64', resource: 'aria2-next-x86_64-unknown-linux-gnu',
    size: 19199408, sha256: 'ca0bfc952f15d5aa79afa73189f6665694a61b6ed0f55d44009389f8f08cc6db',
  },
  {
    platform: 'win32', suffix: 'windows-x86_64.exe', resource: 'aria2-next-x86_64-pc-windows-msvc.exe',
    size: 18315776, sha256: 'e74899ce4a39815a509bc663d29aca5028f9bdd6b390fe33141eb11d478d1c13',
  },
  {
    platform: 'darwin', suffix: 'macos-arm64', resource: 'aria2-next-aarch64-apple-darwin',
    size: 16519912, sha256: 'be6e8ee76a8124fca03d20fa2a8446bac35ea0f24df7e159aa9206106bcfe47c',
  },
  {
    platform: 'darwin', suffix: 'macos-x86_64', resource: 'aria2-next-x86_64-apple-darwin',
    size: 17476888, sha256: '68b4c64c338b27b2bf929b9110393420908f79de4e33e6037973b38577b715a5',
  },
];

export function assetsFor(platform, arch, mirror) {
  const selected = platform === 'all' ? engines : engines.filter(engine => engine.platform === platform);
  if (!selected.length || (platform !== 'all' && arch !== 'x64' && !(platform === 'darwin' && arch === 'arm64'))) {
    throw new Error(`No pinned aria2-next for ${platform}/${arch}`);
  }
  let base;
  if (mirror) {
    base = URL.parse(mirror);
    if (base?.protocol !== 'https:' || !base.hostname || base.username || base.password || base.search || base.hash) {
      throw new Error('VERSADOWN_ARIA2_MIRROR must be an HTTPS directory URL without credentials, query or fragment.');
    }
    if (!base.pathname.endsWith('/')) base.pathname += '/';
  }
  return selected.map(engine => {
    const name = `aria2-next-${version}-${engine.suffix}`;
    const official = release + name;
    return { ...engine, name, url: base ? new URL(name, base).href : official, mirrors: base ? [official] : [] };
  });
}

export async function prepareEngine(directory, asset) {
  const target = join(directory, asset.resource);
  const existing = await lstat(target).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (existing) {
    if (!existing.isFile() || !await matchesAsset(target, asset)) {
      throw new Error(`Invalid aria2-next cache: ${target}. Check the file and remove it before retrying.`);
    }
    if (process.platform !== 'win32' && asset.platform !== 'win32' && !(existing.mode & 0o100)) {
      await chmod(target, 0o755);
    }
  } else {
    try {
      console.log(`Downloading ${asset.name} from ${new URL(asset.url).host}`);
      await preparePinnedAsset(target, { ...asset, timeoutSeconds: 900 });
    } catch (error) {
      if (!error.status && error.code !== 'ENOENT') throw error;
      throw new Error(`Cannot prepare ${asset.name}. Check curl, HTTPS_PROXY or VERSADOWN_ARIA2_MIRROR. ${error.message}`);
    }
  }
  console.log(`Verified ${asset.resource} (aria2-next ${version})`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 1 || args[0] !== '--all')) {
      throw new Error('Usage: node scripts/prepare-aria2.mjs [--all]');
    }
    const platform = args.length ? 'all' : process.platform;
    for (const asset of assetsFor(platform, process.arch, process.env.VERSADOWN_ARIA2_MIRROR)) {
      await prepareEngine(binaries, asset);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
