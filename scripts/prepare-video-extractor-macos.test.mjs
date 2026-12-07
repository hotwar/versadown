import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { digestDirectory, macExtractor, matchesMacExtractor } from './prepare-video-extractor-macos.mjs';

async function temporaryDirectory(t) {
  const path = await mkdtemp(join(tmpdir(), 'vd-macos-extractor-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test('macOS packages the pinned universal directory distribution', () => {
  assert.equal(macExtractor.name, 'yt-dlp_macos.zip');
  assert.equal(macExtractor.resource, 'video-macos/yt-dlp-macos');
  assert.match(macExtractor.sha256, /^[a-f0-9]{64}$/);
  assert.match(macExtractor.treeSha256, /^[a-f0-9]{64}$/);
});

test('directory verification includes filenames, nested libraries, added and missing entries', async t => {
  const root = await temporaryDirectory(t);
  await writeFile(join(root, 'yt-dlp'), 'launcher');
  await mkdir(join(root, '_internal'));
  const library = join(root, '_internal', 'Python');
  await writeFile(library, 'python runtime');
  const original = await digestDirectory(root);
  await writeFile(library, 'modified runtime');
  assert.notEqual(await digestDirectory(root), original);
  await writeFile(library, 'python runtime');
  assert.equal(await digestDirectory(root), original);
  await rename(library, library + '.renamed');
  assert.notEqual(await digestDirectory(root), original);
  await rename(library + '.renamed', library);
  await writeFile(join(root, '_internal', 'extra.so'), 'extra');
  assert.notEqual(await digestDirectory(root), original);
  await rm(join(root, '_internal', 'extra.so'));
  assert.equal(await digestDirectory(root), original);
  await rm(library);
  assert.notEqual(await digestDirectory(root), original);
});

test('untrusted, incomplete, or missing directories cannot count as a valid cached environment', async t => {
  const root = await temporaryDirectory(t);
  assert.equal(await matchesMacExtractor(join(root, 'missing')), false);
  await writeFile(join(root, 'yt-dlp'), 'launcher');
  assert.equal(await matchesMacExtractor(root), false);
  assert.equal(await matchesMacExtractor(join(root, 'yt-dlp')), false);
  if (process.platform !== 'win32') {
    await symlink('/usr/bin', join(root, '_internal'));
    await assert.rejects(() => digestDirectory(root), /Unexpected yt-dlp bundle entry/);
  }
});
