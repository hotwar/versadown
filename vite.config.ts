import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';

const desktopCsp: Plugin = {
  name: 'versadown-dev-csp',
  apply: 'serve',
  transformIndexHtml: {
    order: 'post',
    handler(_, { server }) {
      if (!server) return;
      const config = JSON.parse(readFileSync(new URL('./src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
      const policy: Record<string, string> = config.app.security.csp;
      const { host, port } = server.config.server;
      const loopback = host === '127.0.0.1' ? host : 'localhost';
      const refresh = react.preambleCode.replace('__BASE__', server.config.base);
      const digest = createHash('sha256').update(refresh).digest('base64');
      const nonce = randomBytes(16).toString('base64');
      policy['script-src'] += ` 'sha256-${digest}'`;
      policy['style-src'] += ` 'nonce-${nonce}'`;
      policy['connect-src'] += ` ws://${loopback}:${port}`;
      const content = Object.entries(policy).map(([name, sources]) => `${name} ${sources}`).join('; ');
      return [
        { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content }, injectTo: 'head-prepend' },
        { tag: 'meta', attrs: { property: 'csp-nonce', nonce }, injectTo: 'head-prepend' },
      ];
    },
  },
};

export default defineConfig({
  plugins: [react(), desktopCsp],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    globals: true,
    pool: 'forks',
    maxWorkers: 1,
    minWorkers: 1,
    exclude: [
      ...configDefaults.exclude,
      '**/.worktrees/**',
      '**/.tools/**',
      '**/.tmp-*/**',
      '**/.pnpm-store/**',
      // node:test suites, run with `node --test`
      'scripts/**'
    ]
  }
});
