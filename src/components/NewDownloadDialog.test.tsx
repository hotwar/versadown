import { useState } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { afterEach, describe, vi } from 'vitest';
import { isTauriRuntime, listPersistedTasks } from '../lib/api';
import { NewDownloadDialog } from './NewDownloadDialog';
import type { ParseDownloadResult, ScanDownloadProgress, ScanDownloadResult } from '../lib/types';
import { videoConfirmation } from '../lib/webVideo';
import { selectedResourceIds, type DownloadDraftItem } from './useDownloadDraftBatch';

vi.mock('../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../lib/api')>('../lib/api');
  return { ...actual, isTauriRuntime: vi.fn(() => false), listPersistedTasks: vi.fn(async () => []) };
});

afterEach(() => {
  vi.mocked(isTauriRuntime).mockReturnValue(false);
  vi.mocked(listPersistedTasks).mockReset();
  vi.mocked(listPersistedTasks).mockResolvedValue([]);
});

it('keeps the launcher placement and its compact-window close label by default', () => {
  render(<NewDownloadDialog open onParse={vi.fn()} onClose={vi.fn()} />);

  expect(screen.getByRole('dialog', { name: '新建下载' })).toHaveClass('launcher-panel');
  expect(screen.getByRole('button', { name: '收起下载输入' })).toBeVisible();
  expect(screen.queryByTestId('new-download-backdrop')).not.toBeInTheDocument();
});

it('uses concise quick-add controls without explanatory labels', () => {
  render(<NewDownloadDialog open onParse={vi.fn()} onClose={vi.fn()} />);

  expect(screen.getByRole('button', { name: '打开任务列表' })).toBeVisible();
  expect(screen.queryByText('下载内容')).not.toBeInTheDocument();
  expect(screen.queryByText('标准链接直接规则解析；复杂内容才会请求 AI 辅助。')).not.toBeInTheDocument();
});

it.each(['modal', 'header'] as const)('omits parser implementation guidance in %s placement', (placement) => {
  render(<NewDownloadDialog open placement={placement} onParse={vi.fn()} onClose={vi.fn()} />);
  expect(screen.queryByText('标准链接直接规则解析；复杂内容才会请求 AI 辅助。')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '开始解析下载' })).toBeVisible();
});

it('uses a compact launcher card without a fixed blank lower area', () => {
  const stylesheet = document.createElement('style');
  stylesheet.textContent = readFileSync('src/styles.css', 'utf8');
  document.head.appendChild(stylesheet);
  try {
    render(<NewDownloadDialog open onParse={vi.fn()} onClose={vi.fn()} />);

    const dialog = screen.getByRole('dialog', { name: '新建下载' });
    const input = screen.getByLabelText('下载内容');
    expect(getComputedStyle(dialog).width).toBe('410px');
    expect(getComputedStyle(dialog).height).toBe('auto');
    expect(getComputedStyle(input).height).toBe('88px');
    expect(dialog.querySelector('.launcher-title strong')).toBeNull();
  } finally {
    stylesheet.remove();
  }
});

it('enables parsing only after the quick-add input contains content', async () => {
  const user = userEvent.setup();
  render(<NewDownloadDialog open onParse={vi.fn()} onClose={vi.fn()} />);

  const submit = screen.getByRole('button', { name: '开始解析下载' });
  expect(submit).toBeDisabled();
  await user.type(screen.getByLabelText('下载内容'), 'https://example.com/file.zip');
  expect(submit).toBeEnabled();
});

it('confirms scanned candidates in order and skips invalid input without submitting it', async () => {
  const user = userEvent.setup();
  const onParse = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  render(<NewDownloadDialog open placement="modal" onParse={onParse} onClose={onClose} onScan={async () => [
    { input: 'https://example.test/first.iso', valid: true, kind: 'direct' },
    { input: 'magnet:?xt=urn:btih:short', valid: false, message: '磁链格式无效' }
  ]} />);

  await user.type(screen.getByLabelText('下载内容'), '混合下载文本');
  await user.click(screen.getByRole('button', { name: '开始解析下载' }));

  expect(screen.getByRole('status')).toHaveTextContent('正在处理 1/2');
  expect(screen.getByText('已识别有效下载链接，确认后才会创建任务。')).toBeVisible();
  await user.click(screen.getByRole('button', { name: '确认并继续' }));
  await waitFor(() => expect(onParse).toHaveBeenCalledWith('https://example.test/first.iso', undefined));

  expect(screen.getByRole('status')).toHaveTextContent('正在处理 2/2');
  expect(screen.getByRole('alert')).toHaveTextContent('磁链格式无效');
  await user.click(screen.getByRole('button', { name: '跳过并完成' }));
  expect(onParse).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledOnce();
});

it('requires confirmation for a standalone non-direct candidate', async () => {
  const user = userEvent.setup();
  const onParse = vi.fn().mockResolvedValue(undefined);
  render(<NewDownloadDialog open placement="modal" onParse={onParse} onClose={vi.fn()} onScan={async () => [
    { input: 'ftp://example.test/pub/archive.iso', valid: true, kind: 'ftp' }
  ]} />);

  await user.type(screen.getByLabelText('下载内容'), 'ftp://example.test/pub/archive.iso');
  await user.click(screen.getByRole('button', { name: '开始解析下载' }));

  expect(onParse).not.toHaveBeenCalled();
  expect(screen.getByRole('status')).toHaveTextContent('正在处理 1/1');
  expect(screen.getByRole('button', { name: '确认并完成' })).toBeEnabled();
});

it('keeps the new-download modal open when its backdrop is clicked', async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  render(<NewDownloadDialog open placement="modal" onParse={vi.fn()} onClose={onClose} />);

  expect(screen.getByRole('button', { name: '关闭新建下载' })).toBeVisible();
  await user.click(screen.getByTestId('new-download-backdrop'));
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog', { name: '新建下载' })).toBeVisible();

  await user.keyboard('{Escape}');
  expect(onClose).toHaveBeenCalledOnce();
  await user.click(screen.getByRole('button', { name: '关闭新建下载' }));
  expect(onClose).toHaveBeenCalledTimes(2);
});

it('waits for parsing before closing and prevents duplicate submissions', async () => {
  const user = userEvent.setup();
  let completeParse!: () => void;
  const parsing = new Promise<void>((resolve) => { completeParse = resolve; });
  const onParse = vi.fn(() => parsing);
  const onClose = vi.fn();
  render(<NewDownloadDialog open placement="modal" onParse={onParse} onClose={onClose} />);

  const input = screen.getByLabelText('下载内容');
  await user.type(input, 'https://example.com/file.zip');
  await user.click(screen.getByRole('button', { name: '开始解析下载' }));

  expect(onParse).toHaveBeenCalledOnce();
  expect(screen.getByRole('button', { name: '正在解析…' })).toBeDisabled();
  expect(input).toHaveValue('https://example.com/file.zip');
  expect(onClose).not.toHaveBeenCalled();

  completeParse();
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(input).toHaveValue('');
});

it('keeps the input open and reports a parsing failure', async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  render(<NewDownloadDialog open placement="modal" onParse={() => Promise.reject(new Error('解析服务不可用'))} onClose={onClose} />);

  const input = screen.getByLabelText('下载内容');
  await user.type(input, 'magnet:?xt=urn:btih:bad');
  await user.click(screen.getByRole('button', { name: '开始解析下载' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('解析服务不可用');
  expect(input).toHaveValue('magnet:?xt=urn:btih:bad');
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '开始解析下载' })).toBeEnabled();
});

it.each([
  '网盘请求失败：夸克分享已被取消',
  '网盘请求失败：夸克分享因账号封禁而无法访问',
  '网盘请求失败：PikPak 分享的文件不存在',
  '网盘请求失败：百度网盘分享链接已过期',
  '网盘请求失败：天翼云盘分享已取消',
  '网盘请求失败：阿里云盘分享已删除',
  '网盘请求失败：迅雷分享已删除',
  '网盘请求失败：UC 分享已失效或已停止分享',
  '网盘请求失败：百度分享无效或请求被拒绝',
  '网盘请求失败：夸克分享无效或已过期',
  '网盘请求失败：PikPak 分享已失效或无权访问',
  '网盘请求失败：迅雷分享已失效或无权访问',
  '网盘请求失败：天翼云盘分享不可用，请检查访问码、有效期及权限',
  '网盘请求失败：阿里云盘分享不可用，请检查分享有效期及访问权限',
  '网盘请求失败：UC 分享链接无权访问',
  '网盘请求失败：分享内容被封禁',
])('closes instead of reparsing unavailable shares across providers: %s', async (message) => {
  const user = userEvent.setup();
  const onParse = vi.fn().mockRejectedValue(message);
  const onClose = vi.fn();
  render(<NewDownloadDialog open placement="header" initialInput="https://example.test/share" onParse={onParse} onClose={onClose} />);
  await user.click(screen.getByRole('button', { name: '开始解析下载' }));

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent(message);
  const close = screen.getByRole('button', { name: '关闭', exact: true });
  expect(close.parentElement).toContainElement(alert);
  expect(alert).toHaveClass('parse-failure');
  expect(screen.queryByRole('button', { name: '开始解析下载' })).not.toBeInTheDocument();
  await user.click(close);
  expect(onClose).toHaveBeenCalledOnce();
  expect(onParse).toHaveBeenCalledOnce();
});

it.each([
  '网盘请求失败：分享下载准备已取消',
  '分享请求超时，请重试',
  '阿里云盘分享请求频繁，请稍后重试',
  '百度网盘授权已过期，请重新授权',
  '分享访问码错误或缺失',
  '分享令牌已过期，请重新获取',
  '百度分享提取码校验失败，请检查提取码后重试',
  '百度分享验证已通过，但文件列表访问失败，请重试或重新网页授权',
  '分享不可用：网络请求超时，请重试',
  '分享不可用：请求频繁，请稍后重试',
  '分享链接无效：提取码错误',
  '分享不可用：请先登录后重试',
])('keeps retry available for recoverable failures: %s', async (message) => {
  const user = userEvent.setup();
  render(<NewDownloadDialog open initialInput="https://example.test/share" onParse={() => Promise.reject(new Error(message))} onClose={vi.fn()} />);
  await user.click(screen.getByRole('button', { name: '开始解析下载' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(message);
  expect(screen.getByRole('button', { name: '开始解析下载' })).toBeEnabled();
});

it.each(['launcher', 'modal', 'header'] as const)('clears an unavailable-share failure when the user changes the link in %s', async (placement) => {
  const user = userEvent.setup();
  const onParse = vi.fn().mockRejectedValueOnce(new Error('网盘请求失败：百度分享无效或请求被拒绝')).mockResolvedValueOnce(undefined);
  render(<NewDownloadDialog open placement={placement} initialInput="https://example.test/old" onParse={onParse} onClose={vi.fn()} />);
  await user.click(screen.getByRole('button', { name: '开始解析下载' }));
  expect(await screen.findByRole('button', { name: '关闭', exact: true })).toBeEnabled();
  await user.clear(screen.getByLabelText('下载内容'));
  await user.type(screen.getByLabelText('下载内容'), 'https://example.test/new');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '开始解析下载' }));
  expect(onParse).toHaveBeenLastCalledWith('https://example.test/new', undefined);
});

it('keeps the share link open, focuses an access-code field, and resubmits the code when required', async () => {
  const user = userEvent.setup();
  const onParse = vi.fn()
    .mockResolvedValueOnce({ shareAccessCodeRequired: { provider: 'baidu', message: '请输入提取码' } })
    .mockResolvedValueOnce(undefined);
  const onClose = vi.fn();
  render(<NewDownloadDialog open placement="modal" onParse={onParse} onClose={onClose} />);

  const shareLink = screen.getByLabelText('下载内容');
  await user.type(shareLink, 'https://pan.baidu.com/s/example');
  await user.click(screen.getByRole('button', { name: '开始解析下载' }));

  const accessCode = await screen.findByLabelText('访问码');
  expect(screen.getByRole('dialog', { name: '新建下载' })).toBeVisible();
  expect(shareLink).toHaveValue('https://pan.baidu.com/s/example');
  expect(accessCode).toHaveFocus();
  expect(onClose).not.toHaveBeenCalled();

  await user.type(accessCode, '1234');
  await user.click(screen.getByRole('button', { name: '开始解析下载' }));
  await waitFor(() => expect(onParse).toHaveBeenLastCalledWith('https://pan.baidu.com/s/example', '1234'));
});

function ModalHost() {
  const [open, setOpen] = useState(false);
  return <><button onClick={() => setOpen(true)}>打开新建下载</button><NewDownloadDialog open={open} placement="modal" onParse={() => {}} onClose={() => setOpen(false)} /></>;
}

it.each(['header', 'modal', 'launcher'] as const)('places the access-code prompt and styled input beside the parse button in %s', async (placement) => {
  const user = userEvent.setup();
  const stylesheet = document.createElement('style');
  stylesheet.textContent = readFileSync('src/styles.css', 'utf8');
  document.head.appendChild(stylesheet);
  const onParse = vi.fn()
    .mockResolvedValueOnce({ shareAccessCodeRequired: { provider: 'quark', message: '此分享需要访问码，请输入后重新解析' } })
    .mockResolvedValueOnce(undefined);
  try {
    render(<NewDownloadDialog open placement={placement} initialInput="https://pan.quark.cn/s/example" onParse={onParse} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: '开始解析下载' }));
    const code = await screen.findByLabelText('访问码');
    const prompt = screen.getByRole('status');
    const submit = screen.getByRole('button', { name: '开始解析下载' });
    expect(code.parentElement).toBe(submit.parentElement);
    expect(prompt.parentElement).toBe(submit.parentElement);
    expect(getComputedStyle(code.parentElement!).display).toBe('flex');
    expect(getComputedStyle(code.parentElement!).flexWrap).not.toBe('wrap');
    expect(prompt.compareDocumentPosition(code) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(code.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(getComputedStyle(code).height).toBe('36px');
    expect(getComputedStyle(code).borderRadius).toBe('8px');
    expect(code).toHaveAccessibleDescription('此分享需要访问码，请输入后重新解析');
    expect(code).toHaveFocus();
    await user.type(code, '1234');
    await user.keyboard('{Enter}');
    expect(onParse).toHaveBeenLastCalledWith('https://pan.quark.cn/s/example', '1234');
  } finally {
    stylesheet.remove();
  }
});

it('traps modal Tab navigation and restores focus to its opener when closed', async () => {
  const user = userEvent.setup();
  render(<ModalHost />);

  const opener = screen.getByRole('button', { name: '打开新建下载' });
  await user.click(opener);
  const input = screen.getByLabelText('下载内容');
  expect(input).toHaveFocus();
  await user.type(input, 'https://example.com/file.zip');

  await user.tab({ shift: true });
  expect(screen.getByRole('button', { name: '关闭新建下载' })).toHaveFocus();
  await user.tab({ shift: true });
  expect(screen.getByRole('button', { name: '开始解析下载' })).toHaveFocus();

  await user.click(screen.getByRole('button', { name: '关闭新建下载' }));
  expect(opener).toHaveFocus();
});

it('does not offer expansion for a task that contains only one standalone file', async () => {
  render(<NewDownloadDialog
    open
    placement="modal"
    initialInput="https://example.test/standalone.zip"
    onScan={async () => [{ input: 'https://example.test/standalone.zip', valid: true, kind: 'direct' }]}
    onParse={async () => ({ confirmation: {
      taskId: 'standalone', title: 'standalone.zip', requiresConfirmation: true, processing: [],
      resources: [{ id: 'standalone', name: 'standalone.zip', size: '121.9 MB', selected: true }],
    } })}
    onDiscardPrepared={vi.fn()}
    onSubmitBatch={vi.fn()}
    onClose={vi.fn()}
  />);

  expect(await screen.findByText('standalone.zip')).toBeVisible();
  expect(screen.queryByRole('button', { name: '展开standalone.zip' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '收起standalone.zip' })).not.toBeInTheDocument();
});

it('shows all pasted tasks in one dialog and submits one shared post-processing note', async () => {
  const user = userEvent.setup();
  const onSubmitBatch = vi.fn().mockResolvedValue(undefined);
  const onParse = vi.fn(async (input: string) => ({ confirmation: {
    taskId: input.includes('one') ? 'task-one' : 'task-two',
    title: input.includes('one') ? '目录一' : '目录二',
    requiresConfirmation: true,
    resources: [{ id: `${input}-file`, name: input.includes('one') ? 'one/a.zip' : 'two/b.zip', size: '10 MB', selected: true }],
    processing: []
  } }));
  render(<NewDownloadDialog
    open
    placement="modal"
    initialInput={'https://example.test/one\nhttps://example.test/two'}
    onScan={async () => [
      { input: 'https://example.test/one', valid: true, kind: 'direct' },
      { input: 'https://example.test/two', valid: true, kind: 'direct' }
    ]}
    onParse={onParse}
    onDiscardPrepared={vi.fn()}
    onSubmitBatch={onSubmitBatch}
    downloadDirectory="D:\\Downloads"
    onClose={vi.fn()}
  />);

  expect(await screen.findByText('目录一')).toBeVisible();
  expect(screen.getByText('目录二')).toBeVisible();
  expect(screen.getByRole('button', { name: '收起目录一' })).toBeVisible();
  expect(screen.getByText('a.zip')).toBeVisible();
  await user.click(screen.getByRole('button', { name: '后处理与密码' }));
  await user.type(screen.getByRole('textbox', { name: '后处理与密码' }), '密码 88in\n完成后拼接');
  await user.click(screen.getByRole('button', { name: '开始下载' }));

  expect(onSubmitBatch).toHaveBeenCalledTimes(1);
  expect(onSubmitBatch.mock.calls[0][0]).toHaveLength(2);
  expect(onSubmitBatch.mock.calls[0][3]).toBe('密码 88in\n完成后拼接');
});

it('filters batch resources by category and toggles the visible category selection', async () => {
  const user = userEvent.setup();
  render(<NewDownloadDialog
    open
    placement="modal"
    initialInput="magnet:?xt=urn:btih:categorized"
    onScan={async () => [{ input: 'magnet:?xt=urn:btih:categorized', valid: true, kind: 'magnet' }]}
    onParse={async () => ({ confirmation: {
      taskId: 'categorized', title: '分类目录', requiresConfirmation: true, isBitTorrent: true, processing: [],
      resources: [
        { id: 'video', name: 'movie.mkv', size: '1 GB', selected: true },
        { id: 'image', name: 'poster.jpg', size: '2 MB', selected: true },
        { id: 'archive', name: 'source.zip', size: '2 GB', selected: true },
        { id: 'other', name: 'readme.txt', size: '3 KB', selected: true },
      ],
    } })}
    onDiscardPrepared={vi.fn()}
    onSubmitBatch={vi.fn()}
    onClose={vi.fn()}
  />);

  expect(await screen.findByRole('button', { name: '收起分类目录' })).toBeVisible();
  expect(screen.queryByRole('button', { name: '压缩包' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '图片' }));

  expect(screen.getByText('poster.jpg')).toBeVisible();
  expect(screen.queryByText('movie.mkv')).not.toBeInTheDocument();
  expect(screen.queryByText('source.zip')).not.toBeInTheDocument();
  expect(screen.queryByText('readme.txt')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '其他' }));

  expect(screen.getByText('source.zip')).toBeVisible();
  expect(screen.queryByText('movie.mkv')).not.toBeInTheDocument();
  expect(screen.getByText('readme.txt')).toBeVisible();
  await user.click(screen.getByRole('checkbox', { name: '全选当前筛选结果' }));
  expect(screen.getByRole('checkbox', { name: '选择 source.zip' })).not.toBeChecked();
});

it('submits a share when only one of its files is picked after clearing the share', async () => {
  const user = userEvent.setup();
  const onSubmitBatch = vi.fn();
  const share = 'https://pan.baidu.com/s/1office';
  render(<NewDownloadDialog
    open
    placement="modal"
    initialInput={share}
    onScan={async () => [{ input: share, valid: true, kind: 'cloud_share' }]}
    onParse={async () => ({ confirmation: {
      taskId: 'office', title: 'Office', requiresConfirmation: true, processing: [],
      resources: [
        { id: 'a', name: 'Office/a.7z', size: '1 MB', selected: true },
        { id: 'b', name: 'Office/b.7z', size: '2 MB', selected: true },
      ],
    } })}
    onDiscardPrepared={vi.fn()}
    onSubmitBatch={onSubmitBatch}
    onClose={vi.fn()}
  />);

  const fileBox = await screen.findByRole('checkbox', { name: '选择 b.7z' });
  const shareBox = screen.getByRole('checkbox', { name: `选择 ${share}` });
  await user.click(shareBox);
  expect(shareBox).not.toBeChecked();
  const submit = screen.getByRole('button', { name: '开始下载' });
  expect(submit).toBeDisabled();

  await user.click(fileBox);
  expect((shareBox as HTMLInputElement).indeterminate).toBe(true);
  expect(submit).toBeEnabled();
  await user.click(submit);
  expect(onSubmitBatch).toHaveBeenCalledTimes(1);
});

it('sorts expanded batch resources by name and size', async () => {
  const user = userEvent.setup();
  render(<NewDownloadDialog
    open
    placement="modal"
    initialInput="magnet:?xt=urn:btih:sorted"
    onScan={async () => [{ input: 'magnet:?xt=urn:btih:sorted', valid: true, kind: 'magnet' }]}
    onParse={async () => ({ confirmation: {
      taskId: 'sorted', title: '排序目录', requiresConfirmation: true, isBitTorrent: true, processing: [],
      resources: [
        { id: 'zeta', name: 'zeta.txt', size: '20 MB', selected: true },
        { id: 'alpha', name: 'alpha.mp4', size: '3 GB', selected: true },
        { id: 'middle', name: 'middle.zip', size: '1 KB', selected: true },
      ],
    } })}
    onDiscardPrepared={vi.fn()}
    onSubmitBatch={vi.fn()}
    onClose={vi.fn()}
  />);

  expect(await screen.findByRole('button', { name: '收起排序目录' })).toBeVisible();
  expect(screen.queryByRole('group', { name: '文件排序' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '排序文件' }));
  expect(screen.getByRole('menu', { name: '文件排序' })).toBeVisible();
  await user.click(screen.getByRole('menuitemradio', { name: '按文件名称从 A 到 Z' }));
  expect(screen.getAllByRole('checkbox', { name: /选择 (?:alpha|middle|zeta)/ }).map(input => input.getAttribute('aria-label'))).toEqual([
    '选择 alpha.mp4', '选择 middle.zip', '选择 zeta.txt',
  ]);

  expect(screen.queryByRole('menu', { name: '文件排序' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '排序文件' }));
  await user.click(screen.getByRole('menuitemradio', { name: '按文件大小从小到大' }));
  expect(screen.getAllByRole('checkbox', { name: /选择 (?:alpha|middle|zeta)/ }).map(input => input.getAttribute('aria-label'))).toEqual([
    '选择 middle.zip', '选择 zeta.txt', '选择 alpha.mp4',
  ]);
});

it('derives a directory task name when a share parser returns a generic title', async () => {
  render(<NewDownloadDialog
    open
    placement="modal"
    initialInput="https://share.example.test/generic-title"
    onScan={async () => [{ input: 'https://share.example.test/generic-title', valid: true, kind: 'cloud' }]}
    onParse={async () => ({ confirmation: {
      taskId: 'generic-title', title: '网盘分享文件', requiresConfirmation: true, processing: [],
      resources: [
        { id: 'photo', name: '旅行相册/photo.jpg', size: '219.9 KB', selected: true },
        { id: 'video', name: '旅行相册/video.mp4', size: '924.2 MB', selected: true },
      ],
    } })}
    onDiscardPrepared={vi.fn()}
    onSubmitBatch={vi.fn()}
    onClose={vi.fn()}
  />);

  expect(await screen.findByText('旅行相册')).toBeVisible();
  expect(screen.queryByText('网盘分享文件')).not.toBeInTheDocument();
});

it('expands a multi-file directory task as soon as parsing completes', async () => {
  render(<NewDownloadDialog
    open
    placement="modal"
    initialInput="https://share.example.test/expanded"
    onScan={async () => [{ input: 'https://share.example.test/expanded', valid: true, kind: 'cloud' }]}
    onParse={async () => ({ confirmation: {
      taskId: 'expanded', title: '默认展开目录', requiresConfirmation: true, processing: [],
      resources: [
        { id: 'one', name: '默认展开目录/one.mp4', size: '10 MB', selected: true },
        { id: 'two', name: '默认展开目录/two.jpg', size: '2 MB', selected: true },
      ],
    } })}
    onDiscardPrepared={vi.fn()}
    onSubmitBatch={vi.fn()}
    onClose={vi.fn()}
  />);

  expect(await screen.findByRole('button', { name: '收起默认展开目录' })).toBeVisible();
  expect(screen.getByText('one.mp4')).toBeVisible();
  expect(screen.getByText('two.jpg')).toBeVisible();
});

it('uses a shorter batch dialog and vertically centers the post-processing arrow', async () => {
  const stylesheet = document.createElement('style');
  stylesheet.textContent = readFileSync('src/styles.css', 'utf8');
  document.head.appendChild(stylesheet);
  try {
    render(<NewDownloadDialog
      open
      placement="modal"
      initialInput="https://example.test/file.zip"
      onScan={async () => [{ input: 'https://example.test/file.zip', valid: true, kind: 'direct' }]}
      onParse={async () => ({ confirmation: {
        taskId: 'file', title: 'file.zip', requiresConfirmation: true, processing: [], resources: [],
      } })}
      onDiscardPrepared={vi.fn()}
      onSubmitBatch={vi.fn()}
      onClose={vi.fn()}
    />);

    await screen.findByText('file.zip');
    const dialog = screen.getByRole('dialog', { name: '新建下载' });
    expect(getComputedStyle(dialog).height).toContain('520px');
    const disclosure = screen.getByRole('button', { name: '后处理与密码' });
    expect(getComputedStyle(disclosure).display).toBe('flex');
    expect(getComputedStyle(disclosure).alignItems).toBe('center');
    const arrow = disclosure.querySelector('svg');
    expect(arrow).not.toBeNull();
    expect(getComputedStyle(arrow!).display).toBe('block');
  } finally {
    stylesheet.remove();
  }
});

it('returns to a structured manual input after removing the final draft', async () => {
  const stylesheet = document.createElement('style');
  stylesheet.textContent = readFileSync('src/styles.css', 'utf8') + readFileSync('src/styles/download-composer.css', 'utf8');
  try {
    const user = userEvent.setup();
    render(<NewDownloadDialog
      open
      placement="modal"
      initialInput="https://example.test/remove-me.zip"
      onScan={async input => [{ input, valid: true, kind: 'direct' }]}
      onParse={async () => ({ confirmation: {
        taskId: 'remove-me', title: 'remove-me.zip', requiresConfirmation: true, processing: [], resources: [],
      } })}
      onDiscardPrepared={vi.fn().mockResolvedValue(undefined)}
      onSubmitBatch={vi.fn()}
      onClose={vi.fn()}
    />);

    await user.click(await screen.findByRole('button', { name: '移除 remove-me.zip' }));
    const input = screen.getByRole('textbox', { name: '下载内容' });
    const pendingTasks = screen.getByRole('region', { name: '待新建任务' });
    // Apply full CSS to the resulting layout after the interaction and role queries.
    document.head.appendChild(stylesheet);
    expect(input).toBeVisible();
    expect(pendingTasks).toHaveTextContent('在左侧粘贴链接，开始解析');
    const form = input.closest('.composer-source');
    expect(form).not.toBeNull();
    expect(getComputedStyle(form!)).toMatchObject({ display: 'flex', flexDirection: 'column' });
    expect(getComputedStyle(input).flexGrow).toBe('1');
  } finally {
    stylesheet.remove();
  }
});

it('uses matching button text and action-column alignment for retry controls', async () => {
  const stylesheet = document.createElement('style');
  stylesheet.textContent = readFileSync('src/styles.css', 'utf8');
  document.head.appendChild(stylesheet);
  try {
    render(<NewDownloadDialog
      open
      placement="modal"
      initialInput={'https://example.test/failed\nhttps://example.test/code'}
      onScan={async () => [
        { input: 'https://example.test/failed', valid: true, kind: 'cloud_share' },
        { input: 'https://example.test/code', valid: true, kind: 'cloud_share' },
      ]}
      onParse={async input => {
        if (input.endsWith('/failed')) throw new Error('网盘请求失败');
        return { shareAccessCodeRequired: { provider: 'aliyun', message: '此分享需要访问码，请输入后重新解析' } };
      }}
      onDiscardPrepared={vi.fn()}
      onSubmitBatch={vi.fn()}
      onClose={vi.fn()}
    />);

    const retry = await screen.findByRole('button', { name: '重试' });
    const reparse = screen.getByRole('button', { name: '验证' });
    expect(getComputedStyle(reparse).fontSize).toBe(getComputedStyle(retry).fontSize);
    const accessCodeRow = reparse.closest('.batch-access-code');
    expect(accessCodeRow).not.toBeNull();
    expect(getComputedStyle(accessCodeRow!).display).toBe('grid');
    expect(getComputedStyle(reparse).gridColumn).toBe('3');
  } finally {
    stylesheet.remove();
  }
});

it('renders expanded resources as a compact tree table with aligned type and size columns', async () => {
  const stylesheet = document.createElement('style');
  stylesheet.textContent = readFileSync('src/styles.css', 'utf8');
  document.head.appendChild(stylesheet);
  try {
    const user = userEvent.setup();
    render(<NewDownloadDialog
      open
      placement="modal"
      initialInput="https://share.example.test/photo"
      onScan={async () => [{ input: 'https://share.example.test/photo', valid: true, kind: 'cloud' }]}
      onParse={async () => ({ confirmation: {
        taskId: 'photo', title: '相册', requiresConfirmation: true, processing: [],
        resources: [{ id: 'photo', name: '相册/photo.jpg', size: '219.9 KB', selected: true }],
      } })}
      onDiscardPrepared={vi.fn()}
      onSubmitBatch={vi.fn()}
      onClose={vi.fn()}
    />);

    expect(await screen.findByRole('button', { name: '收起相册' })).toBeVisible();
    expect(screen.getByText('photo.jpg')).toBeVisible();
    expect(screen.queryByText('相册/photo.jpg')).not.toBeInTheDocument();
    expect(screen.getByText('已选 1 / 1 个文件，共 219.9 KB')).toBeVisible();
    expect(getComputedStyle(screen.getByRole('checkbox', { name: '全选当前筛选结果' }).closest('label')!)).toMatchObject({ display: 'flex', marginTop: '0px' });
    const row = screen.getByRole('checkbox', { name: '选择 photo.jpg' }).closest('.resource');
    expect(row).not.toBeNull();
    expect(row).toHaveClass('batch-resource-row');
    expect(within(row!).getByText('jpg')).toHaveClass('resource-extension');
    expect(row!.querySelector('.parse-file-icon > svg.vd-icon')).toHaveAttribute('viewBox', '0 0 24 24');
    expect(getComputedStyle(row!).display).toBe('grid');
    expect(getComputedStyle(row!).gridTemplateColumns.split(' ').length).toBe(5);
    expect(parseFloat(getComputedStyle(row!).minHeight)).toBeLessThanOrEqual(36);
    const dialog = screen.getByRole('dialog', { name: '新建下载' });
    expect(getComputedStyle(dialog).width).toContain('720px');
    const expand = screen.getByRole('button', { name: '收起相册' });
    expect(expand.querySelector('svg')).not.toBeNull();
    expect(getComputedStyle(expand)).toMatchObject({ display: 'grid', placeItems: 'center' });
    const size = within(row!).getByText('219.9 KB');
    expect(getComputedStyle(size).justifySelf).toBe('end');
    const resourceList = row!.closest('.batch-resource-list');
    expect(resourceList).not.toBeNull();
    expect(getComputedStyle(resourceList!).maxHeight).toBe('none');
    expect(getComputedStyle(resourceList!).overflow).toBe('visible');
  } finally {
    stylesheet.remove();
  }
});

it('keeps batch task rows at their content height while post-processing is expanded', async () => {
  const stylesheet = document.createElement('style');
  stylesheet.textContent = readFileSync('src/styles.css', 'utf8');
  document.head.appendChild(stylesheet);
  try {
    const user = userEvent.setup();
    const entries = Array.from({ length: 10 }, (_, index) => `https://example.test/file-${index}.zip`);
    render(<NewDownloadDialog
      open
      placement="modal"
      initialInput={entries.join('\n')}
      onScan={async () => entries.map(input => ({ input, valid: true, kind: 'direct' }))}
      onParse={async input => ({ confirmation: {
        taskId: input, title: input.split('/').at(-1), requiresConfirmation: true, processing: [], resources: [],
      } })}
      onDiscardPrepared={vi.fn()}
      onSubmitBatch={vi.fn()}
      onClose={vi.fn()}
    />);

    await waitFor(() => expect(screen.getByRole('checkbox', { name: '全选可下载项' })).toBeChecked());
    await user.click(screen.getByRole('button', { name: '后处理与密码' }));
    const list = screen.getByRole('region', { name: '待新建任务' });
    expect(getComputedStyle(list).gridAutoRows).toBe('max-content');
    expect(getComputedStyle(list).alignContent).toBe('start');
    expect(getComputedStyle(screen.getByRole('textbox', { name: '后处理与密码' })).flexShrink).toBe('0');
  } finally {
    stylesheet.remove();
  }
});

it('shows files from an existing multi-file magnet instead of a fallback single item', async () => {
  const user = userEvent.setup();
  render(<NewDownloadDialog
    open
    placement="modal"
    initialInput="magnet:?xt=urn:btih:existing"
    onScan={async () => [{ input: 'magnet:?xt=urn:btih:existing', valid: true, kind: 'magnet' }]}
    onParse={async () => ({ duplicate: {
      task: {
        id: 'existing-magnet', name: '合集', kind: 'magnet', status: 'downloading', progress: 35,
        files: [
          { index: 1, path: '/weiran/download/合集/episode-01.mp4', resource_relative_path: 'episode-01.mp4', length: 100, completed_length: 35, selected: true },
          { index: 2, path: '/weiran/download/合集/episode-02.mp4', resource_relative_path: 'episode-02.mp4', length: 200, completed_length: 0, selected: true },
        ],
      },
      state: 'existing_active',
    } })}
    onDiscardPrepared={vi.fn()}
    onSubmitBatch={vi.fn()}
    onClose={vi.fn()}
  />);

  expect(await screen.findByText('已存在任务 · 2 个文件')).toBeVisible();
  expect(screen.getByRole('button', { name: '收起合集' })).toBeVisible();
  expect(screen.getByText('episode-01.mp4')).toBeVisible();
  expect(screen.getByText('episode-02.mp4')).toBeVisible();
  expect(screen.queryByText('可下载')).not.toBeInTheDocument();
});

it('keeps a magnet with pending metadata out of the single-item fallback', async () => {
  render(<NewDownloadDialog
    open
    placement="modal"
    initialInput="magnet:?xt=urn:btih:pending"
    onScan={async () => [{ input: 'magnet:?xt=urn:btih:pending', valid: true, kind: 'magnet' }]}
    onParse={async () => ({ confirmation: {
      taskId: 'pending-magnet', title: '待获取的合集', requiresConfirmation: true,
      resources: [], processing: [], isBitTorrent: true,
    } })}
    onDiscardPrepared={vi.fn()}
    onSubmitBatch={vi.fn()}
    onClose={vi.fn()}
  />);

  expect(await screen.findByText('正在获取文件信息')).toBeVisible();
  expect(screen.queryByText('可下载')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '开始下载' })).toBeDisabled();
});

it('shows the resolved name and files when a magnet keeps its original aria2 GID', async () => {
  vi.mocked(isTauriRuntime).mockReturnValue(true);
  vi.mocked(listPersistedTasks).mockResolvedValue([{
    id: 'pending-magnet', name: '待获取的合集', kind: 'magnet', status: 'awaiting_user', progress: 0,
    aria_gid: 'metadata-gid', metadata_gid: 'metadata-gid',
    files: [
      { index: 1, path: '/weiran/download/待获取的合集/episode-01.mp4', resource_relative_path: 'episode-01.mp4', length: 100, completed_length: 0, selected: true },
      { index: 2, path: '/weiran/download/待获取的合集/episode-02.mp4', resource_relative_path: 'episode-02.mp4', length: 200, completed_length: 0, selected: true },
    ],
  }]);
  render(<NewDownloadDialog
    open
    placement="modal"
    initialInput="magnet:?xt=urn:btih:pending"
    onScan={async () => [{ input: 'magnet:?xt=urn:btih:pending', valid: true, kind: 'magnet' }]}
    onParse={async () => ({ confirmation: {
      taskId: 'pending-magnet', title: 'magnet:?xt=urn:btih:pending', requiresConfirmation: true,
      resources: [], processing: [], isBitTorrent: true,
    } })}
    onDiscardPrepared={vi.fn()}
    onSubmitBatch={vi.fn()}
    onClose={vi.fn()}
  />);

  expect(await screen.findByText('可下载')).toBeVisible();
  expect(screen.getByRole('button', { name: '开始下载' })).toBeEnabled();
  expect(screen.getByRole('button', { name: '收起待获取的合集' })).toBeVisible();
  expect(screen.getByText('episode-01.mp4')).toBeVisible();
  expect(screen.getByText('episode-02.mp4')).toBeVisible();
});

it('offers a matching torrent file after a long wait and continues to resolve the magnet', async () => {
  vi.useFakeTimers();
  vi.mocked(isTauriRuntime).mockReturnValue(true);
  const input = 'magnet:?xt=urn:btih:pending';
  try {
    render(<NewDownloadDialog open placement="modal" initialInput={input}
      onScan={async () => [{ input, valid: true, kind: 'magnet' }]}
      onParse={async () => ({ confirmation: {
        taskId: 'pending', title: input, requiresConfirmation: true,
        resources: [], processing: [], isBitTorrent: true,
      } })}
      onDiscardPrepared={vi.fn()} onSubmitBatch={vi.fn()} onClose={vi.fn()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.queryByText(/对应的 .torrent 文件/)).not.toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(screen.getByText(/对应的 .torrent 文件/)).toBeVisible();
    expect(screen.getByRole('button', { name: '开始下载' })).toBeDisabled();
    vi.mocked(listPersistedTasks).mockResolvedValue([{
      id: 'pending', name: 'resolved.bin', kind: 'magnet', status: 'awaiting_user', progress: 0,
      files: [{ index: 1, path: '/Downloads/resolved.bin', resource_relative_path: 'resolved.bin', length: 100, completed_length: 0, selected: true }],
    }]);
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(screen.queryByText(/对应的 .torrent 文件/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '开始下载' })).toBeEnabled();
  } finally {
    vi.useRealTimers();
  }
});

it('submits an indexed magnet preview so confirmation can unpause native metadata retrieval', async () => {
  vi.mocked(isTauriRuntime).mockReturnValue(true);
  const user = userEvent.setup();
  const onSubmitBatch = vi.fn().mockResolvedValue(undefined);
  const preview = Array.from({ length: 100 }, (_, index) => ({
    id: String(index + 1),
    name: `preview-${index + 1}.bin`,
    size: '1 B',
    selected: true,
  }));

  render(<NewDownloadDialog
    open
    placement="modal"
    initialInput="magnet:?xt=urn:btih:large"
    onScan={async () => [{ input: 'magnet:?xt=urn:btih:large', valid: true, kind: 'magnet' }]}
    onParse={async () => ({ confirmation: {
      taskId: 'large-magnet', title: 'Black Myth Wukong', requiresConfirmation: true,
      resources: preview, processing: [], isBitTorrent: true, fileListPending: false,
    } })}
    onDiscardPrepared={vi.fn()}
    onSubmitBatch={onSubmitBatch}
    onClose={vi.fn()}
  />);

  expect(await screen.findByText('可下载')).toBeVisible();
  expect(screen.getByText('已选 100 / 100 个文件，共 100 B')).toBeVisible();
  const submit = screen.getByRole('button', { name: '开始下载' });
  expect(submit).toBeEnabled();
  await user.click(submit);
  await waitFor(() => expect(onSubmitBatch).toHaveBeenCalledTimes(1));
});

it('keeps the editable destination and privacy dropdown in the fixed footer', async () => {
  const user = userEvent.setup();
  const browseDirectory = vi.fn(async () => 'D:/其他目录');
  render(<NewDownloadDialog
    open
    placement="modal"
    initialInput="https://example.test/archive.zip"
    onScan={async () => [{ input: 'https://example.test/archive.zip', valid: true, kind: 'direct' }]}
    onParse={async () => ({ confirmation: {
      taskId: 'archive', title: 'archive.zip', requiresConfirmation: true, processing: [],
      resources: [{ id: '1', name: 'archive.zip', size: '10 MB', selected: true }],
    } })}
    onDiscardPrepared={vi.fn()}
    onSubmitBatch={vi.fn()}
    onClose={vi.fn()}
    browseDirectory={browseDirectory}
    privacyEnabled
  />);

  expect(await screen.findByText('可下载')).toBeVisible();
  const dialog = screen.getByRole('dialog', { name: '新建下载' });
  expect(dialog.querySelector('.launcher-title')).toHaveTextContent('新建下载');
  const footer = dialog.querySelector('.batch-download-footer')!;
  expect(within(footer as HTMLElement).getByRole('textbox', { name: '保存位置' })).toBeVisible();
  expect(within(footer as HTMLElement).getByRole('button', { name: '下载选项' })).toBeEnabled();

  await user.click(screen.getByRole('button', { name: '选择目录' }));
  expect(browseDirectory).toHaveBeenCalledWith('');
});

it('keeps footer actions readable beside a long Linux download directory', async () => {
  const stylesheet = document.createElement('style');
  stylesheet.textContent = readFileSync('src/styles.css', 'utf8') + readFileSync('src/styles/download-composer.css', 'utf8');
  document.head.appendChild(stylesheet);
  try {
    render(<NewDownloadDialog
      open
      placement="modal"
      initialInput="magnet:?xt=urn:btih:linux-path"
      downloadDirectory="/home/hualet/.local/share/com.versadown.desktop/downloads/very-long-directory-name"
      onScan={async () => [{ input: 'magnet:?xt=urn:btih:linux-path', valid: true, kind: 'magnet' }]}
      onParse={async () => ({ confirmation: {
        taskId: 'linux-path', title: 'movie.torrent', requiresConfirmation: true, processing: [],
        resources: [{ id: '1', name: 'movie.mkv', size: '3 GB', selected: true }],
      } })}
      onDiscardPrepared={vi.fn()}
      onSubmitBatch={vi.fn()}
      onClose={vi.fn()}
    />);

    expect(await screen.findByText('movie.torrent')).toBeVisible();
    const footer = screen.getByRole('dialog').querySelector('.batch-download-footer')!;
    const destination = footer.querySelector('.composer-destination')!;
    const actions = footer.querySelector('.composer-actions')!;
    expect(screen.getByRole('textbox', { name: '保存位置' })).toHaveValue('/home/hualet/.local/share/com.versadown.desktop/downloads/very-long-directory-name');
    expect(getComputedStyle(destination).minWidth).toBe('0');
    expect(getComputedStyle(actions).flexShrink).toBe('0');
    expect(getComputedStyle(footer).display).toBe('grid');
  } finally {
    stylesheet.remove();
  }
});

it('marks a parsing task with the same live progress indicator used for metadata retrieval', async () => {
  let resolveParse!: (result: { confirmation: { taskId: string; title: string; requiresConfirmation: true; resources: []; processing: [] } }) => void;
  render(<NewDownloadDialog
    open
    placement="modal"
    initialInput="https://example.test/waiting.zip"
    onScan={async () => [{ input: 'https://example.test/waiting.zip', valid: true, kind: 'direct' }]}
    onParse={() => new Promise(resolve => { resolveParse = resolve; })}
    onDiscardPrepared={vi.fn()}
    onSubmitBatch={vi.fn()}
    onClose={vi.fn()}
  />);

  await screen.findByLabelText('选择 https://example.test/waiting.zip');
  const status = screen.getByText('任务解析中');
  expect(status.closest('.batch-loading-status')?.querySelector('.task-metadata-indicator')).toBeVisible();

  await act(async () => {
    resolveParse({ confirmation: { taskId: 'waiting', title: 'waiting.zip', requiresConfirmation: true, resources: [], processing: [] } });
  });
});

it('keeps an unmatched webpage failure until the user explicitly chooses ordinary download', async () => {
  const user = userEvent.setup();
  const input = 'https://example.test/watch.shtml';
  const onParse = vi.fn(async (_input: string, _code?: string, probeVideo?: boolean): Promise<ParseDownloadResult> => {
    if (probeVideo) throw new Error('此网页中没有找到可下载的视频。');
    return { confirmation: { taskId: 'ordinary-html', title: 'watch.shtml', requiresConfirmation: true, resources: [], processing: [] } };
  });
  const submit = vi.fn().mockResolvedValue(undefined);
  render(<NewDownloadDialog open placement="modal" initialInput={input}
    onScan={async () => [{ input, valid: true, kind: 'direct', canProbeVideo: true }]}
    onParse={onParse} onDiscardPrepared={vi.fn().mockResolvedValue(undefined)} onSubmitBatch={submit} onClose={vi.fn()} />);

  expect(await screen.findByText('此网页中没有找到可下载的视频。')).toBeVisible();
  expect(onParse).toHaveBeenCalledOnce();
  expect(onParse).toHaveBeenCalledWith(input, undefined, true);
  expect(screen.queryByText('可下载')).not.toBeInTheDocument();
  expect(screen.queryByText('watch.shtml', { exact: true })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '开始下载' })).toBeDisabled();
  expect(submit).not.toHaveBeenCalled();

  await user.click(screen.getByRole('button', { name: '改为普通下载' }));
  expect(await screen.findByText('watch.shtml', { exact: true })).toBeVisible();
  expect(screen.getByText('可下载')).toBeVisible();
  expect(onParse).toHaveBeenLastCalledWith(input, undefined, false);
  await user.click(screen.getByRole('button', { name: '开始下载' }));
  expect((submit.mock.calls[0][0] as DownloadDraftItem[])[0].result?.confirmation?.taskId).toBe('ordinary-html');
});

it('selects the first video format when a generic webpage probe succeeds', async () => {
  const user = userEvent.setup();
  const input = 'https://example.test/watch.html';
  const onParse = vi.fn(async (): Promise<ParseDownloadResult> => ({ confirmation: videoConfirmation({
    mediaId: 'generic', previewId: 'generic-preview', pageUrl: input, title: '网页中的视频', site: 'Generic', duration: 10, thumbnail: null,
    formats: [
      { id: 'large', width: 1280, height: 720, ext: 'mp4', bytes: null, estimated: false },
      { id: 'small', width: 640, height: 360, ext: 'mp4', bytes: null, estimated: false },
    ],
  }) }));
  const submit = vi.fn().mockResolvedValue(undefined);
  render(<NewDownloadDialog open showGuide placement="modal" initialInput={input}
    onScan={async () => [{ input, valid: true, kind: 'direct', canProbeVideo: true }]}
    onParse={onParse} onDiscardPrepared={vi.fn().mockResolvedValue(undefined)} onSubmitBatch={submit} onClose={vi.fn()} />);

  const card = within(await screen.findByRole('article', { name: '网页中的视频' }));
  expect(screen.getByRole('status')).toHaveTextContent('选择一个或多个分辨率');
  expect(onParse).toHaveBeenCalledOnce();
  expect(onParse).toHaveBeenCalledWith(input, undefined, true);
  expect(card.getByRole('checkbox', { name: '选择 网页中的视频' })).toBeChecked();
  expect(card.getByRole('checkbox', { name: '1280 × 720' })).toBeChecked();
  expect(card.getByRole('checkbox', { name: '640 × 360' })).not.toBeChecked();
  await user.click(screen.getByRole('button', { name: '开始下载' }));
  expect(selectedResourceIds((submit.mock.calls[0][0] as DownloadDraftItem[])[0])).toEqual(['large']);
});

it('probes scanned legacy webpages on confirmation and requires an explicit ordinary-download choice', async () => {
  const user = userEvent.setup();
  const input = 'https://example.test/legacy.html';
  const onClose = vi.fn();
  const onParse = vi.fn(async (_input: string, _code?: string, probeVideo?: boolean) => {
    if (probeVideo) throw new Error('此网页中没有找到可下载的视频。');
  });
  render(<NewDownloadDialog open placement="modal" initialInput={input}
    onScan={async () => [{ input, valid: true, kind: 'direct', canProbeVideo: true }]}
    onParse={onParse} onClose={onClose} />);

  await user.click(screen.getByRole('button', { name: '开始解析下载' }));
  expect(onParse).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: '确认并完成' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('此网页中没有找到可下载的视频。');
  expect(onParse).toHaveBeenCalledOnce();
  expect(onParse).toHaveBeenCalledWith(input, undefined, true);
  expect(onClose).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: '改为普通下载' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(onParse).toHaveBeenLastCalledWith(input, undefined, false);
});

it('shows a fast video before slow pages finish and submits only the choices the user keeps', async () => {
  const urls = ['slow', 'fast', 'third', 'fourth', 'fifth'].map(name => `https://example.test/${name}`);
  const work = urls.map(() => {
    let resolve!: (result: ParseDownloadResult) => void;
    const promise = new Promise<ParseDownloadResult>(done => { resolve = done; });
    return { promise, resolve };
  });
  const preview = (index: number): ParseDownloadResult => ({ confirmation: videoConfirmation({
    mediaId: String(index), previewId: `preview-${index}`, pageUrl: urls[index], title: index === 1 ? '快速视频' : `视频 ${index}`, site: 'Example', duration: 10, thumbnail: null,
    formats: [
      { id: 'large', width: 1280, height: 720, ext: 'mp4', bytes: null, estimated: false },
      { id: 'small', width: 640, height: 360, ext: 'mp4', bytes: null, estimated: false },
    ],
  }) });
  const prepare = vi.fn((input: string) => work[urls.indexOf(input)].promise);
  const discard = vi.fn().mockResolvedValue(undefined);
  const submit = vi.fn().mockResolvedValue(undefined);
  const user = userEvent.setup();
  render(<NewDownloadDialog open placement="modal" initialInput={urls.join('\n')}
    onScan={async () => urls.map(input => ({ input, valid: true, kind: 'web_video' }))}
    onParse={prepare} onDiscardPrepared={discard} onSubmitBatch={submit} onClose={vi.fn()} />);
  await waitFor(() => expect(prepare).toHaveBeenCalledTimes(5));
  await act(async () => { work[1].resolve(preview(1)); await work[1].promise; });

  const fast = within(await screen.findByRole('article', { name: '快速视频' }));
  await waitFor(() => expect(prepare).toHaveBeenCalledTimes(5));
  expect(screen.getAllByText('任务解析中')).toHaveLength(4);
  await user.click(fast.getByRole('checkbox', { name: '640 × 360' }));
  await user.click(fast.getByRole('checkbox', { name: '1280 × 720' }));
  const create = screen.getByRole('button', { name: '开始下载' });
  expect(create).toBeEnabled();
  for (const index of [0, 2, 3, 4]) expect(screen.getByRole('checkbox', { name: `选择 ${urls[index]}` })).toBeDisabled();
  await user.click(create);
  const selected = submit.mock.calls[0][0] as DownloadDraftItem[];
  expect(selected.map(item => [item.input, selectedResourceIds(item)])).toEqual([[urls[1], ['small']]]);

  await act(async () => {
    for (const index of [0, 2, 3, 4]) work[index].resolve(preview(index));
    await Promise.all(work.map(item => item.promise));
  });
  for (const index of [0, 2, 3, 4]) {
    expect(discard).not.toHaveBeenCalledWith(`video-page:preview-${index}`);
    expect(screen.getByRole('article', { name: `视频 ${index}` })).toBeVisible();
  }
  expect(discard).not.toHaveBeenCalledWith('video-page:preview-1');
});

it('retains late previews while hidden and restores them without parsing again', async () => {
  let resolve!: (result: ParseDownloadResult) => void;
  const pending = new Promise<ParseDownloadResult>(done => { resolve = done; });
  const discard = vi.fn().mockResolvedValue(undefined);
  const props = {
    placement: 'modal' as const,
    initialInput: 'https://example.test/slow',
    onScan: async () => [{ input: 'https://example.test/slow', valid: true as const, kind: 'web_video' as const }],
    onParse: vi.fn(() => pending), onDiscardPrepared: discard, onSubmitBatch: vi.fn(), onClose: vi.fn(),
  };
  const { rerender } = render(<NewDownloadDialog {...props} open />);
  await waitFor(() => expect(props.onParse).toHaveBeenCalledTimes(1));
  rerender(<NewDownloadDialog {...props} open={false} />);
  await act(async () => {
    resolve({ confirmation: { taskId: 'video-page:late', title: 'Late', resources: [], processing: [], requiresConfirmation: true } });
    await pending;
  });
  expect(discard).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  rerender(<NewDownloadDialog {...props} open />);
  expect(screen.getByText('Late')).toBeVisible();
  expect(props.onParse).toHaveBeenCalledTimes(1);
});

it.each([6, 40])('shows all %i links and a known video while remaining site matching is still pending', async count => {
  const urls = Array.from({ length: count }, (_, index) => `https://example.test/video-${index}`);
  const initial: ScanDownloadResult[] = urls.map((input, index) => ({ input, valid: true, kind: index ? 'direct' : 'web_video' }));
  const matched: ScanDownloadResult[] = urls.map(input => ({ input, valid: true, kind: 'web_video' }));
  let finishScan!: (entries: ScanDownloadResult[]) => void;
  const scanning = new Promise<ScanDownloadResult[]>(resolve => { finishScan = resolve; });
  let finishKnown!: (result: ParseDownloadResult) => void;
  const known = new Promise<ParseDownloadResult>(resolve => { finishKnown = resolve; });
  const preview = (input: string): ParseDownloadResult => ({ confirmation: videoConfirmation({
    mediaId: input, previewId: input, pageUrl: input, title: input === urls[0] ? '先显示的视频' : input, site: 'Example', duration: 10, thumbnail: null,
    formats: [{ id: '360p', width: 640, height: 360, ext: 'mp4', bytes: null, estimated: false }],
  }) });
  const prepare = vi.fn((input: string) => input === urls[0] ? known : Promise.resolve(preview(input)));
  const scan = vi.fn((_input: string, onProgress?: (event: ScanDownloadProgress) => void) => {
    onProgress?.({ entries: initial, pending: urls.slice(1) });
    return scanning;
  });
  const user = userEvent.setup();
  render(<NewDownloadDialog open placement="modal" initialInput={urls.join('\n')} onScan={scan}
    onParse={prepare} onDiscardPrepared={vi.fn().mockResolvedValue(undefined)} onSubmitBatch={vi.fn()} onClose={vi.fn()} />);

  await screen.findByRole('checkbox', { name: `选择 ${urls[count - 1]}` });
  expect(screen.getAllByText('任务解析中')).toHaveLength(count);
  expect(prepare).toHaveBeenCalledTimes(1);
  await act(async () => { finishKnown(preview(urls[0])); await known; });
  expect(await screen.findByRole('article', { name: '先显示的视频' })).toBeVisible();
  expect(screen.getAllByText('任务解析中')).toHaveLength(count - 1);

  expect(screen.getByRole('checkbox', { name: `选择 ${urls[1]}` })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: `移除 ${urls[count - 1]}` }));
  await act(async () => { finishScan(matched); await scanning; });
  await waitFor(() => expect(prepare).toHaveBeenCalledTimes(count - 1));
  await waitFor(() => expect(screen.queryByText('任务解析中')).not.toBeInTheDocument());
  expect(prepare.mock.calls.filter(([input]) => input === urls[0])).toHaveLength(1);
  expect(prepare.mock.calls.some(([input]) => input === urls[count - 1])).toBe(false);
  expect(screen.getByRole('checkbox', { name: `选择 ${urls[1]}` })).toBeChecked();
});

it('presents an indexed external magnet list as downloadable while aria2 metadata is paused', async () => {
  render(<NewDownloadDialog
    open
    placement="modal"
    initialInput="magnet:?xt=urn:btih:external-list"
    onScan={async () => [{ input: 'magnet:?xt=urn:btih:external-list', valid: true, kind: 'magnet' }]}
    onParse={async () => ({ confirmation: {
      taskId: 'external-list', title: '完整文件列表', requiresConfirmation: true, processing: [], isBitTorrent: true, fileListPending: false,
      resources: [
        { id: '1', name: 'one.bin', size: '10 MB', selected: true },
        { id: '2', name: 'two.bin', size: '20 MB', selected: true },
      ],
    } })}
    onDiscardPrepared={vi.fn()}
    onSubmitBatch={vi.fn()}
    onClose={vi.fn()}
  />);

  expect(await screen.findByText('可下载')).toBeVisible();
  expect(screen.queryByText('文件信息已获取，正在同步下载引擎')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '开始下载' })).toBeEnabled();
});

it('shows only the task root direct children by default and keeps deeper directories collapsed', async () => {
  const user = userEvent.setup();
  render(<NewDownloadDialog
    open
    placement="modal"
    initialInput="magnet:?xt=urn:btih:nested"
    onScan={async () => [{ input: 'magnet:?xt=urn:btih:nested', valid: true, kind: 'magnet' }]}
    onParse={async () => ({ confirmation: {
      taskId: 'nested', title: '合集', requiresConfirmation: true, isBitTorrent: true, processing: [],
      resources: [
        { id: 'episode-1', name: 'Season 1/Episode 1/movie.mkv', size: '10 MB', selected: true },
        { id: 'episode-2', name: 'Season 1/Episode 2/movie.mkv', size: '20 MB', selected: true },
        { id: 'poster', name: 'poster.jpg', size: '1 MB', selected: true },
      ],
    } })}
    onDiscardPrepared={vi.fn()}
    onSubmitBatch={vi.fn()}
    onClose={vi.fn()}
  />);

  expect(await screen.findByRole('button', { name: '收起合集' })).toBeVisible();
  expect(screen.getByText('Season 1')).toBeVisible();
  expect(screen.getByText('poster.jpg')).toBeVisible();
  expect(screen.queryByText('Episode 1')).not.toBeInTheDocument();
  expect(screen.queryByText('movie.mkv')).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: '展开目录 Season 1' }));
  expect(screen.getByText('Episode 1')).toBeVisible();
  expect(screen.getByText('Episode 2')).toBeVisible();
  expect(screen.queryByText('movie.mkv')).not.toBeInTheDocument();
});

it.each(['合集', 'Season 1'])('preserves the canonical BT subdirectory %s instead of stripping a matching or common prefix', async directory => {
  const user = userEvent.setup();
  const onSubmitBatch = vi.fn();
  const input = 'magnet:?xt=urn:btih:resource-root';
  render(<NewDownloadDialog open placement="modal" initialInput={input}
    onScan={async () => [{ input, valid: true, kind: 'magnet' }]}
    onParse={async () => ({ confirmation: {
      taskId: 'resource-root', title: '合集', requiresConfirmation: true, isBitTorrent: true, processing: [],
      resources: [
        { id: '7', index: 7, name: `${directory}/episode.mp4`, size: '10 MB', selected: true },
        { id: '12', index: 12, name: `${directory}/readme.txt`, size: '1 KB', selected: false },
      ],
    } })}
    onSubmitBatch={onSubmitBatch} onClose={vi.fn()} />);

  const expand = await screen.findByRole('button', { name: `展开目录 ${directory}` });
  expect(screen.queryByRole('checkbox', { name: '选择 episode.mp4' })).not.toBeInTheDocument();
  await user.click(expand);
  expect(screen.getByRole('checkbox', { name: '选择 episode.mp4' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: '选择 readme.txt' })).not.toBeChecked();
  await user.click(screen.getByRole('button', { name: '开始下载' }));
  expect(onSubmitBatch.mock.calls[0][0][0].result.confirmation.resources).toEqual([
    expect.objectContaining({ id: '7', index: 7, name: `${directory}/episode.mp4`, selected: true }),
    expect.objectContaining({ id: '12', index: 12, name: `${directory}/readme.txt`, selected: false }),
  ]);
});

it.each([
  '/weiran/download/合集/合集/episode.mp4',
  'D:\\Downloads\\合集\\合集\\episode.mp4',
  '\\\\server\\share\\合集\\合集\\episode.mp4',
])('expands a single nested file from an existing BT task using its resource path: %s', async path => {
  const input = 'magnet:?xt=urn:btih:existing-nested';
  render(<NewDownloadDialog open placement="modal" initialInput={input}
    onScan={async () => [{ input, valid: true, kind: 'magnet' }]}
    onParse={async () => ({ duplicate: {
      task: {
        id: 'existing-nested', name: '合集', kind: 'magnet', status: 'downloading', progress: 35,
        files: [{ index: 9, path, resource_relative_path: '合集/episode.mp4', length: 100, completed_length: 35, selected: true }],
      }, state: 'existing_active',
    } })}
    onSubmitBatch={vi.fn()} onClose={vi.fn()} />);

  await userEvent.click(await screen.findByRole('button', { name: '展开目录 合集' }));
  expect(screen.getByRole('checkbox', { name: '选择 episode.mp4' })).toBeDisabled();
  expect(screen.getByTitle('合集/episode.mp4')).toBeVisible();
  expect(screen.queryByTitle(path)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /展开目录 (?:weiran|download|Downloads|server|share)/ })).not.toBeInTheDocument();
});

it('allows ready tasks to submit while pending tasks remain disabled', async () => {
  const user = userEvent.setup();
  let resolveSecond!: (value: unknown) => void;
  const onParse = vi.fn()
    .mockResolvedValueOnce({ confirmation: { taskId: 'ready', title: '已就绪', requiresConfirmation: true, resources: [], processing: [] } })
    .mockReturnValueOnce(new Promise(resolve => { resolveSecond = resolve; }));
  render(<NewDownloadDialog
    open
    placement="modal"
    initialInput={'https://example.test/ready\nhttps://example.test/pending'}
    onScan={async () => [
      { input: 'https://example.test/ready', valid: true, kind: 'direct' },
      { input: 'https://example.test/pending', valid: true, kind: 'direct' }
    ]}
    onParse={onParse}
    onDiscardPrepared={vi.fn()}
    onSubmitBatch={vi.fn()}
    onClose={vi.fn()}
  />);

  expect(await screen.findByText('已就绪')).toBeVisible();
  expect(screen.getByRole('checkbox', { name: '选择 https://example.test/pending' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '开始下载' })).toBeEnabled();
  await act(async () => {
    resolveSecond!({ confirmation: { taskId: 'pending', title: '稍后完成', requiresConfirmation: true, resources: [], processing: [] } });
  });
});

it('keeps the explicit empty new-task command usable inside the unified dialog', async () => {
  const user = userEvent.setup();
  const onScan = vi.fn(async (input: string) => [{ input, valid: true as const, kind: 'direct' as const }]);
  render(<NewDownloadDialog
    open
    placement="modal"
    onScan={onScan}
    onParse={async input => ({ confirmation: { taskId: 'manual', title: 'manual.zip', requiresConfirmation: true, resources: [], processing: [] } })}
    onDiscardPrepared={vi.fn()}
    onSubmitBatch={vi.fn()}
    onClose={vi.fn()}
  />);

  await user.type(screen.getByRole('textbox', { name: '下载内容' }), 'https://example.test/manual.zip');

  expect(await screen.findByText('manual.zip')).toBeVisible();
  expect(onScan).toHaveBeenCalledWith('https://example.test/manual.zip', expect.any(Function));
});

describe('a Gofile share awaiting download confirmation', () => {
  const page = 'https://gofile.io/d/AbC123';
  const parse = async () => ({ browserShare: { provider: 'gofile', page } }) as ParseDownloadResult;

  it.each([false, true])('submits the chosen directory and privacy (%s) before opening a share', async (privateDownload) => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const browseDirectory = vi.fn().mockResolvedValue('D:/Selected');
    render(<NewDownloadDialog open placement="modal" initialInput={page} privacyEnabled
      downloadDirectory="C:/Default" browseDirectory={browseDirectory}
      onScan={async () => [{ input: page, valid: true, kind: 'cloud_share' }]}
      onParse={parse} onSubmitBatch={onSubmit} onClose={vi.fn()} />);
    expect(await screen.findByText(/选择保存目录并新建任务后/)).toBeVisible();
    expect(onSubmit).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '选择目录' }));
    expect(screen.getByRole('textbox', { name: '保存位置' })).toHaveValue('D:/Selected');
    if (privateDownload) {
      await userEvent.click(screen.getByRole('button', { name: '下载选项' }));
      await userEvent.click(screen.getByRole('menuitem', { name: '隐私下载' }));
    } else await userEvent.click(screen.getByRole('button', { name: '开始下载' }));
    expect(onSubmit).toHaveBeenCalledWith(
      [expect.objectContaining({ status: 'browser_share', selected: true, result: { browserShare: { provider: 'gofile', page } } })],
      'D:/Selected', privateDownload, '', 'follow',
    );
  });

  it('shows a failed opening and retains the draft for retry', async () => {
    const onSubmit = vi.fn(async (items: DownloadDraftItem[]) => [{ id: items[0].id, message: 'Window unavailable' }]);
    render(<NewDownloadDialog open initialInput={page}
      onScan={async () => [{ input: page, valid: true, kind: 'cloud_share' }]}
      onParse={parse} onSubmitBatch={onSubmit} onClose={vi.fn()} />);
    await screen.findByText(/选择保存目录并新建任务后/);
    await userEvent.click(screen.getByRole('button', { name: '开始下载' }));
    expect(await screen.findByText('Window unavailable')).toBeVisible();
    expect(screen.getByText('部分内容未添加，请查看对应提示后重试。')).toBeVisible();
    expect(screen.getByRole('button', { name: '开始下载' })).toBeEnabled();
  });
});

describe('new task network defaults', () => {
  it.each(['direct', 'magnet', 'torrent', 'cloud_share'] as const)('follows settings for %s without a network selector', async kind => {
    const user = userEvent.setup();
    const input = 'https://example.test/one';
    const onParse = vi.fn(async () => ({ confirmation: {
      taskId: kind === 'cloud_share' ? `cloud-share://baidu/${'a'.repeat(64)}/${'b'.repeat(64)}` : 'task-one',
      title: '文件一', requiresConfirmation: true,
      resources: [{ id: 'file', name: 'a.zip', size: '10 MB', selected: true }], processing: [],
    } }));
    const onSubmitBatch = vi.fn().mockResolvedValue(undefined);
    render(<NewDownloadDialog open placement="modal" initialInput={input}
      onScan={async () => [{ input, valid: true, kind }]} onParse={onParse}
      onDiscardPrepared={vi.fn()} onSubmitBatch={onSubmitBatch} onClose={vi.fn()} />);
    expect(await screen.findByText('文件一')).toBeVisible();
    expect(onParse).toHaveBeenCalledWith(input, undefined);
    await user.click(screen.getByRole('button', { name: '后处理与密码' }));
    expect(screen.queryByRole('radiogroup', { name: '网络' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /跟随设置|直连|使用代理/ })).not.toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: '后处理与密码' }), 'password: 1234');
    await user.click(screen.getByRole('button', { name: '开始下载' }));
    expect(onSubmitBatch).toHaveBeenCalledTimes(1);
    expect(onSubmitBatch.mock.calls[0].slice(3)).toEqual(['password: 1234', 'follow']);
  });
});

describe('direct retry while parsing', () => {
  const page = 'https://www.bilibili.com/video/BV1na1YBzELQ';
  const parsed = (input: string) => ({ confirmation: { taskId: `task-${input.slice(-4)}`, title: '网球教学', requiresConfirmation: true, resources: [{ id: 'file', name: 'clip.mp4', size: '10 MB', selected: true }], processing: [] } });
  const rejectedByProxy = () => Object.assign(new Error('视频服务器拒绝了请求。当前正在使用代理'), { code: 'video.error.accessDeniedProxy' });

  function renderDialog(onParse: ReturnType<typeof vi.fn>, inputs = [page]) {
    const onSubmitBatch = vi.fn().mockResolvedValue(undefined);
    render(<NewDownloadDialog open placement="modal" initialInput={inputs.join('\n')}
      onScan={async () => inputs.map(input => ({ input, valid: true, kind: input.includes('pan.') ? 'cloud_share' as const : 'direct' as const }))}
      onParse={onParse} onDiscardPrepared={vi.fn()} onSubmitBatch={onSubmitBatch} onClose={vi.fn()} />);
    return onSubmitBatch;
  }

  it('offers a direct retry for a proxy rejection, then parses and submits directly', async () => {
    const user = userEvent.setup();
    const onParse = vi.fn(async (input: string, _code?: string, _probe?: boolean, network?: string) => {
      if (network !== 'direct') throw rejectedByProxy();
      return parsed(input);
    });
    const onSubmitBatch = renderDialog(onParse);
    await user.click(await screen.findByRole('button', { name: '直连重试' }));

    expect(await screen.findByText('网球教学')).toBeVisible();
    expect(onParse).toHaveBeenLastCalledWith(page, undefined, undefined, 'direct');
    expect(screen.queryByRole('radiogroup', { name: '网络' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '开始下载' }));
    expect(onSubmitBatch.mock.calls[0][4]).toBe('direct');
  });

  it('keeps the ordinary retry only for other failures', async () => {
    const onParse = vi.fn(async () => { throw Object.assign(new Error('网络错误'), { code: 'video.error.network' }); });
    renderDialog(onParse);
    expect(await screen.findByRole('button', { name: '重试' })).toBeVisible();
    expect(screen.queryByRole('button', { name: '直连重试' })).not.toBeInTheDocument();
  });

  it('retries ready and failed drafts directly, leaving cloud shares alone', async () => {
    const user = userEvent.setup();
    const share = 'https://pan.example.test/s/1';
    const ready = 'https://example.test/ready';
    const onParse = vi.fn(async (input: string, _code?: string, _probe?: boolean, network?: string) => {
      if (input === share) return { confirmation: { taskId: `cloud-share://baidu/${'a'.repeat(64)}/${'b'.repeat(64)}`, title: '网盘分享', requiresConfirmation: true, resources: [], processing: [] } };
      if (input === page && network !== 'direct') throw rejectedByProxy();
      return parsed(input);
    });
    renderDialog(onParse, [page, ready, share]);
    expect(await screen.findByText('网球教学')).toBeVisible();
    expect(await screen.findByText('网盘分享')).toBeVisible();
    expect(onParse).toHaveBeenCalledTimes(3);

    await user.click(await screen.findByRole('button', { name: '直连重试' }));
    await waitFor(() => expect(onParse).toHaveBeenCalledTimes(5));
    expect(onParse).toHaveBeenCalledWith(page, undefined, undefined, 'direct');
    expect(onParse).toHaveBeenCalledWith(ready, undefined, undefined, 'direct');
    expect(onParse.mock.calls.filter(([input]) => input === share)).toHaveLength(1);
  });

  it.each(['submit', 'clear', 'replace'] as const)('follows settings for a new batch after %s', async action => {
    const user = userEvent.setup();
    const next = 'https://example.test/next';
    const onParse = vi.fn(async (input: string, _code?: string, _probe?: boolean, network?: string) => {
      if (input === page && network !== 'direct') throw rejectedByProxy();
      return parsed(input);
    });
    const onSubmitBatch = vi.fn().mockResolvedValue(undefined);
    render(<NewDownloadDialog open placement="modal" initialInput={page}
      onScan={async input => [{ input, valid: true, kind: 'direct' }]}
      onParse={onParse} onDiscardPrepared={vi.fn()} onSubmitBatch={onSubmitBatch} onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: '直连重试' }));
    await screen.findByText('网球教学');
    if (action === 'submit') {
      await user.click(screen.getByRole('button', { name: '开始下载' }));
      expect(onSubmitBatch.mock.calls[0][4]).toBe('direct');
    } else if (action === 'clear') {
      await user.click(screen.getByRole('button', { name: '清空' }));
    }
    const source = screen.getByRole('textbox', { name: '下载内容' });
    await user.clear(source);
    await user.type(source, next);
    await waitFor(() => expect(onParse).toHaveBeenLastCalledWith(next, undefined));
    await screen.findByText('网球教学');
    await user.click(screen.getByRole('button', { name: '开始下载' }));
    expect(onSubmitBatch.mock.lastCall?.[4]).toBe('follow');
  });
});

describe('v009 resumable composer', () => {
  const prepared = (id: string): ParseDownloadResult => ({ confirmation: {
    taskId: id, title: id, requiresConfirmation: true, resources: [{ id: `${id}-file`, name: `${id}.zip`, selected: true, size: '1 MB' }], processing: [],
  } });
  const scan = async (input: string): Promise<ScanDownloadResult[]> => input.split('\n').map(input => ({ input, valid: true, kind: 'direct' }));

  it('follows the real paste, file selection, and destination steps without requiring a tour action', async () => {
    const props = { showGuide: true, onScan: scan, onParse: async (input: string) => prepared(input), onSubmitBatch: vi.fn(), onClose: vi.fn() };
    const { rerender } = render(<NewDownloadDialog open {...props} />);
    const guide = screen.getByRole('region', { name: '新手引导' });
    const currentStep = () => within(guide).getAllByRole('listitem').find(item => item.getAttribute('aria-current') === 'step');
    expect(currentStep()).toHaveTextContent('粘贴链接');
    expect(within(guide).getByRole('status')).toHaveTextContent('可以粘贴多条');

    rerender(<NewDownloadDialog open {...props} initialInput="file" inputRequestId={1} />);
    await screen.findByText('file');
    expect(currentStep()).toHaveTextContent('确认文件');
    expect(screen.getByRole('button', { name: '开始下载' })).toBeEnabled();
    await userEvent.click(screen.getByRole('textbox', { name: '保存位置' }));
    expect(currentStep()).toHaveTextContent('保存并下载');
    expect(within(guide).getAllByRole('listitem').slice(0, 2).every(item => item.hasAttribute('data-done'))).toBe(true);
    await userEvent.click(screen.getByRole('checkbox', { name: '全选可下载项' }));
    expect(currentStep()).toHaveTextContent('确认文件');
    expect(within(guide).getByRole('status')).toHaveTextContent('勾选右侧需要下载的项目');
  });

  it('guides a shared link from access code verification to file selection', async () => {
    const user = userEvent.setup();
    const onParse = async (_input: string, code?: string): Promise<ParseDownloadResult> => code
      ? prepared('cloud-share://ready')
      : { shareAccessCodeRequired: { provider: 'quark', message: 'Enter code' } };
    render(<NewDownloadDialog open showGuide guideTopic="share" onScan={scan} onParse={onParse} onSubmitBatch={vi.fn()} onClose={vi.fn()} />);
    const hint = screen.getByRole('status');
    expect(hint).toHaveTextContent('网盘分享链接');
    await user.paste('https://pan.quark.cn/s/example');
    const verify = await screen.findByRole('button', { name: '验证' });
    expect(hint).toHaveTextContent('输入提取码');
    await user.type(screen.getByLabelText(/访问码/), 'abcd');
    await user.click(verify);
    await waitFor(() => expect(hint).toHaveTextContent('勾选分享文件'));
    await user.click(screen.getByRole('textbox', { name: '保存位置' }));
    expect(hint).toHaveTextContent('开始下载');
  });

  it('dismisses the guide without closing or clearing the composer and supports a replay', async () => {
    const onDismissGuide = vi.fn(), onClose = vi.fn();
    const props = { initialInput: 'file', onScan: scan, onParse: async (input: string) => prepared(input), onSubmitBatch: vi.fn(), onClose, onDismissGuide };
    const { rerender } = render(<NewDownloadDialog open showGuide {...props} />);
    await screen.findByText('file');
    await userEvent.click(screen.getByRole('button', { name: '关闭引导' }));
    expect(onDismissGuide).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: '新手引导' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '下载内容' })).toHaveFocus();
    expect(screen.getByRole('textbox', { name: '下载内容' })).toHaveValue('file');
    rerender(<NewDownloadDialog open={false} showGuide={false} {...props} />);
    rerender(<NewDownloadDialog open showGuide={false} {...props} />);
    expect(screen.queryByRole('region', { name: '新手引导' })).not.toBeInTheDocument();
    rerender(<NewDownloadDialog open showGuide {...props} />);
    expect(screen.getByRole('region', { name: '新手引导' })).toBeVisible();
  });

  it('preserves onboarding and the fixed error after a partial failure until all remaining tasks are accepted', async () => {
    const onDismissGuide = vi.fn(), onClose = vi.fn();
    let attempts = 0;
    const submit = vi.fn(async (items: DownloadDraftItem[]) => ++attempts === 1
      ? [{ id: items.find(item => item.input === 'failed')!.id, message: 'Disk unavailable' }] : []);
    render(<NewDownloadDialog open showGuide initialInput={'accepted\nfailed'} onScan={scan} onParse={async input => prepared(input)} onSubmitBatch={submit} onClose={onClose} onDismissGuide={onDismissGuide} />);
    await screen.findByText('failed');
    await userEvent.click(screen.getByRole('button', { name: '开始下载' }));
    expect(await screen.findByText('Disk unavailable')).toBeVisible();
    expect(screen.getByRole('region', { name: '新手引导' })).toBeVisible();
    expect(screen.getByText('部分内容未添加，请查看对应提示后重试。')).toBeVisible();
    expect(onDismissGuide).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '开始下载' }));
    expect(onDismissGuide).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps the guide active while a browser share awaits capture and completes it on a real capture', async () => {
    const page = 'https://gofile.io/d/AbC123';
    const onDismissGuide = vi.fn(), onClose = vi.fn();
    const props = { showGuide: true, initialInput: page, onScan: scan,
      onParse: async (): Promise<ParseDownloadResult> => ({ browserShare: { provider: 'gofile', page } }),
      onSubmitBatch: async (items: DownloadDraftItem[]) => [{ id: items[0].id, message: 'Awaiting capture', pending: true }], onClose, onDismissGuide };
    const { rerender } = render(<NewDownloadDialog open {...props} browserShareSignals={[]} />);
    await screen.findByText(/选择保存目录并新建任务后/);
    await userEvent.click(screen.getByRole('button', { name: '开始下载' }));
    expect(onDismissGuide).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('已打开的分享页');
    rerender(<NewDownloadDialog open {...props} browserShareSignals={[{ id: 1, kind: 'finished', sharePage: page }]} />);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(onDismissGuide).toHaveBeenCalledOnce();
  });

  it('retains only failed and unfinished source entries after a partial submission', async () => {
    const onClose = vi.fn();
    const submit = vi.fn(async (items: DownloadDraftItem[]) => [{ id: items.find(item => item.input === 'failed')!.id, message: 'Disk unavailable' }]);
    const parse = vi.fn(async (input: string) => input === 'needs-code'
      ? { shareAccessCodeRequired: { provider: 'quark', message: 'Enter code' } } as ParseDownloadResult : prepared(input));
    const props = { initialInput: 'accepted\nfailed\nneeds-code', onScan: scan, onParse: parse, onSubmitBatch: submit, onClose };
    const { rerender } = render(<NewDownloadDialog open {...props} />);
    await screen.findByText('accepted');
    await userEvent.click(screen.getByRole('button', { name: '开始下载' }));
    expect(submit.mock.calls[0][0].map(item => item.input)).toEqual(['accepted', 'failed']);
    expect(screen.getByRole('textbox', { name: '下载内容' })).toHaveValue('failed\nneeds-code');
    expect(screen.getByText('Disk unavailable')).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
    rerender(<NewDownloadDialog open={false} {...props} />);
    rerender(<NewDownloadDialog open {...props} />);
    expect(screen.getByRole('textbox', { name: '下载内容' })).toHaveValue('failed\nneeds-code');
    expect(parse).toHaveBeenCalledTimes(3);
  });

  it('waits for real provider authorization then reparses only its waiting rows', async () => {
    let finish!: () => void;
    const onAuthorize = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    let authorized = false;
    const parse = vi.fn(async (input: string): Promise<ParseDownloadResult> => input === 'share' && !authorized
      ? { shareAuthorizationRequired: { provider: 'quark', reason: 'not_authorized' } } : prepared(input));
    render(<NewDownloadDialog open initialInput={'share\nfile'} onScan={scan} onParse={parse} onAuthorize={onAuthorize} onSubmitBatch={vi.fn()} onClose={vi.fn()} />);
    await userEvent.click(await screen.findByRole('button', { name: '去授权' }));
    expect(onAuthorize).toHaveBeenCalledWith('quark');
    expect(parse).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: '开始下载' })).toBeEnabled();
    await act(async () => { authorized = true; finish(); });
    await screen.findByText('share');
    expect(parse.mock.calls.map(([input]) => input)).toEqual(['share', 'file', 'share']);
  });

  it('preserves a cancelled authorization and shows the result in the fixed feedback region', async () => {
    render(<NewDownloadDialog open initialInput="share" onScan={scan}
      onParse={async () => ({ shareAuthorizationRequired: { provider: 'quark', reason: 'not_authorized' } })}
      onAuthorize={async () => { throw new Error('Authorization cancelled'); }} onSubmitBatch={vi.fn()} onClose={vi.fn()} />);
    await userEvent.click(await screen.findByRole('button', { name: '去授权' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Authorization cancelled');
    expect(screen.getByRole('button', { name: '去授权' })).toBeEnabled();
    expect(screen.getByRole('textbox', { name: '下载内容' })).toHaveValue('share');
  });

  it('adds externally injected input without losing a pending access code', async () => {
    const parse = vi.fn(async (input: string): Promise<ParseDownloadResult> => input === 'share'
      ? { shareAccessCodeRequired: { provider: 'quark', message: 'Enter code' } } : prepared(input));
    const props = { onScan: scan, onParse: parse, onSubmitBatch: vi.fn(), onClose: vi.fn() };
    const { rerender } = render(<NewDownloadDialog open initialInput="share" inputRequestId={1} {...props} />);
    const code = await screen.findByLabelText('share访问码');
    await userEvent.type(code, '1234');
    rerender(<NewDownloadDialog open initialInput="file" inputRequestId={2} {...props} />);
    await screen.findByText('file');
    expect(screen.getByLabelText('share访问码')).toHaveValue('1234');
    expect(screen.getByRole('textbox', { name: '下载内容' })).toHaveValue('share\nfile');
    expect(parse).toHaveBeenCalledTimes(2);
  });

  it('uses one create action and sends an edited path with the privacy choice', async () => {
    const submit = vi.fn();
    render(<NewDownloadDialog open initialInput="file" onScan={scan} onParse={async input => prepared(input)} privacyEnabled
      onSubmitBatch={submit} downloadDirectory="/Downloads" onClose={vi.fn()} />);
    await screen.findByText('file');
    await userEvent.clear(screen.getByRole('textbox', { name: '保存位置' }));
    await userEvent.type(screen.getByRole('textbox', { name: '保存位置' }), '/Archives');
    await userEvent.click(screen.getByRole('button', { name: '下载选项' }));
    await userEvent.click(screen.getByRole('menuitem', { name: '隐私下载' }));
    expect(submit).toHaveBeenCalledWith(expect.any(Array), '/Archives', true, '', 'follow');
  });

  it('does not dismiss the composer when Escape closes feedback details', async () => {
    const close = vi.fn();
    render(<NewDownloadDialog open placement="modal" initialInput="file" onScan={scan} onParse={async input => prepared(input)}
      onSubmitBatch={async () => { throw new Error('Cannot submit'); }} onClose={close} />);
    await userEvent.click(await screen.findByRole('button', { name: '开始下载' }));
    await userEvent.click(await screen.findByRole('button', { name: '查看详情' }));
    expect(screen.getByRole('dialog', { name: '详细信息' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: '详细信息' })).not.toBeInTheDocument();
    expect(close).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(close).toHaveBeenCalledOnce();
  });
});
