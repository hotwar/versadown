import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { App } from './App';
import { guideDismissedKey } from './components/GettingStarted';
import './styles.css';
import './styles/index.css';

const cloudApiMocks = vi.hoisted(() => ({
  getCloudProviderCatalog: vi.fn().mockImplementation(async () => (await import('./test/cloudCatalog')).cloudCatalog),
  getCloudAuthorizationCapabilities: vi.fn().mockImplementation((provider: string) => Promise.resolve({ provider, web: true, password: false })),
  beginCloudAuthorization: vi.fn(),
  completeCloudAuthorization: vi.fn(),
  subscribeCloudAuthorization: vi.fn().mockResolvedValue(() => {}),
  getCompletedCloudAuthorization: vi.fn().mockResolvedValue(null),
  reauthorizeFailedCloudTask: vi.fn(),
  loginCloudWithPassword: vi.fn(),
  loginMega: vi.fn(),
  getSavedCloudCredentials: vi.fn().mockResolvedValue(null),
  getCloudAccount: vi.fn().mockRejectedValue({ code: 'not_authorized', message: '未授权' }),
  getCloudAccountCapacity: vi.fn().mockImplementation((provider: string) => Promise.resolve({
    provider,
    accountId: `${provider}-account`,
    capacity: { kind: 'limited', totalBytes: 100, usedBytes: 25 },
    updatedAt: 1
  })),
  subscribeCloudCapacityInvalidated: vi.fn().mockResolvedValue(() => {}),
  listCloudDirectory: vi.fn(),
  searchCloudNames: vi.fn(),
  createCloudDirectory: vi.fn(),
  renameCloudFile: vi.fn(),
  moveCloudFiles: vi.fn(),
  copyCloudFiles: vi.fn(),
  trashCloudFiles: vi.fn(),
  deleteCloudFiles: vi.fn(),
  restoreCloudFiles: vi.fn(),
  createCloudShare: vi.fn(),
  listCloudShares: vi.fn().mockResolvedValue([]),
  cancelCloudShares: vi.fn(),
  downloadCloudFile: vi.fn(),
  downloadCloudDirectory: vi.fn(),
  logoutCloud: vi.fn(),
  pickAndUploadFiles: vi.fn(),
  pickAndUploadDirectory: vi.fn()
}));

vi.mock('./lib/cloudApi', () => cloudApiMocks);

beforeEach(() => window.localStorage.setItem(guideDismissedKey, 'true'));

it('places authorized cloud submenus below My Cloud and opens their files from any main view', async () => {
  const user = userEvent.setup();
  cloudApiMocks.getCloudAccount.mockClear();
  cloudApiMocks.getCloudAccount.mockImplementation((provider: string) => ['quark', 'pikpak'].includes(provider)
    ? Promise.resolve({ provider, id: `${provider}-account`, displayName: provider, authMethod: 'web' })
    : Promise.reject({ code: 'not_authorized' }));
  cloudApiMocks.listCloudDirectory.mockImplementation((provider: string) => Promise.resolve({ id: '0', items: [{ id: `${provider}-file`, parentId: '0', name: `${provider}-sample.txt`, kind: 'file', size: 10 }] }));
  try {
    render(<App />);
    const navigation = screen.getByRole('navigation', { name: '主导航' });
    const quark = await within(navigation).findByRole('button', { name: '夸克网盘' }, { timeout: 5000 });
    const pikpak = within(navigation).getByRole('button', { name: 'PikPak 网盘' });
    const labels = within(navigation).getAllByRole('button').map(button => button.textContent);
    expect(labels.indexOf('夸克网盘')).toBeGreaterThan(labels.indexOf('我的网盘'));
    expect(labels.indexOf('PikPak 网盘')).toBeLessThan(labels.indexOf('设置'));
    expect(quark.querySelector('svg')).toBeNull();
    expect(quark.closest('.cloud-provider-navigation')).not.toBeNull();
    expect(quark).not.toHaveAttribute('aria-current');

    await user.click(quark);
    expect(await screen.findByText('quark-sample.txt')).toBeVisible();
    expect(quark).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('tablist', { name: '我的网盘标签' })).not.toBeInTheDocument();
    await user.click(pikpak);
    expect(await screen.findByText('pikpak-sample.txt')).toBeVisible();
    expect(pikpak).toHaveAttribute('aria-current', 'page');
    expect(quark).not.toHaveAttribute('aria-current');

    await user.click(within(navigation).getByRole('button', { name: /任务/ }));
    expect(pikpak).toBeVisible();
    expect(pikpak).not.toHaveAttribute('aria-current');
    await user.click(within(navigation).getByRole('button', { name: '我的网盘' }));
    expect(screen.getByRole('region', { name: '网盘管理' })).toBeVisible();
    expect(within(navigation).getByRole('button', { name: '我的网盘' })).toHaveAttribute('aria-current', 'page');
    expect(cloudApiMocks.getCloudAccount).toHaveBeenCalledTimes(9);
  } finally {
    cloudApiMocks.getCloudAccount.mockRejectedValue({ code: 'not_authorized', message: '未授权' });
  }
});

it('adds a sidebar cloud submenu after authorization and removes it after logout', async () => {
  const user = userEvent.setup();
  cloudApiMocks.getCloudAccount.mockRejectedValue({ code: 'not_authorized' });
  cloudApiMocks.beginCloudAuthorization.mockResolvedValue({ provider: 'quark', windowLabel: '登录', instructions: '完成登录' });
  cloudApiMocks.completeCloudAuthorization.mockResolvedValue({ provider: 'quark', id: 'new-account', displayName: 'new-user', authMethod: 'web' });
  cloudApiMocks.logoutCloud.mockResolvedValue(undefined);
  render(<App />);
  const navigation = screen.getByRole('navigation', { name: '主导航' });
  await user.click(within(navigation).getByRole('button', { name: '我的网盘' }));
  expect(within(navigation).queryByRole('button', { name: '夸克网盘' })).not.toBeInTheDocument();
  const row = await screen.findByRole('row', { name: /夸克网盘/ });
  await user.click(within(row).getByRole('button', { name: '授权' }));
  const card = await screen.findByRole('dialog', { name: '夸克网盘账号授权' });
  await user.click(within(card).getByRole('button', { name: '使用网页授权' }));
  await user.click(await screen.findByRole('button', { name: '我已完成授权' }));
  expect(await within(navigation).findByRole('button', { name: '夸克网盘' })).toBeVisible();
  expect(within(navigation).getAllByRole('button', { name: '夸克网盘' })).toHaveLength(1);
  await user.click(within(screen.getByRole('row', { name: /夸克网盘/ })).getByRole('button', { name: '登出' }));
  await user.click(screen.getByRole('button', { name: '确认登出' }));
  await waitFor(() => expect(within(navigation).queryByRole('button', { name: '夸克网盘' })).not.toBeInTheDocument());
  expect(screen.getByRole('region', { name: '网盘管理' })).toBeVisible();
});

it('renders the compact download-manager layout without browser navigation controls', async () => {
  render(<App />);
  expect(screen.getByRole('heading', { name: '下载任务', level: 1 })).toBeVisible();
  const create = screen.getByRole('button', { name: '新建下载', exact: true });
  const search = screen.getByRole('button', { name: '搜索任务', exact: true });
  expect(create).toBeVisible();
  expect(create).toHaveTextContent('新建下载');
  expect(search).toBeVisible();
  expect(search.nextElementSibling).toBe(create);
  expect(create).toBe(create.closest('.workspace-top-actions')?.lastElementChild);
  expect(screen.getByRole('tab', { name: /全部/ })).toBeVisible();
  expect(screen.getByRole('tab', { name: /下载中/ })).toBeVisible();
  expect(screen.getByRole('tab', { name: /完成/ })).toBeVisible();
  expect(screen.getByRole('tab', { name: /异常/ })).toBeVisible();
  expect(screen.queryByRole('tab', { name: /回收站/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '后退' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '前进' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '刷新' })).not.toBeInTheDocument();
  await waitFor(() => expect(document.querySelector('.cloud-workspace-recovering')).not.toBeInTheDocument());
});

it('prevents selecting application chrome while keeping editable text selectable', async () => {
  render(<App />);

  const appShell = document.querySelector('.app-shell');
  const searchIcon = screen.getByRole('button', { name: '搜索任务' });
  expect(appShell).toHaveStyle({ userSelect: 'none' });
  expect(appShell).toContainElement(within(screen.getByRole('navigation', { name: '主导航' })).getByText('下载任务'));
  expect(appShell).toContainElement(searchIcon);
  fireEvent.click(searchIcon);
  expect(screen.getByRole('searchbox', { name: '搜索任务' })).toBeEnabled();
  await waitFor(() => expect(document.querySelector('.cloud-workspace-recovering')).not.toBeInTheDocument());
});

it('leaves quick input to the independent native launcher window', async () => {
  render(<App />);
  expect(screen.queryByRole('button', { name: '打开下载输入' })).not.toBeInTheDocument();
  expect(screen.getByRole('table', { name: '下载队列' })).toBeVisible();
  await waitFor(() => expect(document.querySelector('.cloud-workspace-recovering')).not.toBeInTheDocument());
});

it('labels the primary download workspace as tasks', async () => {
  render(<App />);

  expect(within(screen.getByRole('navigation', { name: '主导航' })).getByRole('button', { name: /任务/ })).toBeVisible();
  await waitFor(() => expect(document.querySelector('.cloud-workspace-recovering')).not.toBeInTheDocument());
});

it('shows a settings disclosure in both states and keeps the active category when collapsed', async () => {
  const user = userEvent.setup();
  render(<App />);
  const navigation = screen.getByRole('navigation', { name: '主导航' });
  const sidebar = within(navigation);
  const disclosure = sidebar.getByRole('button', { name: '展开设置' });
  expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  expect(sidebar.queryByRole('button', { name: '通用' })).not.toBeInTheDocument();
  expect(disclosure.querySelector('svg.nav-chevron')).toBeVisible();

  await user.click(sidebar.getByRole('button', { name: '设置', exact: true }));
  expect(disclosure).toHaveAccessibleName('收起设置');
  expect(disclosure).toHaveAttribute('aria-expanded', 'true');
  expect(disclosure.querySelector('svg.nav-chevron')).toBeVisible();

  await user.click(sidebar.getByRole('button', { name: '网络', exact: true }));
  expect(screen.getByRole('heading', { name: '网络' })).toBeVisible();
  await user.click(disclosure);
  expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  expect(sidebar.queryByRole('button', { name: '网络', exact: true })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '网络' })).toBeVisible();

  expect(disclosure).toHaveFocus();
  await user.keyboard('[Space]');
  expect(disclosure).toHaveAttribute('aria-expanded', 'true');
  expect(sidebar.getByRole('button', { name: '网络', exact: true })).toHaveAttribute('aria-current', 'page');
});

it('keeps the total transfer speed at the right edge of the download tab row', async () => {
  render(<App />);

  expect(screen.getByLabelText('当前总下载速度')).toHaveTextContent('0 B/s');
  expect(screen.queryByText('当前速度')).not.toBeInTheDocument();
  expect(screen.queryByText(/本地下载引擎/)).not.toBeInTheDocument();
  await waitFor(() => expect(document.querySelector('.cloud-workspace-recovering')).not.toBeInTheDocument());
});

it('keeps the custom window controls pinned to the header trailing edge', async () => {
  render(<App />);

  expect(screen.getByLabelText('窗口控制').closest('.workspace-header')).not.toBeNull();
  expect(screen.getByLabelText('窗口控制')).toContainElement(screen.getByRole('button', { name: '最小化' }));
  await waitFor(() => expect(document.querySelector('.cloud-workspace-recovering')).not.toBeInTheDocument());
});

it('opens the new-task composer from its dedicated entry point', async () => {
  const user = userEvent.setup();
  render(<App />);
  expect(screen.queryByRole('dialog', { name: '新建下载' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '新建下载', exact: true }));
  const dialog = screen.getByRole('dialog', { name: '新建下载' });
  expect(within(dialog).getByRole('textbox', { name: '下载内容' })).toBeVisible();
  expect(screen.queryByRole('dialog', { name: '搜索任务' })).not.toBeInTheDocument();
});

it('opens the cloud management workspace and restores each provider once', async () => {
  const user = userEvent.setup();
  cloudApiMocks.getCloudAccount.mockClear();
  render(<App />);

  await user.click(screen.getByRole('button', { name: '我的网盘', exact: true }));

  expect(await screen.findByRole('region', { name: '网盘管理' })).toBeVisible();
  expect(screen.getByRole('button', { name: '我的网盘' })).toHaveAttribute('aria-current', 'page');
  expect(cloudApiMocks.getCloudAccount).toHaveBeenCalledTimes(9);
  expect(cloudApiMocks.getCloudAccount).toHaveBeenCalledWith('quark');
  expect(cloudApiMocks.getCloudAccount).toHaveBeenCalledWith('pikpak');
  expect(cloudApiMocks.getCloudAccount).toHaveBeenCalledWith('aliyun');
  expect(cloudApiMocks.getCloudAccount).toHaveBeenCalledWith('uc');
});

it('preloads cloud authorization before the user opens My Cloud', async () => {
  const user = userEvent.setup();
  cloudApiMocks.getCloudAccount.mockClear();
  cloudApiMocks.getCloudAccount.mockImplementation((provider: string) => provider === 'quark'
    ? Promise.resolve({ provider: 'quark', id: 'quark-account', displayName: '我的夸克', authMethod: 'web' })
    : Promise.reject({ code: 'not_authorized', message: '未授权' }));

  render(<App />);

  await waitFor(() => expect(cloudApiMocks.getCloudAccount).toHaveBeenCalledTimes(9));
  expect(screen.queryByRole('region', { name: '网盘管理' })).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: '我的网盘', exact: true }));

  expect(screen.getByRole('region', { name: '网盘管理' })).toBeVisible();
  expect(within(screen.getByRole('navigation', { name: '主导航' })).getByRole('button', { name: '夸克网盘' })).toBeVisible();
  expect(screen.getByRole('row', { name: /夸克网盘.*我的夸克/ })).toHaveTextContent('已授权');
});

it('adds a native cloud download result to the visible download queue', async () => {
  const user = userEvent.setup();
  cloudApiMocks.getCloudAccount.mockImplementation((provider: string) => provider === 'quark'
    ? Promise.resolve({ provider: 'quark', id: 'quark-account', displayName: '我的夸克', authMethod: 'web' })
    : Promise.reject({ code: 'not_authorized', message: '未授权' }));
  cloudApiMocks.listCloudDirectory.mockResolvedValue({ id: '0', items: [{ id: 'cloud-file', parentId: '0', name: '网盘电影.mkv', kind: 'file', size: 1024 }] });
  cloudApiMocks.downloadCloudFile.mockResolvedValue({ id: 'cloud-task', source: 'cloud://quark/cloud-file', name: '网盘电影.mkv', kind: 'cloud', status: 'downloading', progress: 0 });
  render(<App />);

  await user.click(screen.getByRole('button', { name: '我的网盘', exact: true }));
  await user.click(await screen.findByRole('button', { name: '夸克网盘' }));
  await user.click(await screen.findByRole('treeitem', { name: /网盘电影\.mkv/ }));
  await user.click(screen.getByRole('button', { name: '下载', exact: true }));

  expect(await screen.findByText('已经提交下载任务')).toBeVisible();
  await user.click(within(screen.getByRole('navigation', { name: '主导航' })).getByRole('button', { name: /任务/ }));
  expect(within(screen.getByRole('table', { name: '下载队列' })).getByTitle('网盘电影.mkv')).toBeVisible();
});

it('opens task details from either its name or context-menu command', async () => {
  const user = userEvent.setup();
  render(<App />);
  const search = screen.getByRole('button', { name: '搜索任务' });
  await user.click(screen.getByRole('button', { name: '新建下载', exact: true }));
  await user.type(screen.getByRole('textbox', { name: '下载内容' }), 'https://example.com/archive.zip');
  const newTaskDialog = screen.getByRole('dialog', { name: '新建下载' });
  await screen.findByText('archive.zip');
  await user.click(within(newTaskDialog).getByRole('button', { name: '开始下载' }));
  expect(await screen.findByRole('button', { name: 'archive.zip', exact: true })).toBeVisible();
  expect(screen.queryByRole('dialog', { name: '任务详情' })).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'archive.zip', exact: true }));
  expect(screen.getByRole('dialog', { name: '任务详情' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: '关闭任务详情' }));

  fireEvent.contextMenu(screen.getByRole('button', { name: 'archive.zip', exact: true }), { clientX: 320, clientY: 220 });
  await user.click(screen.getByRole('menuitem', { name: '查看任务详情' }));
  expect(screen.getByRole('dialog', { name: '任务详情' })).toBeVisible();
  expect(screen.getByRole('dialog', { name: '任务详情' })).toHaveAttribute('aria-modal', 'true');
  await user.click(screen.getByRole('button', { name: '关闭任务详情' }));
  await user.click(search);
  expect(screen.getByRole('dialog', { name: '搜索任务' })).toBeVisible();
});

it('searches only connected drives, switches without fetching again and reveals a nested file', async () => {
  const user = userEvent.setup();
  const list = cloudApiMocks.listCloudDirectory;
  list.mockClear();
  cloudApiMocks.downloadCloudFile.mockClear();
  cloudApiMocks.getCloudAccount.mockImplementation(async (provider: string) => {
    if (!['quark', 'baidu'].includes(provider)) throw { code: 'not_authorized' };
    return { provider, id: provider + '-account', displayName: provider, authMethod: 'web' };
  });
  const search = cloudApiMocks.searchCloudNames;
  search.mockReset().mockImplementation(async (provider: string, _id: string, keyword: string) => ({
    items: keyword === '报告'
      ? [{ id: 'same', parentId: provider === 'quark' ? 'nested' : '/', name: '报告.pdf', kind: 'file' }]
      : provider === 'quark' ? [{ id: 'nested', parentId: '0', name: '项目文档', kind: 'folder' }] : [],
  }));
  list.mockImplementation(async (_provider: string, id: string) => ({
    id, items: [{ id: 'same', parentId: id, name: '报告.pdf', kind: 'file' }],
  }));
  render(<App />);
  await screen.findByRole('button', { name: '百度网盘' });
  await user.click(screen.getByRole('button', { name: '搜索任务' }));
  const input = screen.getByRole('searchbox');
  await user.type(input, 'https://example.org/a?token=private');
  const dialog = within(screen.getByRole('dialog'));
  await user.click(dialog.getByRole('button', { name: '我的网盘' }));
  expect(search).not.toHaveBeenCalled();
  await user.click(dialog.getByRole('button', { name: '下载任务' }));
  await user.clear(input);
  await user.type(input, '报告');
  expect(list).not.toHaveBeenCalled();
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '我的网盘' }));
  const panel = within(screen.getByRole('dialog', { name: '搜索我的网盘' }));
  await waitFor(() => expect(panel.getAllByText('报告.pdf')).toHaveLength(2));
  expect(search).toHaveBeenCalledTimes(2);
  expect(search).toHaveBeenCalledWith('baidu', 'baidu-account', '报告', '');
  expect(search).toHaveBeenCalledWith('quark', 'quark-account', '报告', '');
  await user.click(panel.getByRole('button', { name: /百度网盘/ }));
  expect(panel.queryByText(/…/)).toBeNull();
  await user.click(panel.getByRole('button', { name: /夸克网盘/ }));
  expect(panel.getByText(/…/)).toBeVisible();
  expect(list).not.toHaveBeenCalled();
  expect(search).toHaveBeenCalledTimes(2);
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('treeitem', { name: /报告.pdf/ })).toHaveAttribute('aria-selected', 'true');
  expect(list).toHaveBeenCalledWith('quark', 'nested', 'quark-account');
  await user.click(screen.getByRole('button', { name: '返回搜索结果' }));
  expect(screen.getByRole('searchbox')).toHaveValue('报告');
  const reopened = within(screen.getByRole('dialog'));
  expect(reopened.getByRole('button', { name: /夸克网盘/ })).toHaveAttribute('aria-pressed', 'true');
  expect(list).toHaveBeenCalledTimes(1);
  await user.clear(screen.getByRole('searchbox'));
  await user.type(screen.getByRole('searchbox'), '文档');
  expect(list).toHaveBeenCalledTimes(1);
  await user.keyboard('{Enter}');
  await user.click(await reopened.findByText('项目文档'));
  expect(await screen.findByRole('navigation', { name: '当前目录：项目文档' })).toBeVisible();
  expect(list).toHaveBeenLastCalledWith('quark', 'nested', 'quark-account');
  expect(cloudApiMocks.downloadCloudFile).not.toHaveBeenCalled();
});

it.each(['file', 'folder'])('opens an unvisited Aliyun drive from a %s hit on the first click in StrictMode', async kind => {
  const user = userEvent.setup();
  cloudApiMocks.getCloudAccount.mockImplementation(async (provider: string) => {
    if (provider !== 'aliyun') throw { code: 'not_authorized' };
    return { provider, id: 'ali-account', displayName: provider, authMethod: 'web' };
  });
  const file = { id: 'f', name: '行程.pdf', kind: 'file', parentId: 'trips' };
  const target = kind === 'file' ? file : { id: 'trips', name: '行程资料', kind, parentId: 'root' };
  cloudApiMocks.searchCloudNames.mockReset().mockResolvedValue({ items: [target] });
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const list = cloudApiMocks.listCloudDirectory.mockReset().mockImplementation(async () => {
    await pending;
    return { id: 'trips', items: [file] };
  });
  render(<StrictMode><App /></StrictMode>);
  await screen.findByRole('button', { name: '阿里云盘' });
  await user.click(screen.getByRole('button', { name: '搜索任务' }));
  const panel = within(screen.getByRole('dialog'));
  await user.type(panel.getByRole('searchbox'), '行程');
  await user.click(panel.getByRole('button', { name: '我的网盘' }));
  const hit = await panel.findByText(target.name);
  expect(list).not.toHaveBeenCalled();
  await user.click(hit);
  expect(list.mock.calls).toEqual([['aliyun', 'trips', 'ali-account']]);
  await act(async () => { finish(); });
  const row = screen.getByRole('treeitem', { name: /行程.pdf/ });
  expect(row).toBeVisible();
  if (kind === 'file') expect(row).toHaveAttribute('aria-selected', 'true');
  else expect(screen.getByRole('navigation', { name: '当前目录：行程资料' })).toBeVisible();
  expect(list).toHaveBeenCalledTimes(1);
});

it('automatically pages web search on multiple drives without a directory scan', async () => {
  const user = userEvent.setup();
  cloudApiMocks.getCloudAccount.mockImplementation(async (provider: string) => {
    if (!['quark', 'uc'].includes(provider)) throw { code: 'not_authorized' };
    return { provider, id: provider + '-account', displayName: provider, authMethod: 'web' };
  });
  const list = cloudApiMocks.listCloudDirectory;
  list.mockClear();
  const search = cloudApiMocks.searchCloudNames;
  search.mockReset().mockImplementation(async (_provider: string, _id: string, _query: string, token: string) =>
    token === '' ? { items: [], next: 'p2' } : { items: [{ id: 'end', parentId: '0', name: 'last.txt', kind: 'file' }] });
  render(<App />);
  await screen.findByRole('button', { name: /UC网盘|UC 网盘/ });
  await user.click(screen.getByRole('button', { name: '搜索任务' }));
  const panel = within(screen.getByRole('dialog'));
  await user.click(panel.getByRole('button', { name: '我的网盘' }));
  await user.type(panel.getByRole('searchbox'), 'last{Enter}');
  expect(panel.queryByText('全部继续搜索')).toBeNull();
  await waitFor(() => expect(panel.getAllByText('last.txt')).toHaveLength(2));
  expect(list).not.toHaveBeenCalled();
  expect(search).toHaveBeenCalledTimes(4);
});

it('reveals a native Baidu match by resolving only its ancestors after selection', async () => {
  const user = userEvent.setup();
  cloudApiMocks.getCloudAccount.mockImplementation(async (provider: string) => {
    if (provider !== 'baidu') throw { code: 'not_authorized' };
    return { provider, id: 'baidu-account', displayName: provider, authMethod: 'web' };
  });
  const list = cloudApiMocks.listCloudDirectory;
  list.mockClear();
  const file = { id: 'f', name: '报价.pdf', kind: 'file' };
  list.mockImplementation(async (_provider: string, id: string) => ({
    id, items: id === '/' ? [{ id: 'docs', name: '资料', parentId: '/', kind: 'folder' }] : [{ ...file, parentId: id }],
  }));
  const search = cloudApiMocks.searchCloudNames;
  search.mockClear();
  search.mockResolvedValueOnce({ items: [{ ...file, parentId: '' }], paths: { f: ['资料'] } });
  render(<StrictMode><App /></StrictMode>);
  await screen.findByRole('button', { name: '百度网盘' });
  await user.click(screen.getByRole('button', { name: '搜索任务' }));
  const panel = within(screen.getByRole('dialog'));
  await user.type(panel.getByRole('searchbox'), '报价');
  await user.click(panel.getByRole('button', { name: '我的网盘' }));
  const hit = await panel.findByText('报价.pdf');
  expect(search).toHaveBeenCalledWith('baidu', 'baidu-account', '报价', '');
  expect(list).not.toHaveBeenCalled();
  await user.click(hit);
  expect(await screen.findByRole('treeitem', { name: /报价.pdf/ })).toHaveAttribute('aria-selected', 'true');
  expect(list.mock.calls).toEqual([['baidu', '/', 'baidu-account'], ['baidu', 'docs', 'baidu-account']]);
});

describe('first-run tour', () => {
  beforeEach(() => {
    window.localStorage.removeItem(guideDismissedKey);
    cloudApiMocks.getCloudAccount.mockRejectedValue({ code: 'not_authorized' });
    cloudApiMocks.beginCloudAuthorization.mockClear();
    cloudApiMocks.searchCloudNames.mockClear();
  });

  const tip = (index: number) => screen.getByRole('dialog', { name: new RegExp(`（${index} / 6）`) });
  const controls = () => within(screen.getByRole('dialog', { name: /（\d+ \/ 6）/ }));
  const next = () => controls().getByRole('button', { name: '下一步' });

  it('walks the actual controls without downloading, signing in or running a search', async () => {
    const user = userEvent.setup();
    const app = render(<StrictMode><App /></StrictMode>);
    expect(tip(1)).toHaveTextContent('新建下载');
    expect(screen.getByRole('button', { name: '新建下载' })).toHaveAttribute('data-guide-active');
    expect(next()).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(tip(2)).toHaveTextContent('粘贴链接');
    const input = screen.getByRole('textbox', { name: '下载内容' });
    expect(input).toHaveValue('');
    expect(input).toHaveAttribute('data-guide-active');
    expect(next()).toHaveFocus();
    await user.click(next());
    expect(tip(3)).toHaveTextContent('保存位置');
    const start = screen.getByRole('button', { name: '开始下载' });
    expect(start).toBeDisabled();
    expect(start).toHaveAttribute('data-guide-active');
    await user.click(next());
    expect(input).not.toBeInTheDocument();
    expect(tip(4)).toHaveTextContent('钥匙');
    const drives = screen.getByRole('region', { name: '网盘管理' });
    const key = (await within(drives).findAllByRole('button', { name: '授权' }))[0];
    await waitFor(() => expect(key).toHaveAttribute('data-guide-active'));
    expect(key).toBeEnabled();
    await user.click(next());
    expect(tip(5)).toHaveTextContent('放大镜');
    expect(key).not.toHaveAttribute('data-guide-active');
    expect(screen.getByRole('button', { name: '搜索任务' })).toHaveAttribute('data-guide-active');
    await user.click(next());
    expect(tip(6)).toHaveTextContent('本地任务');
    expect(tip(6)).toHaveTextContent('已授权网盘');
    const scope = screen.getByRole('button', { name: '我的网盘', pressed: false }).parentElement!;
    expect(scope).toHaveAttribute('data-guide-active');
    expect(within(scope).getByRole('button', { name: '下载任务', pressed: true })).toBeVisible();
    expect(screen.getByRole('searchbox')).toHaveValue('');
    await user.click(screen.getByRole('button', { name: '完成' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.querySelector('[data-guide-active]')).toBeNull();
    expect(screen.getByRole('table', { name: '下载队列' })).toBeVisible();
    expect(cloudApiMocks.beginCloudAuthorization).not.toHaveBeenCalled();
    expect(cloudApiMocks.searchCloudNames).not.toHaveBeenCalled();
    app.unmount();
    await act(async () => { render(<App />); });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await replay(user);
    expect(tip(1)).toHaveTextContent('新建下载');
    expect(next()).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(window.localStorage.getItem(guideDismissedKey)).toBe('true');
  });

  it('points to My drives until an authorization action becomes available', async () => {
    const { cloudCatalog } = await import('./test/cloudCatalog');
    let load!: (catalog: typeof cloudCatalog) => void;
    cloudApiMocks.getCloudProviderCatalog.mockReturnValueOnce(new Promise(resolve => { load = resolve; }));
    const user = userEvent.setup();
    render(<App />);
    for (let step = 1; step < 4; step++) await user.click(next());
    const drives = screen.getByRole('button', { name: '我的网盘' });
    expect(drives).toHaveAttribute('data-guide-active');
    await act(async () => load(cloudCatalog));
    const key = screen.getAllByRole('button', { name: '授权' })[0];
    await waitFor(() => expect(key).toHaveAttribute('data-guide-active'));
    expect(drives).not.toHaveAttribute('data-guide-active');
    await user.keyboard('{Escape}');
    expect(key).not.toHaveAttribute('data-guide-active');
    expect(screen.getByRole('table', { name: '下载队列' })).toBeVisible();
  });

  async function replay(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: '关于' }));
    const help = screen.getByRole('region', { name: '使用说明' });
    const replayButton = within(help).getByRole('button', { name: '重新查看引导' });
    expect(replayButton).toBeVisible();
    expect(replayButton).toHaveClass('vd-secondary');
    await user.click(replayButton);
  }

  it('can skip and replay from About without changing a suspended draft', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(controls().getByRole('button', { name: '跳过引导' }));
    expect(window.localStorage.getItem(guideDismissedKey)).toBe('true');
    const editor = () => screen.getByRole('textbox', { name: '下载内容' });
    await user.click(screen.getByRole('button', { name: '新建下载' }));
    fireEvent.change(editor(), { target: { value: 'unfinished' } });
    await user.keyboard('{Escape}');
    await replay(user);
    await user.click(next());
    expect(editor()).toHaveValue('');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '新建下载' }));
    expect(editor()).toHaveValue('unfinished');
  });

  it('keeps the previous query separate when navigating back from the search preview', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(guideDismissedKey, 'true');
    render(<App />);
    await user.click(screen.getByRole('button', { name: '搜索任务' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '报告' } });
    await user.keyboard('{Escape}');
    await replay(user);
    for (let step = 1; step < 6; step++) fireEvent.click(next());
    expect(screen.getByRole('searchbox')).toHaveValue('');
    await user.click(controls().getByRole('button', { name: '上一步' }));
    expect(tip(5)).toBeVisible();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: '搜索任务' }));
    expect(screen.getByRole('searchbox')).toHaveValue('报告');
  });
});
