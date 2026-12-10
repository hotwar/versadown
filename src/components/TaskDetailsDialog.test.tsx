import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { TaskDetailsDialog } from './TaskDetailsDialog';
import type { QueueTask } from '../lib/types';
import { TooltipProvider } from '../ui';

const task: QueueTask = { id: 'bt', name: 'collection', kind: 'torrent', status: 'downloading', progress: 30,
  files: [
    { index: 3, path: '/Downloads/a.bin', resource_relative_path: 'a.bin', length: 100, completed_length: 25, selected: true, intent: 'included' },
    { index: 7, path: '/Downloads/b.bin', resource_relative_path: 'b.bin', length: 100, completed_length: 0, selected: false, intent: 'excluded' },
    { index: 9, path: '/Downloads/done.bin', resource_relative_path: 'done.bin', length: 100, completed_length: 100, selected: true, intent: 'included' },
  ],
};

it('opens the drawer without activating the close tooltip and keeps it available from the keyboard', async () => {
  const user = userEvent.setup();
  const { rerender } = render(<TooltipProvider><button>打开详情</button></TooltipProvider>);
  await user.click(screen.getByRole('button', { name: '打开详情' }));
  rerender(<TooltipProvider><TaskDetailsDialog task={task} onClose={vi.fn()} /></TooltipProvider>);

  expect(screen.getByRole('dialog', { name: '任务详情' })).toHaveFocus();
  expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  await user.tab();
  expect(screen.getByRole('button', { name: '关闭任务详情' })).toHaveFocus();
  expect(screen.getByRole('tooltip')).toHaveTextContent('关闭任务详情');
});

it('stages file selection locally and applies only the changed real indices', async () => {
  const onClose = vi.fn();
  const onApplyFileSelection = vi.fn().mockResolvedValue(undefined);
  render(<TaskDetailsDialog task={task} onClose={onClose} onApplyFileSelection={onApplyFileSelection} />);
  expect(screen.getByRole('dialog', { name: '任务详情' })).toBeVisible();
  const apply = screen.getByRole('button', { name: '应用' });
  expect(apply).toBeDisabled();
  expect(screen.getByRole('checkbox', { name: 'done.bin' })).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: 'a.bin' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'b.bin' }));
  expect(onApplyFileSelection).not.toHaveBeenCalled();
  fireEvent.click(apply);
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(onApplyFileSelection).toHaveBeenCalledWith('bt', [7], [3]);
});

it('retains the drawer after an engine rejection and allows retry of unconfirmed changes', async () => {
  const onClose = vi.fn();
  const onApplyFileSelection = vi.fn().mockRejectedValue(new Error('引擎拒绝变更'));
  render(<TaskDetailsDialog task={task} onClose={onClose} onApplyFileSelection={onApplyFileSelection} />);
  fireEvent.click(screen.getByRole('checkbox', { name: 'b.bin' }));
  const apply = screen.getByRole('button', { name: '应用' });
  fireEvent.click(apply);
  expect(await screen.findByRole('alert')).toHaveTextContent('引擎拒绝变更');
  expect(onClose).not.toHaveBeenCalled();
  expect(apply).toBeEnabled();
});

it('does not offer file editing while the parent waits for initial confirmation', () => {
  render(<TaskDetailsDialog task={{ ...task, status: 'awaiting_user' }} onClose={vi.fn()} onApplyFileSelection={vi.fn()} />);
  expect(screen.getByText('a.bin')).toBeVisible();
  expect(screen.queryByRole('button', { name: '应用' })).not.toBeInTheDocument();
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
});
