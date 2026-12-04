import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { CloudNavigation } from './CloudNavigation';
import { cloudCatalog } from '../test/cloudCatalog';

it('keeps account management reachable when its authorized drive branch is collapsed', async () => {
  const onSelect = vi.fn();
  render(<CloudNavigation providers={cloudCatalog.slice(0, 2)} activePage="management" icon={null} onSelect={onSelect} />);
  await userEvent.click(screen.getByRole('button', { name: '收起我的网盘' }));
  expect(screen.queryByRole('button', { name: '夸克网盘' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '我的网盘' }));
  expect(onSelect).toHaveBeenCalledWith('management');
  expect(screen.getByRole('button', { name: '夸克网盘' })).toBeVisible();
});

it('routes an authorized drive to its provider and marks only the active location', async () => {
  const onSelect = vi.fn();
  render(<CloudNavigation providers={cloudCatalog.slice(0, 2)} activePage="pikpak" icon={null} onSelect={onSelect} />);
  expect(screen.getByRole('button', { name: 'PikPak 网盘' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('button', { name: '我的网盘' })).not.toHaveAttribute('aria-current');
  await userEvent.click(screen.getByRole('button', { name: '夸克网盘' }));
  expect(onSelect).toHaveBeenCalledWith('quark');
});

it('shows only management when no accounts are authorized', () => {
  render(<CloudNavigation providers={[]} activePage="management" icon={null} onSelect={vi.fn()} />);
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(screen.queryByRole('group')).not.toBeInTheDocument();
});
