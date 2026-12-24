import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ParseConfirmDialog } from './ParseConfirmDialog';
import { cloudCatalog } from '../test/cloudCatalog';
import { t } from '../i18n';

const cloudApi = vi.hoisted(() => ({ getCloudProviderCatalog: vi.fn() }));
vi.mock('../lib/cloudApi', () => cloudApi);

beforeEach(() => {
  cloudApi.getCloudProviderCatalog.mockReset();
  cloudApi.getCloudProviderCatalog.mockResolvedValue(cloudCatalog);
});

const result = {
  taskId: 'task-1', requiresConfirmation: true,
  resources: [
    { id: 'a', name: 'part-01.zip', size: '1.2 GB', selected: true },
    { id: 'b', name: 'part-02.zip', size: '1.2 GB', selected: true }
  ],
  processing: ['解压分卷并合并'],
  discoveredPassword: 'pass-123'
};

it('keeps discovered password masked until the user reveals it', async () => {
  const user = userEvent.setup();
  render(<ParseConfirmDialog result={result} onConfirm={() => {}} onSelectionChange={() => {}} onClose={() => {}} />);
  expect(screen.queryByText('pass-123')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /查看 后处理与密码/ }));
  expect(screen.queryByText('pass-123')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '显示' }));
  expect(screen.getByText('pass-123')).toBeVisible();
});

it('labels BitTorrent confirmation choices as select-file semantics', () => {
  render(<ParseConfirmDialog result={{ ...result, isBitTorrent: true }} onConfirm={() => {}} onSelectionChange={() => {}} onClose={() => {}} />);
  expect(screen.getByRole('heading', { name: '新建下载' })).toBeVisible();
  expect(screen.getAllByText('已选 2 / 2 个文件')).toHaveLength(2);
  expect(screen.getByRole('button', { name: /立即下载 2/ })).toBeVisible();
});

it('offers a private download action only while privacy download is enabled', async () => {
  const user = userEvent.setup();
  const onConfirm = vi.fn();
  render(<ParseConfirmDialog result={result} privacyEnabled onConfirm={onConfirm} onSelectionChange={() => {}} onClose={() => {}} />);

  expect(screen.getByRole('checkbox', { name: t('composer.privacy') })).toBeVisible();
  await user.click(screen.getByRole('checkbox', { name: t('composer.privacy') }));
  await user.click(screen.getByRole('button', { name: /立即下载 2/ }));
  expect(onConfirm).toHaveBeenCalledWith(['a', 'b'], undefined, true);
});

it('allows a direct single-file confirmation without parsed file metadata', async () => {
  const user = userEvent.setup();
  const onConfirm = vi.fn();
  render(<ParseConfirmDialog
    privacyEnabled
    result={{ taskId: 'single-file', title: 'archive.zip', resources: [], processing: [] }}
    onConfirm={onConfirm}
    onSelectionChange={() => {}}
    onClose={() => {}}
  />);

  await user.click(screen.getByRole('checkbox', { name: t('composer.privacy') }));
  await user.click(screen.getByRole('button', { name: /立即下载 1/ }));

  expect(onConfirm).toHaveBeenCalledWith([], undefined, true);
});

it('offers an editable destination and commits a folder selected from the shared list', async () => {
  const user = userEvent.setup();
  const onConfirm = vi.fn();
  render(<ParseConfirmDialog result={result} downloadDirectory="/Downloads"
    directoryOptions={[{ value: '/Documents', label: t('ui.directory.documents') }]}
    onConfirm={onConfirm} onSelectionChange={() => {}} onClose={() => {}} />);
  const destination = screen.getByRole('textbox', { name: t('composer.destination') });
  expect(destination).toHaveValue('/Downloads');
  expect(destination.closest('.vd-path-field')).not.toBeNull();
  await user.click(screen.getByRole('combobox', { name: t('ui.directoryOptions') }));
  await user.click(screen.getByRole('option', { name: t('ui.directory.documents') }));
  expect(destination).toHaveValue('/Documents');
  await user.click(screen.getByRole('button', { name: /立即下载 2/ }));
  expect(onConfirm).toHaveBeenCalledWith(expect.any(Array), '/Documents');
});

it('offers a compact file-selection toolbar with select-all controls', async () => {
  const user = userEvent.setup();
  const onSelectionChange = vi.fn();
  render(<ParseConfirmDialog result={{ ...result, isBitTorrent: true }} onConfirm={() => {}} onSelectionChange={onSelectionChange} onClose={() => {}} />);

  expect(screen.getByRole('checkbox', { name: '全选文件' })).toBeChecked();
  expect(screen.getAllByText('已选 2 / 2 个文件')).toHaveLength(2);

  await user.click(screen.getByRole('checkbox', { name: '全选文件' }));
  expect(onSelectionChange).toHaveBeenCalledWith([]);
});

it('keeps selection controls hidden while BitTorrent metadata is loading', () => {
  render(<ParseConfirmDialog result={{ ...result, resources: [], isBitTorrent: true }} onConfirm={() => {}} onSelectionChange={() => {}} onClose={() => {}} />);

  expect(screen.getAllByText('正在获取文件信息…')).toHaveLength(2);
  expect(screen.queryByRole('checkbox', { name: '全选文件' })).not.toBeInTheDocument();
});

it.each(['quark', 'pikpak', 'baidu', 'tianyi', 'aliyun', 'xunlei', 'uc'])('shows the %s share file list directly without a redundant summary', (provider) => {
  render(<ParseConfirmDialog
    result={{ ...result, title: '网盘分享文件', taskId: `cloud-share://${provider}/${'a'.repeat(64)}/${'b'.repeat(64)}` }}
    onConfirm={() => {}}
    onSelectionChange={() => {}}
    onClose={() => {}}
  />);

  expect(screen.queryByText('网盘分享文件')).not.toBeInTheDocument();
  expect(screen.queryByText('必要时会自动转存后下载')).not.toBeInTheDocument();
  expect(screen.getAllByText('已选 2 / 2 个文件')).toHaveLength(1);
  expect(screen.getByRole('checkbox', { name: '选择 part-01.zip' })).toBeChecked();
  expect(screen.queryByText('pass-123')).not.toBeInTheDocument();
});

it.each([{ processing: [] }, { processing: [' ', '\n'] }])('hides empty post-processing and password content: %j', ({ processing }) => {
  render(<ParseConfirmDialog result={{ ...result, processing, discoveredPassword: ' ' }} onConfirm={() => {}} onSelectionChange={() => {}} onClose={() => {}} />);
  expect(screen.queryByRole('button', { name: /后处理与密码/ })).not.toBeInTheDocument();
});

it('removes expanded processing content when the next result has none', async () => {
  const user = userEvent.setup();
  const props = { onConfirm: vi.fn(), onSelectionChange: vi.fn(), onClose: vi.fn() };
  const { rerender } = render(<ParseConfirmDialog result={result} {...props} />);
  await user.click(screen.getByRole('button', { name: /查看 后处理与密码/ }));
  expect(screen.getByText('解压分卷并合并')).toBeVisible();
  rerender(<ParseConfirmDialog result={{ ...result, taskId: 'empty', processing: [], discoveredPassword: undefined }} {...props} />);
  expect(screen.queryByRole('button', { name: /后处理与密码/ })).not.toBeInTheDocument();
  expect(screen.getByRole('dialog').querySelector('.processing-summary')).toBeNull();
});

it('uses the resolved torrent title and relative paths, formats byte sizes, and lets the user choose this task destination', async () => {
  const user = userEvent.setup();
  const onConfirm = vi.fn();
  const browseDirectory = vi.fn().mockResolvedValue('E:\\Media');
  render(<ParseConfirmDialog
    result={{ ...result, title: '合集', resources: [
      { id: 'a', name: 'episode.mp4', size: '0 B / 168996012 B', selected: true },
      { id: 'b', name: 'readme.txt', size: '136 B', selected: true }
    ], isBitTorrent: true }}
    downloadDirectory={'D:\\'}
    browseDirectory={browseDirectory}
    onConfirm={onConfirm}
    onSelectionChange={() => {}}
    onClose={() => {}}
  />);

  expect(screen.getByText('合集')).toBeVisible();
  expect(screen.getByText('episode.mp4')).toBeVisible();
  expect(screen.queryByText('D://合集/episode.mp4')).not.toBeInTheDocument();
  expect(screen.getByText('161.2 MB')).toBeVisible();

  await user.click(screen.getByRole('button', { name: '选择目录' }));
  expect(browseDirectory).toHaveBeenCalledWith('D:\\');
  expect(screen.getByRole('textbox', { name: t('composer.destination') })).toHaveValue('E:\\Media');
  await user.click(screen.getByRole('button', { name: /立即下载 2/ }));
  expect(onConfirm).toHaveBeenCalledWith(['a', 'b'], 'E:\\Media');
});


it.each(['合集', 'Season 1', 'example/download'])('preserves canonical BT resource paths under %s without deriving a title or removing a destination prefix', async directory => {
  const onSelectionChange = vi.fn();
  render(<ParseConfirmDialog
    result={{ ...result, title: '合集', isBitTorrent: true, resources: [
      { id: '7', name: `${directory}/episode.mp4`, size: '10 MB', selected: true },
      { id: '12', name: `${directory}/readme.txt`, size: '1 KB', selected: false },
    ] }}
    downloadDirectory="/example/download" onConfirm={vi.fn()} onSelectionChange={onSelectionChange} onClose={vi.fn()}
  />);

  expect(screen.getByText('合集')).toBeVisible();
  expect(screen.getByRole('checkbox', { name: `选择 ${directory}/episode.mp4` })).toBeChecked();
  await userEvent.click(screen.getByRole('checkbox', { name: `选择 ${directory}/readme.txt` }));
  expect(onSelectionChange).toHaveBeenCalledWith(['7', '12']);
});

it('keeps the real prepared selection and displays submission failure in its fixed feedback slot', async () => {
  const onConfirm = vi.fn().mockRejectedValueOnce(new Error('Destination unavailable')).mockResolvedValueOnce(undefined);
  render(<ParseConfirmDialog result={result} downloadDirectory="/Downloads" onConfirm={onConfirm} onSelectionChange={vi.fn()} onClose={vi.fn()} />);
  await userEvent.click(screen.getByRole('button', { name: /立即下载 2/ }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Destination unavailable');
  expect(screen.getByRole('checkbox', { name: '选择 part-01.zip' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: '选择 part-02.zip' })).toBeChecked();
  await userEvent.click(screen.getByRole('button', { name: /立即下载 2/ }));
  expect(onConfirm).toHaveBeenNthCalledWith(2, ['a', 'b'], undefined);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('submits once and keeps fields fixed while allowing the window to close', async () => {
  let finish!: () => void;
  const onConfirm = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const onClose = vi.fn();
  render(<ParseConfirmDialog result={result} privacyEnabled onConfirm={onConfirm} onSelectionChange={vi.fn()} onClose={onClose} />);
  await userEvent.dblClick(screen.getByRole('button', { name: /立即下载 2/ }));
  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('checkbox', { name: '选择 part-01.zip' })).toBeDisabled();
  expect(screen.getByRole('textbox', { name: t('composer.destination') })).toBeDisabled();
  expect(screen.getByRole('button', { name: '关闭确认窗口' })).toBeEnabled();
  await userEvent.keyboard('{Escape}');
  expect(onClose).toHaveBeenCalledOnce();
  await act(async () => { finish(); });
  expect(screen.getByRole('button', { name: /立即下载 2/ })).toBeEnabled();
});


it('asks for a file selection without implying that parsed metadata is still loading', () => {
  render(<ParseConfirmDialog result={{ ...result, resources: result.resources.map(resource => ({ ...resource, selected: false })) }} onConfirm={vi.fn()} onSelectionChange={vi.fn()} onClose={vi.fn()} />);
  expect(screen.getByRole('status')).toHaveTextContent('请选择要下载的文件');
  expect(screen.queryByText('正在获取文件信息…')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /立即下载 0/ })).toBeDisabled();
});

describe('unofficial share interface notice', () => {
  const shareResult = (provider: string, shareRootDirectory?: boolean) => ({ ...result, taskId: `cloud-share://${provider}/plan/entry`, shareRootDirectory, processing: [] });
  const catalogWith = (provider: string, scope: 'none' | 'all' | 'folders') => cloudCatalog.map((descriptor) => ({ ...descriptor, publicSharesUnofficial: descriptor.provider === provider ? scope : 'none' as const }));
  const renderShare = (value: ReturnType<typeof shareResult>) => render(<ParseConfirmDialog result={value} onConfirm={() => {}} onSelectionChange={() => {}} onClose={() => {}} />);

  it('notes every share of a provider declared unofficial for all shares', async () => {
    cloudApi.getCloudProviderCatalog.mockResolvedValue(catalogWith('quark', 'all'));
    renderShare(shareResult('quark', false));
    expect(await screen.findByText('非官方接口，可能失效')).toBeVisible();
  });

  it('notes only folder shares of a provider declared unofficial for folders', async () => {
    cloudApi.getCloudProviderCatalog.mockResolvedValue(catalogWith('quark', 'folders'));
    const folder = renderShare(shareResult('quark', true));
    expect(await screen.findByText('非官方接口，可能失效')).toBeVisible();
    folder.unmount();
    renderShare(shareResult('quark', false));
    await waitFor(() => expect(cloudApi.getCloudProviderCatalog).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('非官方接口，可能失效')).not.toBeInTheDocument();
  });

  it('shows nothing for providers without the declaration or for non-share tasks', async () => {
    renderShare(shareResult('quark', true));
    await waitFor(() => expect(cloudApi.getCloudProviderCatalog).toHaveBeenCalled());
    expect(screen.queryByText('非官方接口，可能失效')).not.toBeInTheDocument();
  });

  it('stays quiet when the catalog cannot be read', async () => {
    cloudApi.getCloudProviderCatalog.mockRejectedValue(new Error('offline'));
    renderShare(shareResult('quark', true));
    await waitFor(() => expect(cloudApi.getCloudProviderCatalog).toHaveBeenCalled());
    expect(screen.queryByText('非官方接口，可能失效')).not.toBeInTheDocument();
  });
});
