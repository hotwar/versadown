import { render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import { CloudWorkspace } from './CloudWorkspace';
import { cloudCatalog } from '../test/cloudCatalog';

it('shows cloud management without the former content tab bar', async () => {
  const client = {
    getCloudProviderCatalog: vi.fn().mockResolvedValue(cloudCatalog),
    getCloudAccount: vi.fn().mockRejectedValue({ code: 'unauthorized' }),
    getCloudAuthorizationCapabilities: vi.fn().mockImplementation((provider: string) => Promise.resolve({ provider, web: true, password: false, passwordLoginMode: 'none' }))
  };

  render(<CloudWorkspace client={client as never} activePage="management" onPageChange={vi.fn()} onProvidersChange={vi.fn()} />);

  const table = await screen.findByRole('table', { name: '网盘账号和授权状态' });
  const provider = await within(table).findByRole('cell', { name: '夸克网盘' });
  const row = provider.closest<HTMLElement>('[role="row"]')!;
  expect(table).toBeVisible();
  expect(await within(row).findByRole('cell', { name: '未授权' })).toBeVisible();
  expect(within(row).getByRole('button', { name: '授权' })).toBeEnabled();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.queryByRole('tablist', { name: '我的网盘标签' })).not.toBeInTheDocument();
});
