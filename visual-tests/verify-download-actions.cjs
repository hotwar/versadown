/**
 * Browser gate against the real App and isolated native-shaped fixture.
 * Requires Playwright on NODE_PATH; uses installed Chrome unless overridden.
 * Run: NODE_PATH=<playwright modules> node visual-tests/verify-download-actions.cjs
 * No user database, download engine, or external network is used.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const artifacts = process.env.VERSADOWN_VISUAL_ARTIFACTS || path.join(__dirname, 'artifacts', 'download-actions');
const configurations = ['silver', 'black'].flatMap(theme => [
  { theme, width: 960, height: 640 }, { theme, width: 1280, height: 800 },
]);
const row = (page, id) => page.locator(`.task-row[data-task-id="${id}"]`);
const child = (page, name) => page.locator('.queue-tree-row').filter({ has: page.locator('.child-name > b').filter({ hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
const menu = page => page.locator('.task-context-menu[role="menu"]');
const clearCalls = page => page.evaluate(() => window.__VD_VISUAL_FIXTURE__.clearCalls());
const calls = (page, command) => page.evaluate(command => window.__VD_VISUAL_FIXTURE__.calls().filter(call => call.command === command), command);
const selection = page => page.locator('.task-row[aria-selected="true"]').evaluateAll(rows => rows.map(row => row.dataset.taskId).sort());

async function waitCall(page, command, count = 1) {
  await page.waitForFunction(({ command, count }) => window.__VD_VISUAL_FIXTURE__.calls().filter(call => call.command === command).length >= count, { command, count });
  return calls(page, command);
}
async function allTab(page) { await page.getByRole('tab', { name: /^全部/ }).click(); }
async function expand(page, name) { await page.getByRole('button', { name: `展开 ${name}`, exact: true }).click(); }
async function more(page, locator) { await locator.locator('.task-more-button').click(); await menu(page).waitFor(); }
async function closeMenu(page) { await page.keyboard.press('Escape'); await menu(page).waitFor({ state: 'hidden' }); }

async function checkIconRows(page) {
  const cells = page.locator('.task-actions, .child-actions');
  for (const cell of await cells.all()) {
    const buttons = cell.locator('button');
    assert.ok(await buttons.count() <= 2, 'row contains at most primary + more');
    for (const button of await buttons.all()) {
      assert.equal((await button.textContent()).trim(), '', 'row controls must have no visible text caption');
      assert.equal(await button.locator('svg').count(), 1, 'row control needs its icon');
      assert.ok(await button.getAttribute('aria-label'), 'icon needs an accessible description');
    }
  }
}
async function checkMenu(page) {
  await page.waitForFunction(() => {
    const menu = document.querySelector('.task-context-menu');
    return menu && getComputedStyle(menu).opacity === '1' && menu.getAnimations().every(animation => animation.playState === 'finished');
  });
  const bounds = await menu(page).boundingBox();
  const viewport = page.viewportSize();
  assert.ok(bounds && bounds.x >= -1 && bounds.y >= -1 && bounds.x + bounds.width <= viewport.width + 1 && bounds.y + bounds.height <= viewport.height + 1, 'menu stays inside viewport');
  for (const item of await menu(page).getByRole('menuitem').all()) {
    assert.ok((await item.textContent()).trim(), 'menu item needs its text');
    assert.equal(await item.locator('svg').count(), 1, 'menu item needs its icon');
  }
}
async function checkHitRegion(page, locator) {
  await locator.scrollIntoViewIfNeeded();
  const geometry = await locator.evaluate(button => {
    const rect = button.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, visible: button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)) };
  });
  const viewport = page.viewportSize();
  assert.ok(geometry.width >= 24 && geometry.height >= 24, `usable icon target: ${JSON.stringify(geometry)}`);
  assert.ok(geometry.visible && geometry.x >= 0 && geometry.x + geometry.width <= viewport.width + 1, `action remains visible at minimum width: ${JSON.stringify(geometry)}`);
}

async function verify(page, configuration) {
  const label = `${configuration.theme}-${configuration.width}x${configuration.height}`;
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${baseUrl}/visual-tests/workspace-v009.html`);
  await row(page, 'visual-http').waitFor();
  await allTab(page);
  await row(page, 'visual-completed').waitFor();
  assert.equal(await page.locator('html').getAttribute('data-theme'), configuration.theme);
  assert.deepEqual(await selection(page), [], 'loading existing tasks does not select them');

  // Single completed selection and select-all derive different safe capabilities.
  await row(page, 'visual-completed').getByRole('checkbox').check();
  const initialToolbar = page.locator('.queue-batch-actions');
  await initialToolbar.getByRole('button', { name: /打开下载目录/ }).waitFor();
  assert.equal(await initialToolbar.getByRole('button', { name: /暂停|继续|重试/ }).count(), 0);
  await page.locator('.queue-select-all input').check();
  assert.equal((await selection(page)).length, 9);
  await initialToolbar.getByRole('button', { name: /^暂停 4$/ }).waitFor();
  await initialToolbar.getByRole('button', { name: /^继续 2$/ }).waitFor();
  await initialToolbar.getByRole('button', { name: /^重试 1$/ }).waitFor();
  await page.locator('.queue-select-all input').uncheck();
  assert.deepEqual(await selection(page), []);

  await expand(page, 'studio-deliverables');
  for (const name of ['影片', '封面', '备选']) await expand(page, name);
  await child(page, 'notes.txt').waitFor();
  assert.equal(await page.locator('.queue-tree').getByText('/fixture/downloads', { exact: false }).count(), 0, 'output directory must not appear in resource tree');
  await checkIconRows(page);
  await checkHitRegion(page, child(page, 'studio-cut.mp4').locator('.task-quick-action'));
  assert.equal(await child(page, 'studio-cut.mp4').locator('.task-quick-action').getAttribute('title'), '暂停此文件下载');
  assert.equal(await child(page, 'alternate-cut.mp4').locator('.task-quick-action').getAttribute('title'), '继续此文件');

  // A mixed BT directory resolves eligible file indices per action.
  await more(page, child(page, '影片'));
  await page.mouse.move(190, 60);
  await checkMenu(page);
  await page.locator('[role="tooltip"]').waitFor({ state: 'hidden' });
  assert.equal(await menu(page).getByRole('menuitem', { name: /^暂停 1$/ }).count(), 1);
  assert.equal(await menu(page).getByRole('menuitem', { name: /^继续 1$/ }).count(), 1);
  await page.screenshot({ path: path.join(artifacts, `${label}-bt-menu.png`) });
  await clearCalls(page);
  await menu(page).getByRole('menuitem', { name: /^继续 1$/ }).click();
  assert.deepEqual((await waitCall(page, 'control_download_files'))[0].args, { taskId: 'visual-bt', indices: [2], action: 'resume' });
  await child(page, 'alternate-cut.mp4').getByRole('button', { name: /^暂停 / }).waitFor();
  assert.deepEqual(await selection(page), [], 'directory/file actions do not select roots');

  // Restore mixed state through the real event channel, then pause only index 1.
  await page.evaluate(() => {
    const fixture = window.__VD_VISUAL_FIXTURE__;
    const task = fixture.snapshot().find(task => task.id === 'visual-bt');
    fixture.patchTask(task.id, { files: task.files.map(file => file.index === 2 ? { ...file, intent: 'paused', selected: false } : file) });
  });
  await child(page, 'alternate-cut.mp4').getByRole('button', { name: /^继续 / }).waitFor();
  await more(page, child(page, '影片'));
  await clearCalls(page);
  await menu(page).getByRole('menuitem', { name: /^暂停 1$/ }).click();
  assert.deepEqual((await waitCall(page, 'control_download_files'))[0].args, { taskId: 'visual-bt', indices: [1], action: 'pause' });

  await more(page, child(page, '影片'));
  await clearCalls(page);
  await menu(page).getByRole('menuitem', { name: /^不下载 2$/ }).click();
  assert.deepEqual((await waitCall(page, 'control_download_files'))[0].args, { taskId: 'visual-bt', indices: [1, 2], action: 'exclude' });
  await child(page, 'studio-cut.mp4').getByRole('button', { name: /^继续 / }).waitFor();

  // Completed file opener uses engine index, never a guessed output path.
  await clearCalls(page);
  await child(page, 'cover.png').locator('.task-quick-action').click();
  assert.deepEqual((await waitCall(page, 'open_task_file'))[0].args, { taskId: 'visual-bt', fileIndices: [3] });
  await more(page, child(page, 'notes.txt'));
  await clearCalls(page);
  await menu(page).getByRole('menuitem', { name: /^继续$/ }).click();
  assert.deepEqual((await waitCall(page, 'control_download_files'))[0].args, { taskId: 'visual-bt', indices: [4], action: 'resume' });
  await page.getByRole('button', { name: '收起 studio-deliverables', exact: true }).click();

  // Persisted cloud children have their own task IDs; directory scope is eligible leaves.
  await expand(page, '设计调研资料');
  await expand(page, '文档');
  await more(page, child(page, '文档'));
  await clearCalls(page);
  await menu(page).getByRole('menuitem', { name: /^暂停 1$/ }).click();
  assert.deepEqual((await waitCall(page, 'task_action'))[0].args, { taskId: 'visual-cloud-file', action: 'pause' });
  await child(page, '产品说明.pdf').getByRole('button', { name: /^继续 / }).waitFor();
  await checkIconRows(page);
  await page.getByRole('button', { name: '收起 设计调研资料', exact: true }).click();

  // Mixed selection exposes only applicable actions and preserves selection on execution.
  for (const id of ['visual-http', 'visual-paused', 'visual-completed']) await row(page, id).getByRole('checkbox').check();
  const expectedSelection = ['visual-completed', 'visual-http', 'visual-paused'];
  assert.deepEqual(await selection(page), expectedSelection);
  const toolbar = page.locator('.queue-batch-actions');
  await toolbar.getByRole('button', { name: /^暂停 1$/ }).waitFor();
  await toolbar.getByRole('button', { name: /^继续 1$/ }).waitFor();
  assert.equal(await toolbar.getByRole('button', { name: /打开|播放|^取消(?:下载|任务| \d|$)/ }).count(), 0, 'heterogeneous toolbar does not offer ambiguous open/cancel');
  await checkHitRegion(page, toolbar.getByRole('button', { name: /^暂停 1$/ }));
  await page.screenshot({ path: path.join(artifacts, `${label}-mixed-toolbar.png`) });

  // A single-row more menu never inherits the broader selected set.
  await more(page, row(page, 'visual-http'));
  await clearCalls(page);
  await menu(page).getByRole('menuitem', { name: /^暂停$/ }).click();
  assert.deepEqual((await waitCall(page, 'task_action')).map(call => call.args), [{ taskId: 'visual-http', action: 'pause' }]);
  assert.deepEqual(await selection(page), expectedSelection);
  await page.evaluate(() => window.__VD_VISUAL_FIXTURE__.patchTask('visual-http', { status: 'downloading' }));
  await toolbar.getByRole('button', { name: /^暂停 1$/ }).waitFor();
  await clearCalls(page);
  await toolbar.getByRole('button', { name: /^暂停 1$/ }).click();
  assert.deepEqual((await waitCall(page, 'task_action')).map(call => call.args), [{ taskId: 'visual-http', action: 'pause' }]);
  assert.deepEqual(await selection(page), expectedSelection);

  // An open menu follows current event state instead of stale captured row data.
  await page.evaluate(() => window.__VD_VISUAL_FIXTURE__.patchTask('visual-http', { status: 'downloading' }));
  await row(page, 'visual-http').getByRole('button', { name: /^暂停 / }).waitFor();
  await more(page, row(page, 'visual-http'));
  await menu(page).getByRole('menuitem', { name: /^暂停$/ }).waitFor();
  await page.evaluate(() => window.__VD_VISUAL_FIXTURE__.patchTask('visual-http', { status: 'paused' }));
  await menu(page).getByRole('menuitem', { name: /^继续$/ }).waitFor();
  assert.equal(await menu(page).getByRole('menuitem', { name: /^暂停$/ }).count(), 0);
  await checkMenu(page);
  await closeMenu(page);
  await toolbar.getByRole('button', { name: /取消选择/ }).click();

  // Each classification uses the same icon-only row controls, including completed media children.
  for (const [tabName, id] of [['下载中', 'visual-ftp'], ['已完成', 'visual-video'], ['失败', 'visual-failed']]) {
    await page.getByRole('tab', { name: new RegExp(`^${tabName}`) }).click();
    await row(page, id).waitFor();
    if (id === 'visual-video') {
      await expand(page, '课程视频合集');
      await child(page, 'lesson-one.mp4').waitFor();
      await checkHitRegion(page, child(page, 'lesson-one.mp4').locator('.task-quick-action'));
    }
    await checkIconRows(page);
    await more(page, row(page, id));
    await checkMenu(page);
    await closeMenu(page);
  }
  assert.deepEqual(errors, [], 'no uncaught application errors');
  console.log(`PASS ${label}: native-shaped scopes, icon rows, menu updates, mixed selection, classifications, viewport`);
}

let server;
let browser;
let baseUrl;
(async () => {
  const { createServer } = await import('vite');
  await fs.mkdir(artifacts, { recursive: true });
  server = await createServer({ root, configFile: path.join(root, 'vite.config.ts'), server: { host: '127.0.0.1', port: 0, strictPort: false } });
  await server.listen();
  baseUrl = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ channel: process.env.VERSADOWN_BROWSER_CHANNEL || 'chrome', headless: true });
  for (const configuration of configurations) {
    const context = await browser.newContext({ viewport: { width: configuration.width, height: configuration.height }, reducedMotion: 'reduce' });
    await context.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await context.addInitScript(theme => {
      localStorage.setItem('theme-mode', theme);
      localStorage.setItem('versadown-locale-preference', 'zh-CN');
      localStorage.setItem('versadown.onboarding.v009.dismissed', 'true');
    }, configuration.theme);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    try { await verify(page, configuration); }
    catch (error) {
      await page.screenshot({ path: path.join(artifacts, `${configuration.theme}-${configuration.width}-failure.png`) }).catch(() => {});
      await fs.writeFile(path.join(artifacts, 'failure.txt'), `${error.stack}\n\n${await page.locator('body').innerText()}`);
      throw error;
    } finally { await context.close(); }
  }
  console.log(`Screenshots: ${artifacts}`);
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await browser?.close(); await server?.close();
});
