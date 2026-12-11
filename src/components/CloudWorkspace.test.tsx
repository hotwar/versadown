import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { useState } from 'react';
import { CloudWorkspace as WorkspaceContent, type CloudWorkspacePage, type CloudWorkspaceProps } from './CloudWorkspace';
import { CloudNavigation } from './CloudNavigation';
import type { ProviderDescriptor } from '../lib/cloudTypes';

function CloudWorkspace(props: Omit<CloudWorkspaceProps, 'activePage' | 'onPageChange' | 'onProvidersChange'>) {
  const [page, setPage] = useState<CloudWorkspacePage>('management');
  const [providers, setProviders] = useState<readonly ProviderDescriptor[]>([]);
  return <><nav aria-label="主导航"><CloudNavigation providers={providers} activePage={page} onSelect={setPage} /></nav>
    <WorkspaceContent {...props} activePage={page} onPageChange={setPage} onProvidersChange={setProviders} /></>;
}
import { cloudCatalog } from '../test/cloudCatalog';

function providerRow(label: string) {
  return within(screen.getByRole('table', { name: '网盘账号和授权状态' })).getByText(label).closest<HTMLElement>('[role="row"]')!;
}
async function findProviderRow(label: string) {
  const table = await screen.findByRole('table', { name: '网盘账号和授权状态' });
  return (await within(table).findByText(label)).closest<HTMLElement>('[role="row"]')!;
}
async function openAccount(label: string) {
  const row = await findProviderRow(label);
  const action = within(row).getByRole('button', { name: /^(授权|重新授权|管理)$/ });
  await waitFor(() => expect(action).toBeEnabled());
  fireEvent.click(action);
  return screen.findByRole('dialog', { name: `${label}账号授权` });
}
function accountOrder() {
  return [...document.querySelectorAll<HTMLElement>('.cloud-provider-auths > [data-cloud-provider]')].map(row => row.dataset.cloudProvider);
}

it.each(['success', 'expired'] as const)('keeps fresh authorization when an older account recovery completes with %s', async outcome => {
  const client = createClient({ pikpak: { id: 'p', displayName: 'other-account', provider: 'pikpak', authMethod: 'password' } });
  let finishRecovery!: (account: TestAccount) => void, failRecovery!: (reason: unknown) => void;
  const recovery = new Promise<TestAccount>((resolve, reject) => { finishRecovery = resolve; failRecovery = reject; });
  client.getCloudProviderCatalog.mockResolvedValue([cloudCatalog[0], cloudCatalog[1]]);
  client.getCloudAccount.mockImplementation(provider => provider === 'quark' ? recovery : Promise.resolve({ id: 'p', displayName: 'other-account', provider: 'pikpak', authMethod: 'password' }));
  const view = render(<CloudWorkspace client={client}/>);
  await waitFor(() => expect(client.getCloudAccount).toHaveBeenCalledWith('quark'));
  const fresh = { id: 'new', displayName: 'new-account', provider: 'quark', authMethod: 'web' } as const;
  view.rerender(<CloudWorkspace client={client} authorizedAccount={fresh}/>);
  expect(await within(providerRow('夸克网盘')).findByText('new-account')).toBeVisible();
  expect(within(providerRow('夸克网盘')).getByRole('button', { name: '刷新' })).toBeEnabled();
  await act(async () => {
    if (outcome === 'success') finishRecovery({ id: 'old', displayName: 'old-account', provider: 'quark', authMethod: 'web' });
    else failRecovery({ code: 'credentials_expired', message: 'old-session-expired' });
  });
  expect(within(providerRow('夸克网盘')).getByText('new-account')).toBeVisible();
  expect(within(providerRow('夸克网盘')).getByRole('button', { name: '刷新' })).toBeEnabled();
  expect(within(providerRow('夸克网盘')).getByText('已授权', { exact: true })).toBeVisible();
  expect(within(providerRow('PikPak 网盘')).getByText('other-account')).toBeVisible();
  expect(screen.queryByText('old-account')).not.toBeInTheDocument();
  expect(screen.queryByText('old-session-expired')).not.toBeInTheDocument();
  expect(providerRow('夸克网盘')).not.toHaveTextContent('凭据已过期');
});

it('accepts a new account before the catalog arrives without being replaced by startup recovery', async () => {
  const client = createClient();
  let finishCatalog!: (catalog: readonly ProviderDescriptor[]) => void, finishRecovery!: (account: TestAccount) => void;
  client.getCloudProviderCatalog.mockReturnValue(new Promise(resolve => { finishCatalog = resolve; }));
  client.getCloudAccount.mockReturnValue(new Promise(resolve => { finishRecovery = resolve; }));
  const fresh = { id: 'new', displayName: 'new-account', provider: 'quark', authMethod: 'web' } as const;
  render(<CloudWorkspace client={client} authorizedAccount={fresh}/>);
  await act(async () => { finishCatalog([cloudCatalog[0]]); });
  expect(await within(providerRow('夸克网盘')).findByText('new-account')).toBeVisible();
  await act(async () => { finishRecovery({ id: 'old', displayName: 'old-account', provider: 'quark', authMethod: 'web' }); });
  expect(within(providerRow('夸克网盘')).getByText('new-account')).toBeVisible();
  expect(screen.queryByText('old-account')).not.toBeInTheDocument();
});

it.each(['success', 'failure'] as const)('retains in-progress uploads across providers but clears the %s result on a later provider switch', async (outcome) => {
  const user = userEvent.setup();
  let finish!: (value: any) => void;
  let uploaded = false;
  const client = {
    ...createClient({
      quark: { id: 'q', displayName: 'alice', provider: 'quark', authMethod: 'web' },
      pikpak: { id: 'p', displayName: 'bob', provider: 'pikpak', authMethod: 'web' },
    }),
    pickCloudUploadFiles: vi.fn().mockResolvedValue(['C:/Uploads/a.txt']),
    listCloudDirectory: vi.fn((provider: string, parentId = '0') => Promise.resolve({ id: parentId, items: [
      { id: `${provider}-file`, parentId, name: `${provider}-文件.txt`, kind: 'file', size: 10, modifiedAt: '刚刚' },
      ...(uploaded && provider === 'quark' ? [{ id: 'new-file', parentId, name: 'a.txt', kind: 'file' }] : []),
    ] })),
    uploadCloudFiles: vi.fn(() => new Promise<any>(resolve => { finish = resolve; })),
  };
  const view = render(<div><CloudWorkspace client={client} /></div>);
  await user.click(await screen.findByRole('button', { name: '夸克网盘' }));
  await screen.findByRole('tree', { name: '夸克网盘文件' });
  await user.click(screen.getByRole('button', { name: '上传文件', exact: true }));
  expect(await screen.findByText('正在准备文件')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'PikPak 网盘' }));
  await screen.findByRole('tree', { name: 'PikPak 网盘文件' });
  const inactiveUpload = screen.queryByText('正在准备文件');
  if (inactiveUpload) expect(inactiveUpload).not.toBeVisible();
  await user.click(screen.getByRole('button', { name: '夸克网盘' }));
  expect(await screen.findByText('正在准备文件')).toBeVisible();
  expect(screen.getByRole('button', { name: '上传文件', exact: true })).toBeDisabled();
  view.rerender(<div hidden><CloudWorkspace client={client} /></div>);
  uploaded = outcome === 'success';
  await act(async () => { finish(outcome === 'success'
    ? { uploaded: [{ id: 'new-file', name: 'a.txt', kind: 'file', parentId: '0' }], failures: [] }
    : { uploaded: [], failures: [{ inputIndex: 0, itemName: 'a.txt', code: 'network_error', message: '网络中断' }] }); });
  view.rerender(<div><CloudWorkspace client={client} /></div>);
  const message = outcome === 'success' ? '已上传 1 项' : '上传完成：成功 0 项，失败 1 项：a.txt：网络中断';
  expect(await screen.findByText(message)).toBeVisible();
  await waitFor(() => expect(screen.getByRole('button', { name: '刷新' })).toBeEnabled());
  await user.click(screen.getByRole('button', { name: 'PikPak 网盘' }));
  await user.click(screen.getByRole('button', { name: '夸克网盘' }));
  await waitFor(() => expect(screen.queryByText(message)).not.toBeInTheDocument());
  await user.click(screen.getByRole('button', { name: '刷新' }));
  expect(screen.queryByText(message)).not.toBeInTheDocument();
  expect(client.uploadCloudFiles).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole('button', { name: '我的网盘' }));
  await user.click(within(providerRow('夸克网盘')).getByRole('button', { name: '登出' }));
  await user.click(screen.getByRole('button', { name: '确认登出' }));
  await waitFor(() => expect(screen.queryByText(message)).not.toBeInTheDocument());
  const authorization = await openAccount('夸克网盘');
  await user.click(within(authorization).getByRole('button', { name: '使用网页授权' }));
  await act(async () => { client.emitAuthorization({ id: 'different-account', displayName: 'other', provider: 'quark', authMethod: 'web' }); });
  await user.click(screen.getByRole('button', { name: '夸克网盘' }));
  await screen.findByRole('tree', { name: '夸克网盘文件' });
  expect(screen.queryByText(message)).not.toBeInTheDocument();
});

type TestAccount = { id: string; displayName: string; provider: 'quark' | 'pikpak'; authMethod: 'web' | 'password' };

it('keeps paused upload controls scoped to the original provider after navigation', async () => {
  const user = userEvent.setup();
  let receive!: (value: any) => void;
  const client = {
    ...createClient({ quark: { id: 'q', displayName: 'alice', provider: 'quark', authMethod: 'web' }, pikpak: { id: 'p', displayName: 'bob', provider: 'pikpak', authMethod: 'web' } }),
    pickCloudUploadFiles: vi.fn().mockResolvedValue(['C:/a.txt']),
    uploadCloudFiles: vi.fn((_p, _d, _paths, callback) => { receive = callback; return new Promise<any>(() => {}); }),
    controlCloudUpload: vi.fn().mockResolvedValue(undefined),
  };
  render(<CloudWorkspace client={client} />);
  await user.click(await screen.findByRole('button', { name: '夸克网盘' }));
  await screen.findByRole('tree');
  await user.click(screen.getByRole('button', { name: '上传文件', exact: true }));
  await act(async () => { receive({ uploadId: 'quark-upload', provider: 'quark', phase: 'uploading', totalBytes: 100, uploadedBytes: 40, speedBytesPerSecond: 10, totalFiles: 1, completedFiles: 0, failedItems: 0, currentFiles: ['a.txt'], progress: 40 }); });
  await user.click(screen.getByRole('button', { name: '暂停上传' }));
  await user.click(screen.getByRole('button', { name: 'PikPak 网盘' }));
  expect(screen.queryByRole('button', { name: '继续上传' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '取消上传' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '夸克网盘' }));
  expect(screen.getByText('上传已暂停：a.txt')).toBeVisible();
  await user.click(screen.getByRole('button', { name: '继续上传' }));
  expect(client.controlCloudUpload.mock.calls).toEqual([['quark', 'quark-upload', 'pause'], ['quark', 'quark-upload', 'resume']]);
});

it('closes portal menus when leaving a cached provider workspace', async () => {
  const user = userEvent.setup();
  const client = createClient({ quark: { id: 'q', displayName: 'alice', provider: 'quark', authMethod: 'web' } });
  render(<CloudWorkspace client={client} />);
  await user.click(await screen.findByRole('button', { name: '夸克网盘' }));
  fireEvent.contextMenu(await screen.findByText('quark-文件.txt'), { clientX: 100, clientY: 100 });
  expect(screen.getByRole('menu')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '我的网盘' }));
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();
});

it('adds the authorized workspace immediately from the completion event', async () => {
  let receive: ((event: any) => void) | undefined;
  const client = { ...createClient(), getCompletedCloudAuthorization: vi.fn().mockResolvedValue({ id: 'q', displayName: 'alice', provider: 'quark', authMethod: 'web' }), subscribeCloudAuthorization: vi.fn(async (_provider, callback) => { receive = callback; return vi.fn(); }) };
  client.getCloudProviderCatalog.mockResolvedValue([cloudCatalog[0]]);
  client.getCloudAccount.mockRejectedValue({ code: 'web_auth_required', message: '请在官方网盘完成验证' });
  render(<CloudWorkspace client={client} />);
  await openAccount('夸克网盘');
  fireEvent.click(await screen.findByRole('button', { name: '使用网页授权' }));
  await act(async () => {});
  await act(async () => { receive?.({ provider: 'quark', state: 'Ready', account: { id: 'q', displayName: 'alice', provider: 'quark', authMethod: 'web' } }); });
  expect(screen.getByRole('button', { name: '夸克网盘' })).toBeVisible();
  expect(screen.queryByRole('button', { name: '我已完成授权' })).not.toBeInTheDocument();
  expect(client.completeCloudAuthorization).not.toHaveBeenCalled();
  expect(screen.queryByText(/旧会话错误/)).not.toBeInTheDocument();
});

it('retries only the affected account after an inconclusive startup check without prompting for login', async () => {
  const user = userEvent.setup();
  const client = createClient();
  client.getCloudProviderCatalog.mockResolvedValue([cloudCatalog[0], cloudCatalog[1]]);
  client.getCloudAccount.mockImplementation((provider) => Promise.reject(provider === 'quark'
    ? new Error('网页验证服务连接中断')
    : { code: 'credential_storage_error', message: '凭据存储暂不可用' }));
  render(<CloudWorkspace client={client} />);
  await screen.findAllByText('检查失败');
  const quarkCard = providerRow('夸克网盘');
  const pikpakCard = providerRow('PikPak 网盘');
  expect(quarkCard.querySelector('.vd-cloud-account-state')).toHaveAttribute('data-tooltip', '网页验证服务连接中断');
  expect(pikpakCard.querySelector('.vd-cloud-account-state')).toHaveAttribute('data-tooltip', '凭据存储暂不可用');
  expect(screen.queryByText('授权过期，请重新登录')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '使用网页授权' })).not.toBeInTheDocument();
  expect(screen.queryByLabelText('密码')).not.toBeInTheDocument();
  client.getCloudAccount.mockResolvedValueOnce({ id: 'q1', displayName: 'alice', provider: 'quark', authMethod: 'web' });
  await user.click(within(quarkCard).getByRole('button', { name: '刷新' }));
  expect(await screen.findByRole('button', { name: '夸克网盘' })).toBeVisible();
  expect(pikpakCard.querySelector('.vd-cloud-account-state')).toHaveAttribute('data-tooltip', '凭据存储暂不可用');
  expect(client.getCloudAccount).toHaveBeenCalledTimes(3);
  expect(client.getCloudAccount).toHaveBeenLastCalledWith('quark');
  expect(client.loginCloudWithPassword).not.toHaveBeenCalled();
  expect(client.beginCloudAuthorization).not.toHaveBeenCalled();
});

describe('failed account row sign out', () => {
  async function renderRetryRow(feedbackHost?: HTMLElement) {
    const client = createClient();
    client.getCloudProviderCatalog.mockResolvedValue([cloudCatalog[1]]);
    client.getCloudAccount.mockRejectedValue(new Error('续登失败'));
    const view = render(<CloudWorkspace client={client} feedbackHost={feedbackHost} />);
    const row = await findProviderRow('PikPak 网盘');
    await within(row).findByText('检查失败');
    return { client, row, view };
  }

  it('offers sign out on the failed row and restores authorization after confirming', async () => {
    const user = userEvent.setup();
    const { client, row } = await renderRetryRow();
    await user.click(within(row).getByRole('button', { name: '登出' }));
    const dialog = screen.getByRole('alertdialog', { name: '确认登出' });
    expect(client.logoutCloud).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: '确认登出' }));
    expect(client.logoutCloud).toHaveBeenCalledWith('pikpak');
    expect(await within(row).findByText('未授权', { exact: true })).toBeVisible();
    expect(within(row).getByRole('button', { name: '刷新' })).toBeDisabled();
    expect(within(row).getByRole('button', { name: '登出' })).toBeDisabled();
    expect(row.querySelector('.vd-cloud-account-state')).not.toHaveAttribute('data-tooltip', '续登失败');
    const authorization = await openAccount('PikPak 网盘');
    expect(within(authorization).getByLabelText('密码')).toBeVisible();
  });

  it('does not sign out when the confirmation is cancelled', async () => {
    const user = userEvent.setup();
    const { client, row } = await renderRetryRow();
    const logout = within(row).getByRole('button', { name: '登出' });
    await user.click(logout);
    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(client.logoutCloud).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(row.querySelector('.vd-cloud-account-state')).toHaveAttribute('data-tooltip', '续登失败');
    expect(logout).toHaveFocus();
  });

  it('keeps recovery actions and sends sign-out errors to the fixed header feedback', async () => {
    const user = userEvent.setup();
    const host = document.createElement('div');
    document.body.append(host);
    const { client, row, view } = await renderRetryRow(host);
    client.logoutCloud.mockRejectedValue(new Error('退出失败原因'));
    await user.click(within(row).getByRole('button', { name: '登出' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '确认登出' }));
    expect(await within(host).findByRole('alert')).toHaveTextContent('退出失败原因');
    expect(within(row).queryByRole('alert')).not.toBeInTheDocument();
    expect(row.querySelector('.vd-cloud-account-state')).toHaveAttribute('data-tooltip', '退出失败原因');
    expect(within(row).getByRole('button', { name: '刷新' })).toBeEnabled();
    expect(within(row).getByRole('button', { name: '登出' })).toBeEnabled();
    view.unmount();
    host.remove();
  });

  it('disables recovery actions while signing out and hides sign out during account loading', async () => {
    const user = userEvent.setup();
    const { client, row, view } = await renderRetryRow();
    let finish!: () => void;
    client.logoutCloud.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
    await user.click(within(row).getByRole('button', { name: '登出' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '确认登出' }));
    expect(within(row).getByRole('button', { name: '登出' })).toBeDisabled();
    expect(within(row).getByRole('button', { name: '刷新' })).toBeDisabled();
    expect(within(row).getByRole('button', { name: '授权' })).toBeDisabled();
    await act(async () => finish());
    expect(await within(row).findByRole('button', { name: '授权' })).toBeEnabled();
    view.unmount();

    const slow = createClient();
    slow.getCloudProviderCatalog.mockResolvedValue([cloudCatalog[1]]);
    slow.getCloudAccount.mockReturnValue(new Promise(() => {}));
    render(<CloudWorkspace client={slow} />);
    const pendingRow = await findProviderRow('PikPak 网盘');
    expect(within(pendingRow).getByRole('button', { name: '登出' })).toBeDisabled();
  });

  it('keeps a fresh authorization when an earlier sign-out response arrives', async () => {
    const user = userEvent.setup();
    const { client, row, view } = await renderRetryRow();
    let finish!: () => void;
    client.logoutCloud.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
    await user.click(within(row).getByRole('button', { name: '登出' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '确认登出' }));
    const fresh = { id: 'new', displayName: 'new-account', provider: 'pikpak', authMethod: 'web' } as const;
    view.rerender(<CloudWorkspace client={client} authorizedAccount={fresh} />);
    await act(async () => finish());
    expect(within(row).getByText('new-account')).toBeVisible();
    expect(within(row).getByText('已授权', { exact: true })).toBeVisible();
    expect(within(row).getByRole('button', { name: '刷新' })).toBeEnabled();
  });
});

it.each(['credentials_expired', 'web_auth_required'])('offers the specified authorization action for startup %s', async code => {
  const client = createClient();
  client.getCloudProviderCatalog.mockResolvedValue([cloudCatalog[1]]);
  client.getCloudAccount.mockRejectedValue({ code });
  render(<CloudWorkspace client={client} />);
  const card = await openAccount('PikPak 网盘');
  expect(within(card).getByRole('button', { name: '使用网页授权' })).toBeVisible();
  if (code === 'credentials_expired') {
    expect(within(card).getByText('授权过期，请重新登录')).toBeVisible();
  } else {
    expect(within(card).queryByLabelText('密码')).not.toBeInTheDocument();
    expect(within(card).queryByText('授权过期，请重新登录')).not.toBeInTheDocument();
  }
});

it.each(['cloud.session.maintenanceDeferred', '网盘请求失败：cloud.session.maintenanceDeferred'])('localizes a temporary provider maintenance failure (%s)', async message => {
  const client = createClient();
  client.getCloudProviderCatalog.mockResolvedValue([cloudCatalog[1]]);
  client.getCloudAccount.mockRejectedValue({ code: 'provider_error', message });
  render(<CloudWorkspace client={client} />);
  expect(await screen.findByText('检查失败')).toHaveAttribute('data-tooltip', '网盘暂时无法更新登录状态，请稍后重试。');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '刷新' })).toBeVisible();
  expect(screen.queryByLabelText('密码')).not.toBeInTheDocument();
});

it('keeps startup connection failures on their account rows and reports explicit retries', async () => {
  const user = userEvent.setup();
  const client = createClient();
  const openNetworkSettings = vi.fn();
  client.getCloudProviderCatalog.mockResolvedValue([cloudCatalog[0], cloudCatalog[2]]);
  client.getCloudAccount.mockRejectedValue({ code: 'network_error', message: '网络请求失败：连接超时' });

  const view = render(<CloudWorkspace client={client} onOpenNetworkSettings={openNetworkSettings} />);
  await waitFor(() => expect(screen.getAllByText('连接失败')).toHaveLength(2));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  const baidu = within(providerRow('百度网盘'));
  expect(baidu.getByText('连接失败')).toHaveAttribute('data-tooltip', expect.stringContaining('连接超时'));
  await user.click(baidu.getByRole('button', { name: '刷新' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('无法连接百度网盘，请检查网络或代理设置后重试。');
  expect(client.getCloudAccount).toHaveBeenLastCalledWith('baidu');
  await user.click(screen.getByRole('button', { name: '网络设置' }));
  expect(openNetworkSettings).toHaveBeenCalledOnce();
  await user.click(baidu.getByRole('button', { name: '授权', exact: true }));
  expect(await screen.findByRole('dialog', { name: '百度网盘账号授权' })).toBeVisible();

  view.unmount();
  render(<CloudWorkspace client={client} />);
  await waitFor(() => expect(screen.getAllByText('连接失败')).toHaveLength(2));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('renders the backend catalog order and labels', async () => {
  const client = createClient();
  client.getCloudProviderCatalog.mockResolvedValue([cloudCatalog[6], { ...cloudCatalog[0], displayName: '目录名称' }, cloudCatalog[2]]);
  render(<CloudWorkspace client={client as never} />);
  await findProviderRow('夸克网盘');
  expect(accountOrder()).toEqual(['uc', 'quark', 'baidu']);
});

function createClient(accounts: Record<string, TestAccount | undefined> = {}) {
  const listeners = new Set<(event: any) => void>();
  let completedAccount: any = null;
  return {
    getCompletedCloudAuthorization: vi.fn(async () => completedAccount),
    subscribeCloudAuthorization: vi.fn(async (_provider: string, receive: (event: any) => void) => { listeners.add(receive); return () => { listeners.delete(receive); }; }),
    emitAuthorization: (account: any) => { completedAccount = account; listeners.forEach(receive => receive({ provider: account.provider, state: 'Ready', account })); },
    getCloudProviderCatalog: vi.fn().mockResolvedValue(cloudCatalog),
    beginCloudAuthorization: vi.fn().mockResolvedValue({ provider: 'quark', windowLabel: '登录', instructions: '完成登录' }),
    completeCloudAuthorization: vi.fn().mockImplementation((provider: 'quark' | 'pikpak') => Promise.resolve({ id: `${provider}-1`, displayName: `${provider}-alice`, provider, authMethod: 'web' as const })),
    loginCloudWithPassword: vi.fn().mockImplementation((provider: 'quark' | 'pikpak') => Promise.resolve({ id: `${provider}-1`, displayName: `${provider}-alice`, provider, authMethod: 'password' as const })),
    getCloudAccount: vi.fn().mockImplementation((provider: 'quark' | 'pikpak') => accounts[provider] ? Promise.resolve(accounts[provider]) : Promise.reject(Object.assign(new Error('未授权'), { code: 'unauthorized' }))),
    listCloudDirectory: vi.fn().mockImplementation((provider: string, parentId = '0') => Promise.resolve({ id: parentId, items: [{ id: `${provider}-file`, parentId, name: `${provider}-文件.txt`, kind: 'file', size: 10, modifiedAt: '刚刚' }] })),
    createCloudDirectory: vi.fn().mockResolvedValue(undefined), renameCloudFile: vi.fn().mockResolvedValue(undefined), moveCloudFiles: vi.fn().mockResolvedValue(undefined), copyCloudFiles: vi.fn().mockResolvedValue(undefined), trashCloudFiles: vi.fn().mockResolvedValue(undefined), deleteCloudFiles: vi.fn().mockResolvedValue(undefined), restoreCloudFiles: vi.fn().mockResolvedValue(undefined), createCloudShare: vi.fn().mockResolvedValue({ id: 'share-1', url: 'https://example.test/s/share-1', name: '分享文件', kind: 'file', sourceFileIds: [] }), listCloudShares: vi.fn().mockResolvedValue([]), cancelCloudShares: vi.fn().mockResolvedValue(undefined), downloadCloudFile: vi.fn().mockResolvedValue({}), downloadCloudDirectory: vi.fn().mockResolvedValue({ queuedCount: 0, tasks: [], failures: [] }), logoutCloud: vi.fn().mockResolvedValue(undefined), pickAndUploadFiles: vi.fn().mockResolvedValue({ uploaded: [], failures: [] }), pickAndUploadDirectory: vi.fn().mockResolvedValue({ uploaded: [], failures: [] }),
    getCloudAuthorizationCapabilities: vi.fn().mockImplementation((provider: string) => Promise.resolve({
      provider,
      web: true,
      password: provider === 'pikpak' || provider === 'baidu' || provider === 'tianyi',
      passwordLoginMode: provider === 'pikpak' || provider === 'baidu' || provider === 'tianyi'
        ? 'rustDirect'
        : provider === 'aliyun' || provider === 'xunlei' || provider === 'uc'
          ? 'officialWebView'
          : 'none'
    }))
  };
}

it('defaults to the cloud management page and lists every supported provider there', async () => {
  const client = createClient();
  render(<CloudWorkspace client={client} />);

  expect(await screen.findByRole('button', { name: '我的网盘' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('region', { name: '网盘管理' })).toBeVisible();
  expect(screen.queryByText('添加网盘')).not.toBeInTheDocument();
  expect(screen.queryByText(/成功连接后会生成独立的文件管理标签/)).not.toBeInTheDocument();
  expect(providerRow('夸克网盘')).toBeVisible();
  expect(providerRow('PikPak 网盘')).toBeVisible();
  expect(screen.queryByRole('button', { name: '夸克网盘' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'PikPak 网盘' })).not.toBeInTheDocument();
  expect(screen.queryByRole('tree')).not.toBeInTheDocument();
  await waitFor(() => expect(client.getCloudAccount).toHaveBeenCalledTimes(8));
});

it('keeps one provider workspace submenu after logout and login as a different account', async () => {
  const user = userEvent.setup();
  const client = createClient({ quark: { id: 'old', displayName: 'old-alice', provider: 'quark', authMethod: 'web' } });
  client.getCloudProviderCatalog.mockResolvedValue([cloudCatalog[0]]);
  client.completeCloudAuthorization.mockResolvedValue({ id: 'new', displayName: 'new-bob', provider: 'quark', authMethod: 'web' });
  render(<CloudWorkspace client={client} />);
  await screen.findByText('old-alice');
  await user.click(within(providerRow('夸克网盘')).getByRole('button', { name: '登出' }));
  await user.click(screen.getByRole('button', { name: '确认登出' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: '夸克网盘' })).not.toBeInTheDocument());
  await openAccount('夸克网盘');
  await user.click(screen.getByRole('button', { name: '使用网页授权' }));
  await user.click(screen.getByRole('button', { name: '我已完成授权' }));
  expect(await screen.findByText('new-bob')).toBeVisible();
  expect(screen.queryByText('old-alice')).not.toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: '夸克网盘' })).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: '夸克网盘' }));
  expect(await screen.findByRole('tree', { name: '夸克网盘文件' })).toBeVisible();
  expect(screen.queryByRole('tablist', { name: '夸克账号' })).not.toBeInTheDocument();
});

it('renders authorization cards for every newly supported cloud service', async () => {
  const client = createClient();
  render(<CloudWorkspace client={client as never} />);

  for (const label of ['百度网盘', '天翼云盘', '阿里云盘', '迅雷网盘']) {
    expect(await findProviderRow(label)).toBeVisible();
  }
  await waitFor(() => expect(client.getCloudAccount).toHaveBeenCalledTimes(8));
});

it('signs in to MEGA with its own form, including a two-factor code, and browses with full drive management', async () => {
  const user = userEvent.setup();
  const client = {
    ...createClient(),
    loginMega: vi.fn().mockResolvedValue({ id: 'mega-user', displayName: 'me@example.com', provider: 'mega', authMethod: 'password' }),
  };
  render(<CloudWorkspace client={client} />);

  const card = await openAccount('MEGA');
  // No official web window and no generic username field: MEGA has its own form.
  expect(within(card).queryByRole('button', { name: '使用网页授权' })).not.toBeInTheDocument();
  expect(within(card).queryByLabelText('账号')).not.toBeInTheDocument();
  await user.type(within(card).getByLabelText('MEGA 邮箱'), 'me@example.com');
  await user.type(within(card).getByLabelText('密码'), 'secret');
  await user.type(within(card).getByLabelText('两步验证码（未开启可留空）'), '123456');
  await user.click(within(card).getByRole('button', { name: '登录' }));

  expect(client.loginMega).toHaveBeenCalledWith({ email: 'me@example.com', password: 'secret', secondFactor: '123456' });
  expect(client.loginCloudWithPassword).not.toHaveBeenCalled();
  expect(await screen.findByText('me@example.com')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'MEGA' }));
  expect(await screen.findByRole('tree', { name: 'MEGA文件' })).toBeVisible();
  // Full management: upload, new folder, recycle bin, my shares and shared-with-me entries.
  expect(await screen.findByRole('button', { name: '上传文件', exact: true })).toBeVisible();
  expect(screen.getByRole('button', { name: '新建目录' })).toBeVisible();
  expect(screen.getByText('回收站')).toBeVisible();
  expect(screen.getByText('我的分享')).toBeVisible();
  expect(screen.getByText('与我共享')).toBeVisible();
});

it('shows the localized MEGA failure and omits an empty two-factor code', async () => {
  const user = userEvent.setup();
  const client = {
    ...createClient(),
    loginMega: vi.fn().mockRejectedValue({ code: 'mega_mfa_required', message: 'cloud.error.mega.mfaRequired' }),
  };
  render(<CloudWorkspace client={client} />);

  const card = await openAccount('MEGA');
  await user.type(within(card).getByLabelText('MEGA 邮箱'), 'me@example.com');
  await user.type(within(card).getByLabelText('密码'), 'secret');
  await user.click(within(card).getByRole('button', { name: '登录' }));

  expect(client.loginMega).toHaveBeenCalledWith({ email: 'me@example.com', password: 'secret' });
  expect(await within(card).findByText('此 MEGA 账号已开启两步验证，请填写验证码后重新登录。')).toBeVisible();
  // The password is released after the attempt; the e-mail stays for a retry.
  expect(within(card).getByLabelText('密码')).toHaveValue('');
  expect(within(card).getByLabelText('MEGA 邮箱')).toHaveValue('me@example.com');
});

it('keeps account-less providers out of the drive cards, navigation and account recovery', async () => {
  const client = createClient({ quark: { id: 'q', displayName: 'alice', provider: 'quark', authMethod: 'web' } });
  // The registry declares the provider account-less: it only serves public links.
  client.getCloudProviderCatalog.mockResolvedValue(cloudCatalog.map(descriptor => descriptor.provider === 'mega' ? { ...descriptor, account: false } : descriptor));
  render(<CloudWorkspace client={client as never} />);

  await findProviderRow('夸克网盘');
  expect(document.querySelector('[data-cloud-provider=mega]')).not.toBeInTheDocument();
  await waitFor(() => expect(client.getCloudAccount).toHaveBeenCalledTimes(7));
  expect(client.getCloudAccount).not.toHaveBeenCalledWith('mega');
  expect(screen.queryByRole('button', { name: /MEGA/ })).not.toBeInTheDocument();
});

it('keeps the UC web authorization action available when the legacy capability endpoint is unavailable', async () => {
  const client = createClient();
  client.getCloudAuthorizationCapabilities.mockImplementation((provider: string) => provider === 'uc'
    ? Promise.reject(new Error('能力查询暂不可用'))
    : Promise.resolve({ provider, web: true, password: provider === 'pikpak' || provider === 'baidu' || provider === 'tianyi', passwordLoginMode: provider === 'pikpak' || provider === 'baidu' || provider === 'tianyi' ? 'rustDirect' : provider === 'aliyun' || provider === 'xunlei' ? 'officialWebView' : 'none' }));
  render(<CloudWorkspace client={client as never} />);

  const ucAuthorization = await openAccount('UC 网盘');
  expect(within(ucAuthorization).getByRole('button', { name: '使用网页授权' })).toBeEnabled();
  expect(within(ucAuthorization).queryByLabelText('UC账号')).not.toBeInTheDocument();
  expect(client.getCloudAuthorizationCapabilities).not.toHaveBeenCalled();
});

it('opens a recovered UC account at root 0', async () => {
  const user = userEvent.setup();
  const client = createClient({
    uc: { id: 'uc-1', displayName: 'uc-alice', provider: 'uc' as never, authMethod: 'web' }
  });
  render(<CloudWorkspace client={client as never} />);

  await user.click(await screen.findByRole('button', { name: 'UC 网盘' }));
  expect(await screen.findByRole('tree', { name: 'UC 网盘文件' })).toBeVisible();
  expect(client.listCloudDirectory).toHaveBeenLastCalledWith('uc', '0');
});

it('ignores a recovered account when the provider does not match the request', async () => {
  const client = createClient();
  client.getCloudAccount.mockResolvedValue({ id: 'p-1', displayName: 'p-alice', provider: 'pikpak', authMethod: 'password' });
  render(<CloudWorkspace client={client as never} />);

  await waitFor(() => expect(client.getCloudAccount).toHaveBeenCalledTimes(8));
  expect(screen.getAllByRole('button', { name: 'PikPak 网盘' })).toHaveLength(1);
  expect(screen.queryByRole('button', { name: '夸克网盘' })).not.toBeInTheDocument();
});

it('shows the management shell and completed recoveries while a provider remains pending', async () => {
  let resolveQuark!: (account: TestAccount) => void;
  let resolvePikpak!: (account: TestAccount) => void;
  const quark = new Promise<TestAccount>((resolve) => { resolveQuark = resolve; });
  const pikpak = new Promise<TestAccount>((resolve) => { resolvePikpak = resolve; });
  const client = createClient();
  client.getCloudAccount.mockImplementation((provider: 'quark' | 'pikpak') => provider === 'quark' ? quark : pikpak);

  render(<CloudWorkspace client={client} />);

  expect(screen.getByRole('button', { name: '我的网盘' })).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent('正在读取网盘账号状态');
  expect(screen.queryByRole('button', { name: '使用网页授权' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '登录PikPak账号' })).not.toBeInTheDocument();

  resolveQuark({ id: 'q-1', displayName: 'q-alice', provider: 'quark', authMethod: 'web' });
  expect(await screen.findByRole('button', { name: '夸克网盘' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'PikPak 网盘' })).not.toBeInTheDocument();
  resolvePikpak({ id: 'p-1', displayName: 'p-alice', provider: 'pikpak', authMethod: 'password' });
  await screen.findByRole('button', { name: 'PikPak 网盘' });
  expect(screen.getByRole('button', { name: 'PikPak 网盘' })).toBeVisible();
  expect(screen.queryByText('正在读取网盘账号状态')).not.toBeInTheDocument();
});

it('refreshes all account providers and updates each row independently', async () => {
  const user = userEvent.setup();
  const quark: TestAccount = { id: 'q', displayName: 'alice', provider: 'quark', authMethod: 'web' };
  const client = createClient({ quark });
  client.getCloudProviderCatalog.mockResolvedValue(cloudCatalog.slice(0, 3));
  render(<CloudWorkspace client={client} />);
  const refresh = screen.getByRole('button', { name: '刷新所有网盘状态' });
  await waitFor(() => expect(refresh).toBeEnabled());

  let resolveQuark!: (account: TestAccount) => void;
  const pendingQuark = new Promise<TestAccount>(resolve => { resolveQuark = resolve; });
  client.getCloudAccount.mockClear();
  client.getCloudAccount.mockImplementation(provider => {
    if (provider === 'quark') return pendingQuark;
    if (provider === 'pikpak') return Promise.reject({ code: 'credentials_expired', message: '登录已过期' });
    return Promise.reject({ code: 'not_authorized' });
  });

  await user.click(refresh);
  expect(refresh).toBeDisabled();
  expect(client.getCloudAccount.mock.calls).toEqual([['quark'], ['pikpak'], ['baidu']]);
  expect(screen.getByRole('status')).toHaveTextContent('正在读取网盘账号状态');
  expect(providerRow('夸克网盘')).toHaveTextContent('检查中');
  expect(providerRow('PikPak 网盘')).toHaveTextContent('授权失效');
  expect(providerRow('百度网盘')).toHaveTextContent('未授权');

  await act(async () => { resolveQuark({ ...quark, displayName: 'alice-updated' }); });
  expect(refresh).toBeEnabled();
  expect(providerRow('夸克网盘')).toHaveTextContent('alice-updated');
  expect(providerRow('夸克网盘')).toHaveTextContent('已授权');
  expect(screen.queryByText('正在读取网盘账号状态')).not.toBeInTheDocument();
  expect(client.listCloudDirectory).not.toHaveBeenCalled();
  expect(client.beginCloudAuthorization).not.toHaveBeenCalled();
});

it('retries loading the provider catalog from the refresh button after startup fails', async () => {
  const user = userEvent.setup();
  const client = createClient();
  client.getCloudProviderCatalog.mockRejectedValueOnce(new Error('服务列表读取失败')).mockResolvedValueOnce([cloudCatalog[0]]);
  render(<CloudWorkspace client={client} />);
  expect(await screen.findByText(/服务列表读取失败/)).toBeVisible();

  const refresh = screen.getByRole('button', { name: '刷新所有网盘状态' });
  await user.click(refresh);
  expect(await findProviderRow('夸克网盘')).toBeVisible();
  await waitFor(() => expect(refresh).toBeEnabled());
  expect(client.getCloudProviderCatalog).toHaveBeenCalledTimes(2);
  expect(client.getCloudAccount.mock.calls).toEqual([['quark']]);
  expect(screen.queryByText(/服务列表读取失败/)).not.toBeInTheDocument();
});

it('adds a provider submenu after priority password login and keeps account controls in management', async () => {
  const user = userEvent.setup();
  const client = createClient();
  render(<CloudWorkspace client={client} />);

  const pikpakAuthorization = await openAccount('PikPak 网盘');
  await user.type(within(pikpakAuthorization).getByLabelText('账号'), 'alice');
  await user.type(within(pikpakAuthorization).getByLabelText('密码'), 'secret');
  await user.click(within(pikpakAuthorization).getByRole('button', { name: '登录' }));

  expect(await screen.findByRole('button', { name: 'PikPak 网盘' })).not.toHaveAttribute('aria-current');
  expect(screen.getByRole('button', { name: '我的网盘' })).toHaveAttribute('aria-current', 'page');
  expect(providerRow('PikPak 网盘')).toHaveTextContent('已授权');
  expect(within(providerRow('PikPak 网盘')).getByRole('button', { name: '刷新' })).toBeVisible();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.queryByRole('tree')).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'PikPak 网盘' }));
  expect(await screen.findByRole('tree', { name: 'PikPak 网盘文件' })).toBeVisible();
  expect(screen.queryByRole('button', { name: '已经登录' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '登出' })).not.toBeInTheDocument();
});

it('adds a Quark file submenu after web authorization without moving authorization actions into it', async () => {
  const user = userEvent.setup();
  const client = createClient();
  render(<CloudWorkspace client={client} />);

  await openAccount('夸克网盘');
  await user.click(screen.getByRole('button', { name: '使用网页授权' }));
  await user.click(screen.getByRole('button', { name: '我已完成授权' }));

  expect(await screen.findByRole('button', { name: '夸克网盘' })).not.toHaveAttribute('aria-current');
  expect(providerRow('夸克网盘')).toHaveTextContent('已授权');
  expect(within(providerRow('夸克网盘')).getByRole('button', { name: '刷新' })).toBeVisible();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: '夸克网盘' }));
  expect(await screen.findByRole('tree', { name: '夸克网盘文件' })).toBeVisible();
  expect(screen.queryByRole('table', { name: '网盘账号和授权状态' })).not.toBeInTheDocument();
  expect(screen.queryByText('退出授权')).not.toBeInTheDocument();
});

it('automatically adds the Aliyun workspace submenu after web authorization completes', async () => {
  const user = userEvent.setup();
  const client = createClient();
  render(<CloudWorkspace client={client as never} />);

  const aliyunAuthorization = await openAccount('阿里云盘');
  await user.click(within(aliyunAuthorization).getByRole('button', { name: '使用网页授权' }));
  await act(async () => { client.emitAuthorization({ id: 'ali', displayName: 'alice', provider: 'aliyun', authMethod: 'web' }); });

  expect(await screen.findByRole('button', { name: '阿里云盘' }, { timeout: 1_500 })).not.toHaveAttribute('aria-current');
  expect(client.completeCloudAuthorization).not.toHaveBeenCalled();
});

it('recovers accounts into submenus while still opening on cloud management', async () => {
  const client = createClient({ quark: { id: 'q-1', displayName: 'q-alice', provider: 'quark', authMethod: 'web' } });
  render(<CloudWorkspace client={client} />);

  expect(await screen.findByRole('button', { name: '夸克网盘' })).not.toHaveAttribute('aria-current');
  expect(screen.getByRole('button', { name: '我的网盘' })).toHaveAttribute('aria-current', 'page');
  expect(screen.queryByRole('tree')).not.toBeInTheDocument();
  expect(client.listCloudDirectory).not.toHaveBeenCalled();
  await waitFor(() => expect(client.getCloudAccount).toHaveBeenCalledTimes(8));
});

it('shows only authorized provider submenus and switches their real directory views', async () => {
  const user = userEvent.setup();
  const client = createClient({ quark: { id: 'q-1', displayName: 'q-alice', provider: 'quark', authMethod: 'web' }, pikpak: { id: 'p-1', displayName: 'p-alice', provider: 'pikpak', authMethod: 'password' } });
  render(<CloudWorkspace client={client} />);

  await screen.findByRole('button', { name: '夸克网盘' });
  expect(screen.getByRole('button', { name: 'PikPak 网盘' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: '夸克网盘' }));
  expect(await screen.findByText('quark-文件.txt')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'PikPak 网盘' }));
  expect(await screen.findByText('pikpak-文件.txt')).toBeVisible();
});

it('logs out from management, removes the provider submenu, and stays on management', async () => {
  const user = userEvent.setup();
  const client = createClient({ quark: { id: 'q-1', displayName: 'q-alice', provider: 'quark', authMethod: 'web' } });
  render(<CloudWorkspace client={client} />);

  await screen.findByRole('button', { name: '夸克网盘' });
  await user.click(within(providerRow('夸克网盘')).getByRole('button', { name: '登出' }));
  await user.click(screen.getByRole('button', { name: '确认登出' }));

  await waitFor(() => expect(screen.queryByRole('button', { name: '夸克网盘' })).not.toBeInTheDocument());
  expect(screen.getByRole('button', { name: '我的网盘' })).toHaveAttribute('aria-current', 'page');
  expect(providerRow('夸克网盘')).toBeVisible();
  expect(screen.queryByRole('tree')).not.toBeInTheDocument();
});

it('returns to management if the removed provider is selected while logout is pending', async () => {
  const user = userEvent.setup();
  const client = createClient({ quark: { id: 'q-1', displayName: 'q-alice', provider: 'quark', authMethod: 'web' } });
  let finishLogout!: () => void;
  client.logoutCloud.mockReturnValue(new Promise<void>(resolve => { finishLogout = resolve; }));
  render(<CloudWorkspace client={client} />);
  const submenu = await screen.findByRole('button', { name: '夸克网盘' });
  await user.click(within(providerRow('夸克网盘')).getByRole('button', { name: '登出' }));
  await user.click(screen.getByRole('button', { name: '确认登出' }));
  await user.click(submenu);
  expect(await screen.findByRole('tree', { name: '夸克网盘文件' })).toBeVisible();
  await act(async () => { finishLogout(); });
  expect(screen.queryByRole('button', { name: '夸克网盘' })).not.toBeInTheDocument();
  expect(screen.getByRole('region', { name: '网盘管理' })).toBeVisible();
  expect(screen.getByRole('button', { name: '我的网盘' })).toHaveAttribute('aria-current', 'page');
});

it('follows the pointer with a provider card preview and saves its calculated insertion order on release', async () => {
  class TestPointerEvent extends MouseEvent {
    pointerId: number;
    constructor(type: string, init: MouseEventInit & { pointerId?: number } = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
    }
  }
  const originalPointerEvent = window.PointerEvent;
  Object.defineProperty(window, 'PointerEvent', { configurable: true, value: TestPointerEvent });
  const originalElementFromPoint = document.elementFromPoint;
  const storageKey = 'versadown.cloud-provider-card-order';
  window.localStorage.removeItem(storageKey);
  const client = createClient();
  client.getCloudProviderCatalog.mockResolvedValue([cloudCatalog[0], cloudCatalog[1], cloudCatalog[2]]);
  const view = render(<CloudWorkspace client={client} />);

  const quarkCard = await findProviderRow('夸克网盘');
  const pikpakCard = providerRow('PikPak 网盘');
  const baiduCard = providerRow('百度网盘');
  const grid = screen.getByRole('region', { name: '网盘管理' }).querySelector('.cloud-provider-auths')!;
  const quarkHeader = within(quarkCard).getByRole('button', { name: '调整夸克网盘顺序' });
  const rect = (left: number, top: number) => ({ top, bottom: top + 120, height: 120, left, right: left + 240, width: 240, x: left, y: top, toJSON: () => ({}) });
  vi.spyOn(quarkCard, 'getBoundingClientRect').mockReturnValue(rect(0, 0));
  vi.spyOn(baiduCard, 'getBoundingClientRect').mockReturnValue(rect(0, 160));
  vi.spyOn(grid, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 320, height: 320, left: 0, right: 500, width: 500, x: 0, y: 0, toJSON: () => ({}) });
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: vi.fn(() => baiduCard) });

  fireEvent.pointerDown(quarkHeader, { pointerId: 7, button: 0, clientX: 20, clientY: 20 });
  fireEvent.pointerMove(quarkHeader, { pointerId: 7, clientX: 210, clientY: 270 });

  const preview = document.querySelector<HTMLElement>('.cloud-provider-drag-preview');
  expect(preview).toHaveStyle({ left: '190px', top: '250px' });
  expect(accountOrder()).toEqual(['pikpak', 'baidu', 'quark']);
  expect(baiduCard).toHaveClass('cloud-provider-drop-target');
  expect(pikpakCard).not.toHaveClass('cloud-provider-drop-target');

  fireEvent.pointerUp(quarkHeader, { pointerId: 7, clientX: 210, clientY: 270 });
  expect(document.querySelector('.cloud-provider-drag-preview')).not.toBeInTheDocument();
  expect(JSON.parse(window.localStorage.getItem(storageKey) ?? '[]')).toEqual(['pikpak', 'baidu', 'quark']);
  expect(pikpakCard).toBeVisible();
  const authorization = await openAccount('夸克网盘');
  fireEvent.click(within(authorization).getByRole('button', { name: '查看夸克网盘信息' }));
  expect(within(authorization).getByText('官方网站')).toBeVisible();
  view.unmount();
  render(<CloudWorkspace client={client} />);
  await findProviderRow('夸克网盘');
  expect(accountOrder()).toEqual(['pikpak', 'baidu', 'quark']);
  window.localStorage.removeItem(storageKey);
  if (originalElementFromPoint) Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: originalElementFromPoint });
  else delete (document as Document & { elementFromPoint?: typeof document.elementFromPoint }).elementFromPoint;
  if (originalPointerEvent) Object.defineProperty(window, 'PointerEvent', { configurable: true, value: originalPointerEvent });
  else delete (window as Window & { PointerEvent?: typeof window.PointerEvent }).PointerEvent;
});
