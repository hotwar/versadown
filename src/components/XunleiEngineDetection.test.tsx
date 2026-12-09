import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { XunleiEngineDetection } from './XunleiEngineDetection';

it('detects an engine and refreshes independently of the preference', async () => {
  const loadStatus = vi.fn().mockResolvedValueOnce({ detected: true, available: true, version: '9.0.0' })
    .mockResolvedValueOnce({ detected: false, available: false, reason: 'not_installed' });
  render(<XunleiEngineDetection loadStatus={loadStatus} />);
  expect(await screen.findByText('已检测到迅雷引擎 · 9.0.0')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: '重新检测' }));
  expect(await screen.findByText('未检测到迅雷引擎')).toBeVisible();
  expect(loadStatus).toHaveBeenCalledTimes(2);
});

it('reports interface incompatibility without an application version allowlist', async () => {
  render(<XunleiEngineDetection loadStatus={async () => ({ detected: true, available: false, reason: 'unsupported_version', version: '9.1' })} />);
  expect(await screen.findByText('已检测到迅雷，但引擎接口不兼容 · 9.1')).toBeVisible();
  expect(screen.queryByText(/支持的版本/)).not.toBeInTheDocument();
});

it('reports detection errors and permits retry', async () => {
  const loadStatus = vi.fn().mockRejectedValueOnce(new Error('IPC failed')).mockResolvedValueOnce({detected:true, available:true});
  render(<XunleiEngineDetection loadStatus={loadStatus} />);
  expect(await screen.findByText('检测失败，请重新检测')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: '重新检测' }));
  expect(await screen.findByText('已检测到迅雷引擎')).toBeVisible();
});
