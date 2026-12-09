import { fireEvent, render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import { DownloadQueue } from './DownloadQueue';

it('renders the same three columns for plain and directory tasks, with actions inside Size', () => {
  const onAction = vi.fn();
  render(<DownloadQueue tasks={[
    { id: 'a', name: 'archive.zip', kind: 'file', status: 'downloading', progress: 23 },
    { id: 'b', name: 'collection', kind: 'torrent', status: 'paused', progress: 15 },
  ]} privacyEnabled selectedTaskId={null} onSelect={() => {}} onAction={onAction} />);
  expect(screen.getAllByRole('columnheader').map(header => header.textContent)).toEqual(['名称', '大小', '状态']);
  const rows = screen.getAllByRole('row').slice(1);
  for (const row of rows) {
    const cells = within(row).getAllByRole('cell');
    expect(cells).toHaveLength(3);
    expect(cells[1]).toHaveClass('task-size-cell');
    for (const button of within(cells[1]).getAllByRole('button')) {
      expect(button.textContent).toBe('');
      expect(button.querySelector('svg')).not.toBeNull();
    }
  }
  fireEvent.click(within(rows[1]).getByRole('button', { name: 'collection' }));
  expect(onAction).toHaveBeenCalledWith({ command: 'details', targets: [{ kind: 'task', taskId: 'b' }] });
  expect(rows[1]).toHaveAttribute('aria-selected', 'false');
});
