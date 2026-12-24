import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../src-tauri/', import.meta.url));
const config = (name) => JSON.parse(readFileSync(join(root, name), 'utf8'));

test('desktop CSP limits scripts to local assets and remote content to HTTPS images', () => {
  const policy = config('tauri.conf.json').app.security.csp;
  assert.equal(policy['default-src'], "'none'");
  assert.equal(policy['base-uri'], "'none'");
  assert.equal(policy['form-action'], "'none'");
  assert.equal(policy['script-src'], "'self'");
  assert.equal(policy['style-src'], "'self'");
  assert.equal(policy['img-src'], "'self' data: https:");
  assert.equal(policy['connect-src'], "'self' ipc: http://ipc.localhost");
  assert.doesNotMatch(JSON.stringify(policy), /unsafe-|\*|ws:/);
  for (const platform of ['macos', 'windows', 'linux']) {
    assert.equal(config(`tauri.${platform}.conf.json`).app?.security?.csp, undefined);
  }
});

test('Vite authorizes the React preamble, per-page styles and current loopback socket', async context => {
  const { createServer } = await import('vite');
  const { JSDOM } = await import('jsdom');
  const server = await createServer({
    root: join(root, '..'),
    server: {
      middlewareMode: true, hmr: { server: createHttpServer() }, watch: null,
      preTransformRequests: false, host: '127.0.0.1', port: 41327,
    },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  context.after(() => server.close());
  const source = readFileSync(join(root, '../index.html'), 'utf8');
  const render = async () => new JSDOM(await server.transformIndexHtml('/', source)).window.document;
  const page = await render();
  const policy = page.head.firstElementChild;
  assert.equal(policy.httpEquiv, 'Content-Security-Policy');
  const inline = page.querySelectorAll('script:not([src])');
  assert.equal(inline.length, 1);
  const hash = createHash('sha256').update(inline[0].textContent).digest('base64');
  const nonce = page.querySelector('meta[property=csp-nonce]').nonce;
  assert.ok(nonce);
  assert.notEqual(nonce, (await render()).querySelector('meta[property=csp-nonce]').nonce);
  assert.ok(policy.content.includes(`script-src 'self' 'sha256-${hash}'`));
  assert.ok(policy.content.includes(`style-src 'self' 'nonce-${nonce}'`));
  assert.ok(policy.content.includes("connect-src 'self' ipc: http://ipc.localhost ws://127.0.0.1:41327"));
  assert.doesNotMatch(policy.content, /unsafe-|\*/);
});

test('platform bundles include only their own aria2 executable', () => {
  assert.deepEqual(config('tauri.conf.json').bundle.resources ?? [], []);
  assert.deepEqual(config('tauri.windows.conf.json').bundle.resources, [
    'binaries/aria2-next-x86_64-pc-windows-msvc.exe',
  ]);
  assert.deepEqual(config('tauri.linux.conf.json').bundle.resources, [
    'binaries/aria2-next-x86_64-unknown-linux-gnu',
  ]);
  assert.deepEqual(config('tauri.macos.conf.json').bundle.resources, [
    'binaries/aria2-next-aarch64-apple-darwin',
    'binaries/aria2-next-x86_64-apple-darwin',
  ]);
});

test('installers add only host video tools and their notices to existing platform resources', async () => {
  const { installerResources } = await import('./prepare-video-tools.mjs');
  for (const platform of ['linux', 'windows', 'macos']) {
    const ext = platform === 'windows' ? '.exe' : '';
    assert.deepEqual(installerResources(platform), [
      ...config(`tauri.${platform}.conf.json`).bundle.resources,
      platform === 'macos' ? 'binaries/video-macos/yt-dlp-macos' : `binaries/video-${platform}/yt-dlp${ext}`,
      ...['ffmpeg', 'qjs'].map(name => `binaries/video-${platform}/${name}${ext}`),
      'video-tool-notices',
    ]);
  }
});

test('compiled video tool cache requires both the current recipe and intact binary', async t => {
  const { buildIfChanged } = await import('./prepare-video-tools.mjs');
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'vd-tool-cache-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, 'ffmpeg');
  let builds = 0;
  const build = () => writeFileSync(target, `native binary ${++builds}`);
  buildIfChanged(target, 'recipe A', build);
  buildIfChanged(target, 'recipe A', build);
  assert.equal(builds, 1);
  writeFileSync(target, 'corrupt binary');
  buildIfChanged(target, 'recipe A', build);
  assert.equal(builds, 2);
  buildIfChanged(target, 'recipe B', build);
  assert.equal(builds, 3);
});
