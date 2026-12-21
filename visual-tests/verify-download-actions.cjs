/**
 * V019 workspace smoke test. Real React app with isolated Tauri-shaped responses.
 * NODE_PATH=<directory containing Playwright> node visual-tests/verify-download-actions.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const artifacts = process.env.VERSADOWN_VISUAL_ARTIFACTS || path.join(__dirname, 'artifacts', 'v019');
const row = (page, id) => page.locator(`.task-row[data-task-id="${id}"]`);
const callArgs = (page, command) => page.evaluate(command =>
  window.__VD_VISUAL_FIXTURE__.calls().filter(call => call.command === command).map(call => call.args), command);
const selection = page => page.locator('.task-row[aria-selected="true"]').evaluateAll(rows => rows.map(row => row.dataset.taskId).sort());
const prototypes = [
  { theme: 'silver', width: 960 }, { theme: 'black', width: 960 },
  { theme: 'silver', width: 1100 }, { theme: 'black', width: 1100 },
];

async function geometry(locator) {
  const box = await locator.boundingBox();
  assert.ok(box, 'element is rendered');
  return box;
}

async function verifyDrag(page, handle, target, previewSelector, verifyPreview) {
  const start = await geometry(handle);
  const drop = await geometry(target);
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  try {
    await page.mouse.move(drop.x + 12, drop.y + 5, { steps: 6 });
    const preview = page.locator(previewSelector);
    await preview.waitFor();
    await verifyPreview(preview);
  } finally {
    await page.mouse.up();
  }
  await page.locator(previewSelector).waitFor({ state: 'detached' });
}

async function assertSquare(locator) {
  assert.equal(await locator.evaluate(element => getComputedStyle(element).borderRadius), '0px');
}

async function assertLucideIcons(page) {
  const icons = await page.locator('svg:not(.vd-brand-mark):visible').evaluateAll(elements => elements.map(element => {
    const style = getComputedStyle(element);
    return {
      control: element.closest('[aria-label]')?.getAttribute('aria-label'),
      standard: element.classList.contains('vd-icon') && element.getAttribute('viewBox') === '0 0 24 24',
      width: style.width,
      height: style.height,
      fill: style.fill,
      strokeWidth: style.strokeWidth,
      cap: style.strokeLinecap,
      join: style.strokeLinejoin,
    };
  }));
  assert.ok(icons.length > 0, 'the current view renders functional icons');
  assert.deepEqual(icons.filter(icon => !icon.standard || icon.width !== icon.height || icon.fill !== 'none' ||
    icon.strokeWidth !== '2px' || icon.cap !== 'round' || icon.join !== 'round'), []);
}

const headerAppearance = header => header.evaluate(element => [...element.children].map(cell => {
  const style = getComputedStyle(cell.querySelector('button') ?? cell);
  const padding = getComputedStyle(cell).paddingInlineStart;
  return [style.fontSize, style.fontWeight, style.lineHeight, style.color, padding];
}));
const rowAppearance = row => row.evaluate(element => {
  const style = getComputedStyle(element);
  return [style.backgroundColor, style.borderBottomColor, style.borderRadius];
});

async function columnWidths(row) {
  return row.evaluate(node => [...node.children].map(cell => cell.getBoundingClientRect().width));
}

async function verifyResizableColumns(page, header, sampleRow, sizeValue, actions) {
  const original = await columnWidths(header);
  const [name, size] = await header.getByRole('separator').all();
  assert.equal(await name.getAttribute('aria-valuenow'), '40');
  const total = original.reduce((sum, width) => sum + width, 0);
  assert.ok(Math.abs(original[1] / total - .20) < .01);
  assert.ok(Math.abs(original[2] / total - .40) < .01);
  assert.deepEqual(await columnWidths(sampleRow), original);
  const handle = await geometry(name);
  const sizeLabel = await geometry(header.locator(':scope > :nth-child(2) button'));
  const sizeTextLeft = await sizeValue.evaluate(value => value.getBoundingClientRect().left);
  assert.ok(sizeLabel.x - (handle.x + handle.width / 2) >= 7, 'the divider leaves space before the size label');
  assert.ok(Math.abs(sizeTextLeft - sizeLabel.x) < 1, 'the size value aligns with its header');
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 32, y + 16, { steps: 4 });
  await page.mouse.up();
  const resized = await columnWidths(header);
  assert.ok(resized[0] - original[0] >= 31, 'name can expand even when the size column reaches its minimum');
  assert.deepEqual(await columnWidths(sampleRow), resized);
  assert.equal(await page.locator('.task-drag-preview, .cloud-provider-drag-preview').count(), 0);
  await page.mouse.move(x + 100, y + 16, { steps: 2 });
  assert.deepEqual(await columnWidths(header), resized, 'the drag ends when the pointer is released');
  await size.press('ArrowRight');
  const widerSize = await columnWidths(header);
  assert.ok(widerSize[1] > resized[1] && widerSize[2] < resized[2]);
  await size.press('ArrowLeft');
  const narrowed = await columnWidths(header);
  assert.ok(narrowed[1] >= 132 && narrowed[2] >= 176);

  await page.mouse.move(3, 3);
  assert.ok(await sizeValue.evaluate(value => value.scrollWidth <= value.clientWidth + 1 &&
    value.getBoundingClientRect().right <= value.parentElement.getBoundingClientRect().right + 1));
  await sampleRow.hover();
  const sizeCell = await geometry(sizeValue.locator('..'));
  for (const button of await actions.getByRole('button').all()) {
    const bounds = await geometry(button);
    assert.ok(bounds.x >= sizeCell.x && bounds.x + bounds.width <= sizeCell.x + sizeCell.width);
  }

  await name.dblclick();
  assert.deepEqual(await columnWidths(header), original);
}

async function sampleVerticalColors(page, x, top, bottom) {
  const strip = await page.screenshot({ clip: { x, y: top, width: 1, height: bottom - top + 1 } });
  return page.evaluate(async (dataUrl) => {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const pixel = y => Array.from(context.getImageData(0, y, 1, 1).data);
    return [pixel(0), pixel(image.height - 1)];
  }, `data:image/png;base64,${strip.toString('base64')}`);
}

async function assertContinuousWorkspaceSurface(page) {
  const header = await geometry(page.locator('.workspace-header'));
  const x = Math.floor(header.x + header.width * 0.65);
  const seam = Math.floor(header.y + header.height);
  const [above, below] = await sampleVerticalColors(page, x, seam - 5, seam + 5);
  assert.deepEqual(above, below, 'the window-control strip and right-hand content share one surface');
}

async function assertSidebarTopLight(page) {
  const sidebar = await geometry(page.locator('.workspace-sidebar'));
  const brand = await geometry(page.locator('.workspace-sidebar .brand'));
  const window = await geometry(page.locator('.v009-workspace'));
  const x = Math.floor(sidebar.x + Math.min(window.width * 0.10, sidebar.width - 10));
  const [above, below] = await sampleVerticalColors(page, x, Math.floor(brand.y - 4), Math.floor(brand.y + brand.height - 2));
  const brightness = color => color[0] + color[1] + color[2];
  assert.ok(brightness(above) > brightness(below), 'the reflection above the sidebar wordmark is visible');
}

async function verifyWinterScene(page, width) {
  const shell = page.locator('.app-shell');
  const sky = page.locator('.vd-winter-sky');
  const side = page.locator('.vd-side-flurries');
  const lamps = page.locator('.vd-lamp');
  const settings = page.getByRole('button', { name: '设置', exact: true });
  const palette = page.getByRole('radio', { name: '羊年瑞雪' });
  const buttons = await geometry(page.locator('.workspace-top-actions'));
  await palette.click();
  await sky.waitFor();
  await page.mouse.move(3, 3);
  assert.equal(await palette.getAttribute('aria-checked'), 'true');
  assert.equal(await page.locator('.vd-blossoms').isVisible(), false);
  assert.equal(await shell.getAttribute('data-snow-running'), null);
  assert.equal(await page.locator('.vd-winter-eyes').evaluate(e => getComputedStyle(e).animationPlayState), 'paused');
  await page.screenshot({ path: path.join(artifacts, `snow-${width}-settings.png`) });
  await page.getByRole('button', { name: '收起设置' }).click();
  await page.getByRole('button', { name: '下载任务', exact: true }).click();
  await page.mouse.move(3, 3);
  assert.deepEqual(await geometry(page.locator('.workspace-top-actions')), buttons);
  assert.deepEqual(await geometry(sky), { x: 170, y: 0, width: width - 170, height: 104 });
  assert.equal((await geometry(side)).height, 640);
  assert.equal((await geometry(page.locator('.vd-wool'))).height, 148);
  assert.equal(await lamps.count(), 2);
  assert.equal(await page.locator('.vd-blossoms').isVisible(), true);
  for (const layer of [side, sky.locator('canvas')]) {
    assert.ok(await layer.evaluate(canvas => getComputedStyle(canvas).pointerEvents === 'none' &&
      canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some(value => value > 0)));
  }
  await page.screenshot({ path: path.join(artifacts, `snow-${width}-queue.png`) });
  const sheep = page.getByRole('button', { name: '小羊送祝福' });
  const body = sheep.locator('.vd-sheep-body');
  const greeting = page.locator('.vd-sheep-wish');
  const face = await geometry(sheep.locator('.vd-winter-eyes'));
  const clickSheep = () => page.mouse.click(face.x + face.width / 2, face.y + face.height / 2);
  await clickSheep();
  assert.equal(await greeting.textContent(), '咩～喜气洋洋！');
  assert.equal(await body.evaluate(e => e.getAnimations().length), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('.app-shell[data-snow-running]').waitFor();
  assert.equal(await lamps.first().evaluate(e => getComputedStyle(e).animationPlayState), 'running');
  await clickSheep();
  assert.equal(await greeting.textContent(), '羊年大吉！');
  assert.equal(await body.evaluate(e => e.getAnimations().length), 1);
  const bubble = await geometry(greeting);
  assert.ok(bubble.y + bubble.height < face.y && bubble.x >= 0 && bubble.x + bubble.width < 170);
  await page.screenshot({ path: path.join(artifacts, `snow-${width}-wish.png`) });
  const initial = await side.evaluate(canvas => canvas.toDataURL());
  await page.waitForFunction(frame => document.querySelector('.vd-side-flurries').toDataURL() !== frame, initial);
  await page.evaluate(() => window.__VD_VISUAL_FIXTURE__.setManagerVisible(false));
  assert.equal(await shell.getAttribute('data-snow-running'), null);
  assert.equal(await lamps.first().evaluate(e => getComputedStyle(e).animationPlayState), 'paused');
  await page.evaluate(() => window.__VD_VISUAL_FIXTURE__.setManagerVisible(true));
  await page.locator('.app-shell[data-snow-running]').waitFor();
  await page.getByRole('button', { name: '我的网盘', exact: true }).click();
  assert.equal(await page.locator('.vd-blossoms').isVisible(), true);
  await page.getByRole('button', { name: '关于', exact: true }).click();
  assert.equal(await page.locator('.vd-blossoms').isVisible(), false);
  await settings.click();
  await page.locator('[data-theme-value="silver"]').click();
  await sky.waitFor({ state: 'detached' });
  assert.equal(await side.count(), 0);
  assert.equal(await shell.getAttribute('data-snow-running'), null);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  console.log(`PASS snow ${width}×640 · artwork, motion preferences, navigation and cleanup`);
}

async function verify(page, url, { theme, width }) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url + '/visual-tests/workspace-v009.html');
  await row(page, 'visual-bt').waitFor();
  await assertLucideIcons(page);
  assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
  assert.deepEqual(await page.getByRole('columnheader').allTextContents(), ['名称', '大小', '状态']);
  assert.deepEqual(await selection(page), []);
  const brand = await geometry(page.getByRole('img', { name: 'VersaDown' }));
  assert.deepEqual([brand.width, brand.height], [108, 25]);
  assert.equal((await geometry(page.locator('.workspace-header'))).height, 40);
  await assertContinuousWorkspaceSurface(page);
  await assertSidebarTopLight(page);
  const topActions = await geometry(page.locator('.workspace-top-actions'));
  assert.ok(topActions.y > 40 && topActions.x + topActions.width <= width);
  const bulkControls = [
    page.getByRole('button', { name: '开始任务', exact: true }),
    page.getByRole('button', { name: '暂停任务', exact: true }),
  ];
  for (const button of bulkControls) {
    assert.equal(await button.isDisabled(), true);
    assert.equal(await button.evaluate(element => {
      const style = getComputedStyle(element);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d');
      const rgb = color => {
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
      };
      const background = rgb(style.backgroundColor);
      const distance = color => Math.hypot(...rgb(color).map((channel, index) => channel - background[index]));
      return distance(style.color) < distance(style.getPropertyValue('--vd-muted').trim()) * .65;
    }), true);
  }

  const bt = row(page, 'visual-bt');
  assert.equal(await bt.getByRole('cell').count(), 3);
  const nameWidth = (await geometry(bt.locator('.task-name'))).width;
  assert.ok(Math.abs(nameWidth / (await geometry(bt)).width - .40) < .01);
  const longName = '跨平台交付清单'.repeat(12) + '.zip';
  await page.evaluate(name => window.__VD_VISUAL_FIXTURE__.patchTask('visual-http', { name }), longName);
  const longTitle = row(page, 'visual-http').getByTitle(longName);
  assert.ok(await longTitle.evaluate(button => button.scrollWidth > button.clientWidth && getComputedStyle(button).textOverflow === 'ellipsis'));
  assert.deepEqual(await bt.locator('.progress-track, .progress-track > i').evaluateAll(elements =>
    elements.map(element => getComputedStyle(element).borderRadius)), ['0px', '0px']);
  const tasks = page.locator('.queue-area .task-row');
  await assertSquare(page.locator('.download-queue'));
  const readTaskOrder = () => tasks.evaluateAll(rows => rows.map(row => row.dataset.taskId));
  const taskOrder = await readTaskOrder();
  const queueHeader = page.locator('.queue-heading');
  const queueSample = row(page, 'visual-http');
  await verifyResizableColumns(page, queueHeader, queueSample, queueSample.locator('.task-size-value'), queueSample.locator('.task-actions'));
  await page.mouse.move(3, 3);
  const queueViewport = page.locator('.queue-area');
  const queueViewportLayout = await geometry(queueViewport);
  const queueHeaderAppearance = await headerAppearance(queueHeader);
  assert.deepEqual(queueHeaderAppearance.map(style => style.slice(0, 2)), [['11px', '400'], ['11px', '400'], ['11px', '400']]);
  await queueViewport.evaluate(element => { element.scrollTop = 72; });
  assert.ok(await queueViewport.evaluate(element => element.scrollTop > 0));
  assert.equal((await geometry(queueHeader)).y, queueViewportLayout.y);
  await queueViewport.evaluate(element => { element.scrollTop = 0; });
  const queueLayout = await Promise.all([
    geometry(page.locator('.download-tabs')), geometry(page.locator('.queue-selection')),
    geometry(queueHeader), geometry(tasks.first()),
  ]);
  const layout = locator => locator.evaluate(element => [...element.children].map(cell => cell.getBoundingClientRect().width));
  const sourceLayout = await layout(tasks.nth(2));
  await verifyDrag(page, tasks.nth(2).locator('.kind-icon'), tasks.first(), '.task-drag-preview', async preview => {
    const draggedRow = preview.locator('.task-row.selected');
    await assertSquare(preview);
    await assertSquare(draggedRow);
    const previewStyle = await preview.evaluate(element => {
      const style = getComputedStyle(element);
      return { transform: style.transform, background: style.backgroundColor };
    });
    assert.equal(previewStyle.transform, 'none');
    assert.notEqual(previewStyle.background, 'rgba(0, 0, 0, 0)');
    assert.deepEqual(await draggedRow.evaluate(element => {
      const edge = getComputedStyle(element, '::after');
      return [edge.borderBottomStyle, edge.borderBottomLeftRadius, edge.borderBottomRightRadius];
    }), ['solid', '0px', '0px']);
    assert.deepEqual(await layout(draggedRow), sourceLayout);
    await page.screenshot({ path: path.join(artifacts, `${theme}-${width}-task-drag.png`) });
  });
  assert.equal((await readTaskOrder())[0], taskOrder[2]);
  const dragHandle = tasks.first().locator('.kind-icon');
  const handle = await geometry(dragHandle);
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(90, 170, { steps: 4 });
  const taskPreview = page.locator('.task-drag-preview');
  await taskPreview.waitFor();
  await page.mouse.up();
  await taskPreview.waitFor({ state: 'detached' });
  assert.equal((await readTaskOrder())[0], taskOrder[2]);

  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + 22, { steps: 3 });
  await taskPreview.waitFor();
  await page.getByRole('button', { name: '我的网盘', exact: true }).evaluate(button => button.click());
  await taskPreview.waitFor({ state: 'detached' });
  await page.mouse.up();
  await page.getByRole('button', { name: '下载任务', exact: true }).click();
  await bt.waitFor();

  const transfer = row(page, 'visual-http');
  const transferState = transfer.locator('.task-state');
  const transferLayout = () => Promise.all([
    geometry(transferState), geometry(transfer.getByRole('progressbar')),
  ]);
  await transfer.locator('.task-status-extra').waitFor();
  await page.evaluate(() => window.__VD_VISUAL_FIXTURE__.patchTask('visual-http', { eta_seconds: 512 }));
  await page.waitForFunction(() => document.querySelector('.task-row[data-task-id="visual-http"] .task-state')?.title.includes('剩余'));
  assert.equal(await transfer.locator('.progress-number').textContent(), '68%');
  assert.ok(await transfer.locator('.task-status-cell').evaluate(cell =>
    [...cell.querySelectorAll('.task-state, .progress-number, .task-status-extra')].every(value => value.scrollWidth <= value.clientWidth + 1)));
  const downloadingLayout = await transferLayout();
  for (const [action, label] of [['暂停', '已暂停'], ['继续', '下载中']]) {
    await transfer.locator('.kind-icon').hover();
    await transfer.getByRole('button', { name: new RegExp(`^${action} `) }).click();
    await transferState.filter({ hasText: new RegExp(`^${label}$`) }).waitFor();
    await transfer.locator('.task-status-extra').waitFor({ state: action === '暂停' ? 'hidden' : 'visible' });
    assert.deepEqual(await transferLayout(), downloadingLayout, `${label} keeps the same status and progress positions`);
  }

  const quick = bt.locator('.task-quick-action');
  assert.equal(await bt.locator('.task-actions').evaluate(node => getComputedStyle(node).opacity), '0');
  await bt.hover();
  assert.equal(await bt.locator('.task-actions').evaluate(node => getComputedStyle(node).opacity), '1');
  const queueHoverAppearance = await rowAppearance(bt);
  assert.equal(await quick.locator('svg').count(), 1);
  await bt.locator('.task-more-button').click();
  await page.getByRole('menu').getByRole('menuitem', { name: /详情/ }).waitFor();
  await assertLucideIcons(page);
  await page.keyboard.press('Escape');
  await bt.locator('.kind-icon').click();
  await row(page, 'visual-paused').locator('.kind-icon').click({ modifiers: [process.platform === "darwin" ? "Meta" : "Control"] });
  assert.deepEqual(await selection(page), ['visual-bt', 'visual-paused']);
  for (const button of bulkControls) assert.equal(await button.isEnabled(), true);
  await assertSquare(bt);
  await assertSquare(row(page, 'visual-paused'));
  const queueSelectionAppearance = await rowAppearance(bt);
  await bt.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  assert.deepEqual(await bt.evaluate(element => {
    const edge = getComputedStyle(element, '::after');
    return [getComputedStyle(element).outlineStyle, edge.borderBottomStyle, edge.borderBottomLeftRadius, edge.borderBottomRightRadius];
  }), ['none', 'solid', '0px', '0px']);
  assert.notEqual(await bt.evaluate(node => getComputedStyle(node).backgroundColor),
    await row(page, 'visual-http').evaluate(node => getComputedStyle(node).backgroundColor));
  await page.getByRole('button', { name: '取消选择' }).click();
  await page.mouse.move(2, 2);
  await page.screenshot({ path: path.join(artifacts, `${theme}-${width}-queue.png`) });

  await bt.getByRole('button', { name: 'studio-deliverables', exact: true }).click();
  const detail = page.getByRole('dialog', { name: '任务详情' });
  await detail.waitFor();
  await assertLucideIcons(page);
  const closeDetail = detail.getByRole('button', { name: '关闭任务详情' });
  const closeHelp = page.getByRole('tooltip').filter({ hasText: '关闭任务详情' });
  assert.equal(await detail.evaluate(element => document.activeElement === element), true);
  assert.equal(await closeHelp.count(), 0);
  await closeDetail.hover();
  await closeHelp.waitFor();
  await detail.getByRole('heading', { name: '任务详情' }).hover();
  await closeHelp.waitFor({ state: 'hidden' });
  const drawer = await geometry(detail);
  assert.equal(drawer.width, 440);
  assert.equal(drawer.x, width - 440);
  const footer = await geometry(detail.locator('.vd-dialog-footer'));
  assert.ok(Math.abs(footer.y + footer.height - 640) <= 1);
  assert.equal(await detail.getByRole('checkbox', { name: '封面/cover.png' }).isDisabled(), true);
  await page.screenshot({ path: path.join(artifacts, `${theme}-${width}-drawer.png`) });
  await detail.getByRole('checkbox', { name: '影片/studio-cut.mp4' }).uncheck();
  await detail.getByRole('checkbox', { name: '备选/notes.txt' }).check();
  await detail.getByRole('button', { name: '应用' }).click();
  await detail.waitFor({ state: 'hidden' });
  assert.deepEqual(await callArgs(page, 'control_download_files'), [
    { taskId: 'visual-bt', indices: [1], action: 'exclude' },
    { taskId: 'visual-bt', indices: [4], action: 'resume' },
  ]);

  await page.getByRole('button', { name: '新建下载', exact: true }).click();
  const composer = page.getByRole('dialog', { name: '新建下载' });
  const text = composer.getByRole('textbox', { name: '下载内容' });
  await text.fill('https://example.test/ordinary.zip\nhttps://example.test/protected/article.zip');
  const selectAll = composer.getByRole('checkbox', { name: '全选可下载项' });
  const ordinary = composer.getByRole('checkbox', { name: '选择 https://example.test/ordinary.zip' });
  await ordinary.waitFor();
  await assertLucideIcons(page);
  const location = composer.getByRole('textbox', { name: '保存位置' });
  await composer.getByRole('combobox', { name: '下载位置选项' }).click();
  const composerFolders = page.getByRole('listbox', { name: '下载位置选项' });
  for (const name of ['下载', '文档', '桌面']) await composerFolders.getByRole('option', { name, exact: true }).waitFor();
  assert.equal(await composerFolders.getByRole('option', { name: '默认下载位置', exact: true }).count(), 0);
  await composerFolders.getByRole('option', { name: '桌面', exact: true }).click();
  assert.equal(await location.inputValue(), '/fixture/desktop');
  await composer.getByRole('button', { name: '选择目录' }).click();
  await page.waitForFunction(() => document.querySelector('.composer-destination input')?.value === '/fixture/chosen');
  await selectAll.uncheck();
  const code = composer.getByLabel(/article.zip访问码/);
  await code.fill('test');
  await composer.getByRole('button', { name: '验证' }).click();
  const protectedItem = composer.getByRole('checkbox', { name: '选择 https://example.test/protected/article.zip' });
  await protectedItem.check();
  assert.equal(await ordinary.isChecked(), false);
  assert.equal(await location.inputValue(), '/fixture/chosen');
  const start = composer.getByRole('button', { name: '开始下载', exact: true });
  const controls = await Promise.all([geometry(location), geometry(composer.getByRole('button', { name: '选择目录' })),
    geometry(composer.getByRole('button', { name: '取消', exact: true })), geometry(start)]);
  assert.ok(Math.max(...controls.map(box => box.y)) - Math.min(...controls.map(box => box.y)) <= 4);
  await page.screenshot({ path: path.join(artifacts, `${theme}-${width}-composer.png`) });
  await start.click();
  await page.waitForFunction(() => window.__VD_VISUAL_FIXTURE__.calls().some(call => call.command === 'confirm_download_command'));
  assert.deepEqual((await callArgs(page, 'confirm_download_command'))[0],
    { taskId: 'https://example.test/protected/article.zip', selectedIds: ['visual-resource'], destinationDirectory: '/fixture/chosen' });
  await ordinary.check();
  await composer.getByRole('button', { name: '下载选项' }).click();
  const privateMenu = page.getByRole('menu', { name: '下载选项' });
  assert.deepEqual(await privateMenu.getByRole('menuitem').allTextContents(), ['隐私下载']);
  await privateMenu.getByRole('menuitem', { name: '隐私下载' }).click();
  await composer.waitFor({ state: 'hidden' });
  assert.deepEqual((await callArgs(page, 'confirm_download_command'))[1],
    { taskId: 'https://example.test/ordinary.zip', selectedIds: ['visual-resource'], destinationDirectory: '/fixture/chosen', privateDownload: true });
  assert.equal(await page.getByText('ordinary.zip', { exact: true }).count(), 0);

  await page.getByRole('button', { name: '我的网盘', exact: true }).click();
  const accounts = page.getByRole('table', { name: /网盘账号/ });
  await accounts.waitFor();
  await assertContinuousWorkspaceSurface(page);
  await assertLucideIcons(page);
  assert.deepEqual(await accounts.getByRole('columnheader').allTextContents(), ['服务商', '大小', '账号信息']);
  const overview = page.getByRole('region', { name: '网盘管理' });
  const overviewRows = overview.locator('.vd-cloud-account-title, .vd-cloud-account-toolbar, .vd-cloud-account-columns');
  assert.deepEqual(await overviewRows.evaluateAll(rows => rows.map(row => getComputedStyle(row).borderBottomWidth)), ['1px', '1px', '1px']);
  assert.deepEqual(await geometry(overview.locator('.vd-cloud-account-title')), queueLayout[0]);
  assert.deepEqual(await geometry(overview.locator('.vd-cloud-account-toolbar')), queueLayout[1]);
  assert.equal(await overview.getByRole('button', { name: '刷新所有网盘状态' }).isEnabled(), true);
  assert.deepEqual(await geometry(accounts.locator('.vd-cloud-account-columns')), queueLayout[2]);
  assert.deepEqual(await headerAppearance(accounts.locator('.vd-cloud-account-columns')), queueHeaderAppearance);
  const providers = accounts.locator('[data-cloud-provider]');
  assert.deepEqual(await geometry(providers.first()), queueLayout[3]);
  const readProviderOrder = () => providers.evaluateAll(rows => rows.map(row => row.dataset.cloudProvider));
  const providerOrder = await readProviderOrder();
  const columnWidths = locator => locator.evaluate(element => [...element.children].map(cell => cell.offsetWidth));
  const providerColumns = await columnWidths(providers.nth(2));
  await verifyDrag(page, providers.nth(2).locator('.vd-cloud-reorder'), providers.first(), '.cloud-provider-drag-preview', async preview => {
    assert.equal(await preview.evaluate(element => {
      const style = getComputedStyle(element);
      const transform = new DOMMatrix(style.transform);
      return style.display === 'grid' && transform.b > 0 && style.boxShadow !== 'none' && style.backgroundColor !== 'rgba(0, 0, 0, 0)';
    }), true);
    assert.deepEqual(await columnWidths(preview), providerColumns);
    await page.screenshot({ path: path.join(artifacts, `${theme}-${width}-provider-drag.png`) });
  });
  assert.equal((await readProviderOrder())[0], providerOrder[2]);
  const account = accounts.locator('[data-cloud-provider="quark"]');
  await account.hover();
  const actions = account.locator('.vd-cloud-account-actions').getByRole('button');
  assert.deepEqual(await actions.evaluateAll(buttons => buttons.map(button => button.disabled)), [false, true, false]);
  await actions.first().click();
  await account.getByRole('button', { name: /打开.*夸克/ }).click();
  const folder = page.locator('[data-cloud-file-row]').filter({ has: page.getByRole('button', { name: '设计资料', exact: true }) });
  await folder.waitFor();
  await assertContinuousWorkspaceSurface(page);
  await assertLucideIcons(page);
  const driveLayout = () => Promise.all([
    geometry(page.locator('.vd-cloud-drive-tabs')), geometry(page.locator('.cloud-filebar')),
    geometry(page.locator('.cloud-columns')), geometry(page.locator('[data-cloud-file-row]').first()),
  ]);
  const withoutSelection = await driveLayout();
  assert.deepEqual(await headerAppearance(page.locator('.cloud-columns')), queueHeaderAppearance);
  assert.deepEqual(await geometry(page.locator('.cloud-list--list')), queueViewportLayout);
  const driveFile = page.locator('[data-cloud-file-row]').filter({ hasText: '产品说明.pdf' });
  await verifyResizableColumns(page, page.locator('.cloud-columns'), driveFile, driveFile.locator('.cloud-size-value'), driveFile.locator('.vd-cloud-row-actions'));
  assert.ok(await driveFile.locator('.cloud-file-modified').evaluate(date => date.scrollWidth <= date.clientWidth + 1));
  await folder.hover();
  assert.deepEqual(await rowAppearance(folder), queueHoverAppearance);
  const quickActions = folder.locator('.vd-cloud-row-actions').getByRole('button');
  assert.deepEqual(await quickActions.evaluateAll(buttons => buttons.map(button => [button.getAttribute('aria-label'), button.offsetWidth, button.offsetHeight])),
    [['下载 设计资料', 28, 28], ['分享 设计资料', 28, 28], ['设计资料的更多操作', 28, 28]]);
  const pathbar = page.getByRole('navigation', { name: '当前目录：根目录' });
  const pathGeometry = await geometry(pathbar);
  const rightControls = () => Promise.all([
    geometry(page.getByRole('button', { name: '刷新', exact: true })),
    geometry(page.getByRole('button', { name: '列表', exact: true })),
  ]);
  const initialRightControls = await rightControls();
  await folder.locator('.cloud-file-name > i').click();
  assert.equal(await folder.getAttribute('aria-selected'), 'true');
  assert.deepEqual(await rowAppearance(folder), queueSelectionAppearance);
  assert.deepEqual(await geometry(pathbar), pathGeometry, 'selection keeps the breadcrumb width and position');
  assert.deepEqual(await driveLayout(), withoutSelection, 'selection keeps the drive frame');
  assert.deepEqual(await rightControls(), initialRightControls, 'selection keeps the permanent controls');
  assert.deepEqual(withoutSelection, queueLayout, 'drive and downloads share the toolbar, headers and first row bounds');
  const selectionToolbar = page.getByRole('toolbar', { name: /项的文件操作/ });
  assert.deepEqual(await selectionToolbar.locator('.cloud-selection-actions button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label') ?? button.textContent)), ['下载', '分享', '更多文件操作']);
  const actionWidths = await selectionToolbar.evaluate(element => [element.scrollWidth, element.clientWidth]);
  assert.ok(actionWidths[0] <= actionWidths[1] + 1, `selection actions fit the toolbar: ${actionWidths.join(' / ')}`);
  await page.screenshot({ path: path.join(artifacts, `${theme}-${width}-cloud-selection.png`) });
  await page.getByRole('button', { name: '取消选择', exact: true }).click();
  assert.deepEqual(await geometry(pathbar), pathGeometry, 'clearing the selection keeps the breadcrumb width and position');
  assert.deepEqual(await driveLayout(), withoutSelection);
  await folder.locator('.cloud-file-name > i').click();
  assert.equal((await callArgs(page, 'cloud_list_directory')).some(call => call.parentId === 'visual-folder'), false);
  await folder.locator('.cloud-file-modified').dblclick();
  await page.getByText('索引.txt', { exact: true }).waitFor();
  assert.equal(await page.getByRole('treeitem', { name: '返回上一级目录' }).count(), 0);
  await page.getByRole('navigation', { name: '当前目录：设计资料' }).getByRole('button', { name: '根目录' }).click();
  await folder.locator('.cloud-file-name > i').click();
  await page.getByRole('button', { name: '缩略图' }).click();
  await assertLucideIcons(page);
  const file = page.locator('[data-cloud-file-row]').filter({ hasText: '产品说明.pdf' });
  const gridLayout = await geometry(page.locator('.cloud-list--grid'));
  await file.locator('.cloud-file-name > i').click({ modifiers: [process.platform === "darwin" ? "Meta" : "Control"] });
  assert.deepEqual(await geometry(page.locator('.cloud-list--grid')), gridLayout);
  assert.equal(await folder.getAttribute('aria-selected'), 'true');
  assert.equal(await file.getAttribute('aria-selected'), 'true');
  await folder.locator('.cloud-file-name > i').dblclick();
  await page.getByText('索引.txt', { exact: true }).waitFor();
  assert.equal((await callArgs(page, 'cloud_list_directory')).at(-1).parentId, 'visual-folder');

  await page.getByRole('button', { name: '设置', exact: true }).click();
  await assertContinuousWorkspaceSurface(page);
  if (theme === 'silver') await verifyWinterScene(page, width);
  if (theme === 'silver' && width === 960) {
    for (const swatch of await page.locator('.vd-theme-swatches [data-theme-value]:not([data-theme-value="snow"])').all()) {
      await swatch.click();
      await page.mouse.move(3, 3);
      await assertContinuousWorkspaceSurface(page);
      await assertSidebarTopLight(page);
    }
    await page.locator('.vd-theme-swatches [data-theme-value="silver"]').click();
    await page.mouse.move(3, 3);
  }
  await page.getByRole('button', { name: '下载与传输', exact: true }).click();
  await page.getByRole('combobox', { name: '下载位置选项' }).click();
  const settingsFolders = page.getByRole('listbox', { name: '下载位置选项' });
  for (const name of ['下载', '文档', '桌面', '上次下载位置']) await settingsFolders.getByRole('option', { name, exact: true }).waitFor();
  await settingsFolders.getByRole('option', { name: '文档', exact: true }).click();
  assert.equal(await page.getByRole('textbox', { name: '下载目录', exact: true }).inputValue(), '/fixture/documents');
  assert.equal((await callArgs(page, 'update_settings')).at(-1).settings.downloadDirectory, '/fixture/documents');
  await page.getByRole('button', { name: '网络', exact: true }).click();
  await page.getByRole('radiogroup', { name: /代理|连接/ }).waitFor();
  await assertLucideIcons(page);
  const settings = await geometry(page.locator('.settings-panel'));
  assert.ok(settings.x + settings.width <= width);
  await page.getByRole('button', { name: '关于', exact: true }).click();
  await assertContinuousWorkspaceSurface(page);
  assert.deepEqual(errors, []);
  console.log(`PASS ${theme} ${width}×640 · queue, drawer, private and standard submission, code continuation, cloud selection, settings`);
}

let server;
let browser;
(async () => {
  const { createServer } = await import('vite');
  await fs.mkdir(artifacts, { recursive: true });
  server = await createServer({ root, server: { host: '127.0.0.1', port: 0, strictPort: false } });
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ channel: process.env.VERSADOWN_BROWSER_CHANNEL || 'chrome', headless: true });
  for (const config of prototypes) {
    const context = await browser.newContext({ viewport: { width: config.width, height: 640 }, reducedMotion: 'reduce' });
    await context.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await context.addInitScript(theme => {
      localStorage.setItem('theme-mode', theme);
      localStorage.setItem('versadown-locale-preference', 'zh-CN');
      localStorage.setItem('versadown.onboarding.v009.dismissed', 'true');
    }, config.theme);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    try { await verify(page, url, config); }
    catch (error) {
      await page.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {});
      throw error;
    } finally { await context.close(); }
  }
  const pickerPage = await browser.newPage({ viewport: { width: 960, height: 640 } });
  try {
    await pickerPage.goto(url + '/visual-tests/local-upload-picker.html');
    await pickerPage.getByText('使用说明.pdf', { exact: true }).waitFor({ timeout: 8000 });
    await assertLucideIcons(pickerPage);
    console.log('PASS local upload picker · shared icon proportions and stroke');
  } finally { await pickerPage.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await browser?.close();
  await server?.close();
});
