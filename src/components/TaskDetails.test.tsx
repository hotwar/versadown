import { render, screen } from '@testing-library/react';
import { TaskDetails } from './TaskDetails';
import type { QueueTask } from '../lib/types';

it.each([
  '/example/download/root/sub1/sub2.bin',
  'C:\\Users\\example\\Downloads\\root\\sub1\\sub2.bin',
  '\\\\server\\share\\Downloads\\root\\sub1\\sub2.bin',
])('shows persisted resource names separately from the save location (%s)', path => {
  const task: QueueTask = {
    id: 'bt', name: 'root', kind: 'torrent', status: 'downloading', progress: 20,
    source: '/tmp/root.torrent', output_directory: '/example/download',
    files: [
      { index: 1, path, resource_relative_path: 'sub1/sub2.bin', length: 100, completed_length: 20, selected: true },
      { index: 2, path: '/example/download/root/excluded.bin', resource_relative_path: 'excluded.bin', length: 100, completed_length: 0, selected: false, intent: 'excluded' },
    ],
  };
  render(<TaskDetails task={task} />);
  expect(screen.getByText('sub1/sub2.bin')).toBeVisible();
  expect(screen.queryByText(path)).not.toBeInTheDocument();
  expect(screen.getByText('/example/download')).toBeVisible();
  expect(screen.getByText('不下载')).toBeVisible();
  expect(screen.getByRole('progressbar', { name: 'sub1/sub2.bin 下载进度' })).toHaveAttribute('aria-valuenow', '20');
});

it('lists real cloud directory children read-only and keeps their own error context', () => {
  const task: QueueTask = { id: 'root', name: 'cloud', kind: 'folder', status: 'failed', progress: 25,
    children: [{ id: 'nested', name: 'sub', kind: 'folder', status: 'failed', progress: 25, children: [
      { id: 'file', name: 'report.pdf', kind: 'cloud', status: 'failed', progress: 25, total_length: 100, error: '连接超时' },
    ] }],
  };
  render(<TaskDetails task={task} />);
  expect(screen.getByText('sub/report.pdf')).toBeVisible();
  expect(screen.getByTitle('连接超时')).toBeVisible();
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
});
