import { invoke } from '@tauri-apps/api/core';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, vi } from 'vitest';
import { UsageStatisticsSettings } from './UsageStatisticsSettings';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('../lib/api', () => ({ isTauriRuntime: () => true }));

const off = { available: true, enabled: false, deletionPending: false, noticeVersion: 1, installationId: null };
const deviceCode = '70932458-a470-4994-9aa5-ca74b16c4a1f';

beforeEach(() => vi.mocked(invoke).mockReset());

it('discloses the notice before opt-in and allows immediate withdrawal from the same section', async () => {
  let current: typeof off & { installationId: string | null } = off;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'get_usage_statistics_settings') return current as never;
    current = args?.enabled
      ? { ...off, enabled: true, installationId: deviceCode }
      : { ...off, deletionPending: true };
    return current as never;
  });
  const user = userEvent.setup();
  render(<UsageStatisticsSettings />);

  const allow = await screen.findByRole('button', { name: '允许使用统计' });
  expect(screen.getByText('上报已关闭')).toBeVisible();
  expect(screen.getByRole('link', { name: '阅读桌面端使用统计隐私说明' })).toHaveAttribute('href', 'https://www.versadown.com/privacy/desktop-statistics/');
  expect(invoke).toHaveBeenCalledWith('get_usage_statistics_settings');
  expect(invoke).not.toHaveBeenCalledWith('set_usage_statistics_enabled', expect.anything());

  await user.click(allow);
  expect(invoke).toHaveBeenCalledWith('set_usage_statistics_enabled', { enabled: true, noticeVersion: 1 });
  expect(await screen.findByText(deviceCode)).toBeVisible();

  await user.click(screen.getByRole('button', { name: '关闭并删除已上报数据' }));
  expect(invoke).toHaveBeenCalledWith('set_usage_statistics_enabled', { enabled: false, noticeVersion: 1 });
  expect(await screen.findByRole('status')).toHaveTextContent('服务端删除待完成');
  expect(screen.getByText('上报已关闭')).toBeVisible();
  expect(screen.queryByText(deviceCode)).not.toBeInTheDocument();
});

it('keeps reporting off if a consent change cannot be saved', async () => {
  vi.mocked(invoke)
    .mockResolvedValue(off)
    .mockResolvedValueOnce(off)
    .mockRejectedValueOnce(new Error('settings write failed'));
  render(<UsageStatisticsSettings />);
  await userEvent.click(await screen.findByRole('button', { name: '允许使用统计' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('无法保存统计选择');
  expect(screen.getByText('上报已关闭')).toBeVisible();
});
