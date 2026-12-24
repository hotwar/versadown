import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { assetsFor, prepareEngine } from './prepare-aria2.mjs';

async function temporaryDirectory(context) {
  const directory = await mkdtemp(join(tmpdir(), 'vd-aria2-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('prepares exactly the engines Tauri bundles on each host', async () => {
  for (const [host, platform, arch] of [
    ['linux', 'linux', 'x64'], ['win32', 'windows', 'x64'],
    ['darwin', 'macos', 'x64'], ['darwin', 'macos', 'arm64'],
  ]) {
    const config = new URL(`../src-tauri/tauri.${platform}.conf.json`, import.meta.url);
    const { bundle } = JSON.parse(await readFile(config, 'utf8'));
    assert.deepEqual(assetsFor(host, arch).map(asset => `binaries/${asset.resource}`), bundle.resources);
  }
  const all = assetsFor('all');
  assert.equal(new Set(all.map(asset => asset.resource)).size, 4);
  assert.throws(() => assetsFor('linux', 'arm64'), /No pinned/);
  assert.throws(() => assetsFor('win32', 'arm64'), /No pinned/);
});

test('a mirror can only change the HTTPS source, never the pin', () => {
  const originals = assetsFor('all');
  const mirrored = assetsFor('all', 'x64', 'https://mirror.example/releases');
  for (const [index, asset] of mirrored.entries()) {
    const original = originals[index];
    assert.equal(asset.url, 'https://mirror.example/releases/' + original.name);
    assert.deepEqual(asset.mirrors, [original.url]);
    assert.equal(asset.sha256, original.sha256);
    assert.equal(asset.size, original.size);
  }
  for (const mirror of ['http://mirror.example', 'file:///tmp', 'https://user@mirror.example',
    'https://mirror.example/?version=1', 'https://mirror.example/#fragment', 'invalid']) {
    assert.throws(() => assetsFor('linux', 'x64', mirror), /VERSADOWN_ARIA2_MIRROR/);
  }
});

const fixture = {
  ...assetsFor('linux', 'x64', 'https://mirror.example')[0],
  size: 3, sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
};

test('rechecks the cache offline and rejects modified files', async context => {
  const directory = await temporaryDirectory(context);
  const target = join(directory, fixture.resource);
  await writeFile(target, 'abc', { mode: 0o644 });
  await prepareEngine(directory, fixture);
  if (process.platform !== 'win32') assert.ok((await stat(target)).mode & 0o100);
  await writeFile(target, 'xyz');
  await assert.rejects(prepareEngine(directory, fixture), /Invalid aria2-next cache/);
});

test('only a transport failure permits fallback to GitHub', { skip: process.platform === 'win32' }, async context => {
  const directory = await temporaryDirectory(context);
  const originalPath = process.env.PATH;
  context.after(() => { process.env.PATH = originalPath; });
  const curl = join(directory, 'curl');
  await writeFile(curl, `#!/bin/sh
while [ "$#" -gt 0 ] && [ "$1" != "--output" ]; do shift; done
[ "$#" -eq 3 ] || exit 2
case "$3" in
  https://mirror.example/*) exit 22 ;;
  https://github.com/*) printf abc > "$2" ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
  process.env.PATH = directory + delimiter + originalPath;
  await prepareEngine(directory, fixture);
  assert.equal(await readFile(join(directory, fixture.resource), 'utf8'), 'abc');

  await writeFile(curl, `#!/bin/sh
while [ "$#" -gt 0 ] && [ "$1" != "--output" ]; do shift; done
[ "$#" -eq 3 ] || exit 2
case "$3" in
  https://mirror.example/*) printf xyz > "$2" ;;
  *) printf abc > "$2" ;;
esac
`);
  const fresh = join(directory, 'fresh');
  await assert.rejects(prepareEngine(fresh, fixture), /Integrity check failed/);
  await assert.rejects(stat(join(fresh, fixture.resource)), { code: 'ENOENT' });
});
