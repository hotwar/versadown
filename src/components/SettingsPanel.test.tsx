import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { SettingsPanel } from './SettingsPanel';
import { defaultSettings } from '../lib/api';
import * as api from '../lib/api';
import { t } from '../i18n';

afterEach(() => vi.restoreAllMocks());

const initial = { ...defaultSettings, downloadDirectory: '/Downloads', lastDownloadDirectory: '/Last', proxy: { ...defaultSettings.proxy, host: 'proxy.test' }, aria2: { ...defaultSettings.aria2, p2pUploadLimit: 1048576 } };
const saveButton = (group: string) => screen.getByRole('button', { name: t('ui.settings.saveGroup', { group }) });
const openGroup = async (user: ReturnType<typeof userEvent.setup>, title: string) => { await user.click(screen.getByText(title, { selector: 'summary' })); };

it('provides four settings categories and ten keyboard-operable palette choices', async () => {
  const user = userEvent.setup();
  render(<SettingsPanel initial={initial} onChange={vi.fn()} />);
  expect(screen.getAllByRole('tab')).toHaveLength(4);
  const palette = screen.getByRole('radiogroup', { name: t('settings.appearance') });
  const colors = within(palette).getAllByRole('radio');
  expect(colors).toHaveLength(10);
  await user.click(within(palette).getByRole('radio', { name: t('ui.theme.silver') }));
  await user.keyboard('{ArrowRight}');
  expect(document.documentElement).toHaveAttribute('data-theme', 'snow');
  expect(localStorage.getItem('theme-mode')).toBe('snow');
  expect(colors[2]).toHaveAccessibleName(t('ui.theme.snow'));
  expect(colors[2]).toHaveFocus();
  await user.keyboard('{ArrowRight}');
  expect(document.documentElement).toHaveAttribute('data-theme', 'mint');
  expect(colors[3]).toHaveFocus();
  expect(screen.getByRole('combobox', { name: t('settings.language.label') })).toBeVisible();
  await user.click(screen.getByRole('combobox', { name: t('settings.language.label') }));
  expect(screen.getAllByRole('option')).toHaveLength(11);
});

it('keeps desktop edits until its explicit save and preserves them across category navigation', async () => {
  const user = userEvent.setup(), onChange = vi.fn().mockResolvedValue(undefined);
  render(<SettingsPanel initial={initial} onChange={onChange} />);
  await user.click(screen.getByRole('checkbox', { name: t('settings.downloadNotifications') }));
  expect(onChange).not.toHaveBeenCalled();
  await user.click(screen.getByRole('tab', { name: t('ui.settings.network') }));
  await user.click(screen.getByRole('tab', { name: t('ui.settings.general') }));
  expect(screen.getByRole('checkbox', { name: t('settings.downloadNotifications') })).not.toBeChecked();
  await user.click(saveButton(t('ui.settings.desktop')));
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ downloadStatusNotifications: false }), expect.any(Object));
});

it('can be controlled by sidebar navigation without duplicating tabs', () => {
  const { rerender } = render(<SettingsPanel initial={initial} onChange={vi.fn()} hideNavigation category="transfer" />);
  expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: t('settings.directory.label') })).toBeVisible();
  rerender(<SettingsPanel initial={initial} onChange={vi.fn()} hideNavigation category="network" />);
  expect(screen.queryByRole('textbox', { name: t('settings.directory.label') })).not.toBeInTheDocument();
  expect(screen.getByRole('radiogroup', { name: t('ui.settings.connectionMode') })).toBeVisible();
});

it('saves directory commits and last-location policy without replacing the remembered path', async () => {
  const user = userEvent.setup(), onChange = vi.fn().mockResolvedValue(undefined);
  render(<SettingsPanel initial={initial} category="transfer" onChange={onChange} browseDirectory={async () => '/Picked'} />);
  const directory = screen.getByRole('textbox', { name: t('settings.directory.label') });
  await user.clear(directory); await user.type(directory, '/Fixed'); await user.click(screen.getByRole('heading', { name: t('ui.settings.location') }));
  await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ downloadDirectory: '/Fixed', lastDownloadDirectory: '/Last' }), expect.any(Object)));
  await user.click(screen.getByRole('checkbox', { name: t('ui.settings.useLast') }));
  await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ downloadDirectory: '/Fixed', useLastDownloadDirectory: true }), expect.any(Object)));
  expect(directory).toHaveValue('/Last');
  expect(directory).toBeDisabled();
  expect(screen.getByRole('button', { name: t('ui.chooseDirectory') })).toBeDisabled();
  await user.click(screen.getByRole('checkbox', { name: t('ui.settings.useLast') }));
  await waitFor(() => expect(directory).toBeEnabled());
  expect(directory).toHaveValue('/Fixed');
  await user.click(screen.getByRole('button', { name: t('ui.chooseDirectory') }));
  await waitFor(() => expect(directory).toHaveValue('/Picked'));
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ downloadDirectory: '/Picked', lastDownloadDirectory: '/Last' }), expect.any(Object));
});

it('keeps an invalid directory editable with its error at the field', async () => {
  const user = userEvent.setup(), onChange = vi.fn().mockRejectedValue(new Error('目录不可写'));
  render(<SettingsPanel initial={initial} category="transfer" onChange={onChange} />);
  const directory = screen.getByRole('textbox', { name: t('settings.directory.label') });
  await user.clear(directory); await user.type(directory, '/NotWritable'); await user.click(screen.getByRole('heading', { name: t('ui.settings.location') }));
  await waitFor(() => expect(directory).toHaveAccessibleDescription('目录不可写'));
  expect(directory).toHaveValue('/NotWritable');
  expect(directory).toHaveAttribute('aria-invalid', 'true');
});

it('saves bandwidth in bytes while leaving unsaved proxy settings out of the request', async () => {
  const user = userEvent.setup(), onChange = vi.fn().mockResolvedValue(undefined);
  render(<SettingsPanel initial={initial} category="network" onChange={onChange} />);
  await user.click(screen.getByRole('radio', { name: t('settings.proxy.mode.manual') }));
  const host = screen.getByRole('textbox', { name: t('settings.proxy.server') });
  await user.clear(host); await user.type(host, 'unsaved.test');
  const limit = screen.getByRole('spinbutton', { name: t('settings.overallDownloadLimit') });
  await user.clear(limit); await user.type(limit, '2.56');
  expect(limit).toHaveValue(2.5);
  await user.click(saveButton(t('ui.settings.bandwidth')));
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ proxy: initial.proxy, aria2: expect.objectContaining({ overallDownloadLimit: 2621440 }) }), expect.any(Object));
  expect(host).toHaveValue('unsaved.test');
});

it.each(['direct', 'system'] as const)('saves %s proxy mode and keeps the manual address for later', async mode => {
  const user = userEvent.setup(), onChange = vi.fn().mockResolvedValue(undefined);
  render(<SettingsPanel initial={{ ...initial, proxy: { ...initial.proxy, enabled: true } }} category="network" onChange={onChange} />);
  await user.click(screen.getByRole('radio', { name: t(`settings.proxy.mode.${mode}`) }));
  expect(screen.queryByRole('textbox', { name: t('settings.proxy.server') })).not.toBeInTheDocument();
  await user.click(saveButton(t('ui.settings.proxy')));
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ proxy: { ...initial.proxy, enabled: false, direct: mode === 'direct' } }), expect.any(Object));
});

it('reports backend failures in the fixed channel without announcing successful save', async () => {
  const user = userEvent.setup(), onNotice = vi.fn();
  render(<SettingsPanel initial={initial} category="network" onChange={vi.fn().mockRejectedValue(new Error('连接被拒绝'))} onNotice={onNotice} />);
  await user.click(saveButton(t('ui.settings.proxy')));
  await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith({ kind: 'error', message: expect.stringContaining('连接被拒绝') }));
  expect(onNotice).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'success' }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('validates numeric fields inline before calling the backend', async () => {
  const user = userEvent.setup(), onChange = vi.fn();
  render(<SettingsPanel initial={initial} category="transfer" onChange={onChange} />);
  const count = screen.getByRole('spinbutton', { name: t('settings.aria2.maxTasks') });
  fireEvent.change(count, { target: { value: '65' } });
  await user.click(saveButton(t('ui.settings.concurrency')));
  expect(onChange).not.toHaveBeenCalled();
  expect(count).toHaveAttribute('aria-invalid', 'true');
  expect(count).toHaveAccessibleDescription(t('ui.settings.maximumValue', { value: 64 }));
  expect(count).toHaveFocus();
  fireEvent.change(count, { target: { value: '5' } });
  expect(count).not.toHaveAttribute('aria-invalid');
});

it('loads AI models only on request and saves only after explicit confirmation', async () => {
  const user = userEvent.setup(), loadAiModels = vi.fn().mockResolvedValue(['model-a', 'model-b']);
  const saveAiSettings = vi.fn().mockResolvedValue({ enabled: true, baseUrl: 'https://gateway.test/v1', model: 'model-b', apiKeyConfigured: true });
  render(<SettingsPanel initial={initial} category="advanced" onChange={vi.fn()} loadAiModels={loadAiModels} saveAiSettings={saveAiSettings} />);
  await openGroup(user, t('ui.settings.ai'));
  await user.click(screen.getByRole('checkbox', { name: t('settings.ai.enabled') }));
  await user.type(screen.getByRole('textbox', { name: t('settings.ai.serviceAddress') }), 'https://gateway.test/v1');
  await user.type(screen.getByLabelText(t('settings.ai.apiKey')), 'local-secret');
  await user.click(screen.getByRole('combobox', { name: t('settings.ai.model') }));
  expect(loadAiModels).not.toHaveBeenCalled();
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('button', { name: t('ui.settings.loadModels') }));
  await user.click(screen.getByRole('combobox', { name: t('settings.ai.model') }));
  await user.click(screen.getByRole('option', { name: 'model-b' }));
  expect(saveAiSettings).not.toHaveBeenCalled();
  await user.click(saveButton(t('ui.settings.ai')));
  expect(saveAiSettings).toHaveBeenCalledWith({ enabled: true, baseUrl: 'https://gateway.test/v1', model: 'model-b', apiKey: 'local-secret' });
});

it('retains draft cookie paths and never saves them with another group', async () => {
  const user = userEvent.setup(), onChange = vi.fn().mockResolvedValue(undefined), browseVideoCookieFile = vi.fn().mockResolvedValue('/cookies/new.txt');
  render(<SettingsPanel initial={{ ...initial, videoCookieFile: '/cookies/saved.txt' }} category="advanced" onChange={onChange} browseVideoCookieFile={browseVideoCookieFile} />);
  await openGroup(user, t('ui.settings.video'));
  await user.click(screen.getByRole('button', { name: t('settings.videoCookies.choose') }));
  expect(onChange).not.toHaveBeenCalled();
  await openGroup(user, t('ui.settings.diagnostics'));
  await user.click(saveButton(t('ui.settings.diagnostics')));
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ videoCookieFile: '/cookies/saved.txt' }), expect.any(Object));
  expect(screen.getByRole('textbox', { name: t('settings.videoCookies.path') })).toHaveValue('/cookies/new.txt');
  await user.click(saveButton(t('ui.settings.video')));
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ videoCookieFile: '/cookies/new.txt' }), expect.any(Object));
});

it('retains the privacy password workflow while keeping internal metadata settings hidden', async () => {
  const user = userEvent.setup(), configurePrivacyDownload = vi.fn().mockResolvedValue({ ...initial, privacyDownloadEnabled: true, privacyPasswordConfigured: true });
  render(<SettingsPanel initial={initial} category="advanced" onChange={vi.fn()} configurePrivacyDownload={configurePrivacyDownload} />);
  await openGroup(user, t('ui.settings.privacy'));
  await user.click(screen.getByRole('checkbox', { name: t('settings.privacy.enabled') }));
  await user.type(screen.getByLabelText(t('settings.privacy.newPassword')), 'private-pass');
  await user.type(screen.getByLabelText(t('settings.privacy.confirmPassword')), 'private-pass');
  await user.click(screen.getByRole('button', { name: t('settings.privacy.savePassword') }));
  expect(configurePrivacyDownload).toHaveBeenCalledWith(true, undefined, 'private-pass');
  expect(screen.queryByText('启用磁链元数据服务')).not.toBeInTheDocument();
});

it('keeps RPC and diagnostic saves independent and toggles RPC token visibility', async () => {
  const user = userEvent.setup(), onChange = vi.fn().mockResolvedValue(undefined);
  render(<SettingsPanel initial={initial} category="advanced" onChange={onChange} />);
  await openGroup(user, t('ui.settings.rpc'));
  const token = screen.getByLabelText(t('settings.aria2.rpcToken'));
  await user.type(token, 'draft-token');
  await user.click(screen.getByRole('button', { name: t('settings.aria2.showToken') }));
  expect(token).toHaveAttribute('type', 'text');
  await openGroup(user, t('ui.settings.diagnostics'));
  await user.click(screen.getByRole('checkbox', { name: t('settings.debugLogging') }));
  await user.click(saveButton(t('ui.settings.diagnostics')));
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ aria2: expect.objectContaining({ debugLogging: true, rpcToken: initial.aria2.rpcToken }) }), expect.any(Object));
  await user.click(saveButton(t('ui.settings.rpc')));
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ aria2: expect.objectContaining({ debugLogging: true, rpcToken: 'draft-token' }) }), expect.any(Object));
});


it('hides private and AI fields until enabled while keeping the AI off state saveable', async () => {
  const user = userEvent.setup();
  render(<SettingsPanel initial={initial} category="advanced" onChange={vi.fn()} saveAiSettings={vi.fn()} />);
  await openGroup(user, t('ui.settings.privacy'));
  expect(screen.getByLabelText(t('settings.privacy.newPassword'))).not.toBeVisible();
  expect(screen.queryByRole('button', { name: t('settings.privacy.savePassword') })).not.toBeInTheDocument();
  await user.click(screen.getByRole('checkbox', { name: t('settings.privacy.enabled') }));
  expect(screen.getByLabelText(t('settings.privacy.newPassword'))).toBeVisible();
  expect(screen.getByLabelText(t('settings.privacy.confirmPassword'))).toBeVisible();
  await user.click(screen.getByRole('checkbox', { name: t('settings.privacy.enabled') }));
  expect(screen.getByLabelText(t('settings.privacy.newPassword'))).not.toBeVisible();
  await openGroup(user, t('ui.settings.ai'));
  expect(screen.getByLabelText(t('settings.ai.serviceAddress'))).not.toBeVisible();
  expect(saveButton(t('ui.settings.ai'))).toBeEnabled();
  await user.click(screen.getByRole('checkbox', { name: t('settings.ai.enabled') }));
  expect(screen.getByLabelText(t('settings.ai.serviceAddress'))).toBeVisible();
});

it('requires matching confirmation when replacing an already configured privacy password', async () => {
  const user = userEvent.setup();
  const configured = { ...initial, privacyDownloadEnabled: true, privacyPasswordConfigured: true };
  const configurePrivacyDownload = vi.fn().mockResolvedValue(configured);
  render(<SettingsPanel initial={configured} category="advanced" onChange={vi.fn()} configurePrivacyDownload={configurePrivacyDownload} />);
  await openGroup(user, t('ui.settings.privacy'));
  await user.type(screen.getByLabelText(t('settings.privacy.currentPassword')), 'old-password');
  await user.type(screen.getByLabelText(t('settings.privacy.newPassword')), 'replacement-password');
  const confirmation = screen.getByLabelText(t('settings.privacy.confirmPassword'));
  await user.type(confirmation, 'wrong-password');
  await user.click(screen.getByRole('button', { name: t('settings.privacy.savePassword') }));
  expect(configurePrivacyDownload).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent(t('settings.privacy.passwordMismatch'));
  await user.clear(confirmation); await user.type(confirmation, 'replacement-password');
  await user.click(screen.getByRole('button', { name: t('settings.privacy.savePassword') }));
  expect(configurePrivacyDownload).toHaveBeenCalledWith(true, 'old-password', 'replacement-password');
});

it('keeps the Xunlei draft separate from RPC saves and commits it explicitly', async () => {
  vi.spyOn(api, 'getXunleiEngineStatus').mockResolvedValue({ detected: true, available: true });
  const user = userEvent.setup(), onChange = vi.fn().mockResolvedValue(undefined);
  render(<SettingsPanel initial={initial} category="advanced" onChange={onChange} />);
  await openGroup(user, t('settings.xunlei.title'));
  const toggle = screen.getByRole('checkbox', { name: t('settings.xunlei.enabled') });
  expect(toggle).toBeChecked();
  await user.click(toggle);
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.getByText(/内置 aria2 通过代理下载/)).toBeVisible();
  await openGroup(user, t('ui.settings.rpc'));
  await user.click(saveButton(t('ui.settings.rpc')));
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ xunleiNativeEnabled: true }), { aria2: { rpcPort: initial.aria2.rpcPort, rpcToken: initial.aria2.rpcToken } });
  expect(toggle).not.toBeChecked();
  await user.click(saveButton(t('settings.xunlei.title')));
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ xunleiNativeEnabled: false }), { xunleiNativeEnabled: false });
});

it('preserves a failed Xunlei setting draft for retry and uses shared feedback', async () => {
  vi.spyOn(api, 'getXunleiEngineStatus').mockResolvedValue({ detected: true, available: true });
  const user = userEvent.setup(), onChange = vi.fn().mockRejectedValueOnce(new Error('磁盘不可写')).mockResolvedValueOnce(undefined);
  render(<SettingsPanel initial={initial} category="advanced" onChange={onChange} />);
  await openGroup(user, t('settings.xunlei.title'));
  const toggle = screen.getByRole('checkbox', { name: t('settings.xunlei.enabled') });
  await user.click(toggle);
  await user.click(saveButton(t('settings.xunlei.title')));
  expect(await screen.findByText(/磁盘不可写/)).toBeVisible();
  expect(toggle).not.toBeChecked();
  expect(screen.getByText(t('ui.settings.unsaved'))).toBeVisible();
  await user.click(saveButton(t('settings.xunlei.title')));
  await waitFor(() => expect(screen.queryByText(t('ui.settings.unsaved'))).not.toBeInTheDocument());
});

it.each(['not_installed', 'unsupported_version', 'unavailable', 'unsupported_platform'] as const)('disables Xunlei controls for %s while retaining the stored preference', async reason => {
  vi.spyOn(api, 'getXunleiEngineStatus').mockResolvedValue({ detected: reason !== 'not_installed', available: false, reason });
  const user = userEvent.setup(), onChange = vi.fn();
  render(<SettingsPanel initial={{ ...initial, xunleiNativeEnabled: true }} category="advanced" onChange={onChange} />);
  await openGroup(user, t('settings.xunlei.title'));
  await waitFor(() => expect(screen.getByRole('button', { name: t('settings.xunlei.refresh') })).toBeEnabled());
  const toggle = screen.getByRole('checkbox', { name: t('settings.xunlei.enabled') });
  expect(toggle).toBeDisabled();
  expect(toggle).toBeChecked();
  expect(saveButton(t('settings.xunlei.title'))).toBeDisabled();
  fireEvent.submit(toggle.closest('form')!);
  expect(onChange).not.toHaveBeenCalled();
});

it('disables pending and failed detection, then enables controls after a successful retry', async () => {
  let reject!: (error: Error) => void;
  const getStatus = vi.spyOn(api, 'getXunleiEngineStatus').mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }))
    .mockResolvedValueOnce({ detected: true, available: true });
  const user = userEvent.setup(), onChange = vi.fn();
  render(<SettingsPanel initial={{ ...initial, xunleiNativeEnabled: false }} category="advanced" onChange={onChange} />);
  await openGroup(user, t('settings.xunlei.title'));
  await waitFor(() => expect(getStatus).toHaveBeenCalledTimes(1));
  const toggle = screen.getByRole('checkbox', { name: t('settings.xunlei.enabled') });
  expect(toggle).toBeDisabled();
  expect(toggle).not.toBeChecked();
  expect(saveButton(t('settings.xunlei.title'))).toBeDisabled();
  reject(new Error('检测失败'));
  expect(await screen.findByText(t('settings.xunlei.checkFailed'))).toBeVisible();
  expect(toggle).toBeDisabled();
  await user.click(screen.getByRole('button', { name: t('settings.xunlei.refresh') }));
  await waitFor(() => expect(toggle).toBeEnabled());
  expect(saveButton(t('settings.xunlei.title'))).toBeEnabled();
  expect(toggle).not.toBeChecked();
  expect(onChange).not.toHaveBeenCalled();
});

it('retains an edited Xunlei draft without saving if rechecking loses engine availability', async () => {
  vi.spyOn(api, 'getXunleiEngineStatus').mockResolvedValueOnce({ detected: true, available: true })
    .mockResolvedValueOnce({ detected: false, available: false, reason: 'not_installed' });
  const user = userEvent.setup(), onChange = vi.fn();
  render(<SettingsPanel initial={initial} category="advanced" onChange={onChange} />);
  await openGroup(user, t('settings.xunlei.title'));
  const toggle = screen.getByRole('checkbox', { name: t('settings.xunlei.enabled') });
  await waitFor(() => expect(toggle).toBeEnabled());
  await user.click(toggle);
  expect(toggle).not.toBeChecked();
  await user.click(screen.getByRole('button', { name: t('settings.xunlei.refresh') }));
  expect(await screen.findByText(t('settings.xunlei.notInstalled'))).toBeVisible();
  expect(toggle).toBeDisabled();
  expect(toggle).not.toBeChecked();
  expect(screen.getByText(t('ui.settings.unsaved'))).toBeVisible();
  expect(saveButton(t('settings.xunlei.title'))).toBeDisabled();
  fireEvent.submit(toggle.closest('form')!);
  expect(onChange).not.toHaveBeenCalled();
});
