import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueueTask } from '../lib/types';
import { DownloadQueue } from './DownloadQueue';
import { TaskDetails } from './TaskDetails';
import { XunleiTaskInfo } from './XunleiTaskInfo';

const task: QueueTask = {
  id: 'native', name: 'movie.mp4', source: 'cloud://xunlei/file', kind: 'cloud',
  status: 'downloading', progress: 20, completed_length: 200, total_length: 1000, download_speed: 1024,
  aria_gid: 'xunlei-native:4aa8c3e7-f41d-4d2e-bbb0-21a9f87000f1:42', statusMessage: 'download.xunlei.accelerating',
};

it('keeps engine details in the queue status without replacing progress, size, or speed', () => {
  const { container } = render(<DownloadQueue tasks={[task]} privacyEnabled={false} selectedTaskId={null} onSelect={() => {}} onCommand={() => {}} />);
  const state = container.querySelector('.task-status-cell .task-state');
  expect(state).toHaveTextContent('下载中');
  expect(state).toHaveAttribute('title', '已检测到加速通道流量');
  expect(container.querySelector('.task-status-extra')).toHaveTextContent('1 KB/s');
  expect(container.querySelector('.task-size-value')).toHaveTextContent('200 B');
  expect(container.querySelector('.task-size-value')).toHaveTextContent('1000 B');
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '20');
});

it('opens on keyboard focus and closes with Escape or blur', async () => {
  const user = userEvent.setup();
  render(<XunleiTaskInfo task={task} name={task.name} />);
  await user.tab();
  const button = screen.getByRole('button');
  expect(button).toHaveFocus();
  expect(button).toHaveAttribute('aria-describedby', screen.getByRole('tooltip').id);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  fireEvent.focus(button);
  expect(screen.getByRole('tooltip')).toBeInTheDocument();
  await user.tab();
  expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
});

it('does not claim acceleration merely because a native task is downloading', () => {
  render(<XunleiTaskInfo task={{ ...task, statusMessage: 'download.xunlei.native' }} name={task.name} />);
  fireEvent.mouseEnter(screen.getByRole('button'));
  expect(screen.getByRole('tooltip')).toHaveTextContent('迅雷引擎');
  expect(screen.getByRole('tooltip')).toHaveTextContent('尚未确认加速流量');
  expect(screen.getByRole('tooltip')).not.toHaveTextContent('已检测到');
  fireEvent.mouseLeave(screen.getByRole('button'));
  expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
});

it('shows aria2 and the fallback reason even if native acceleration was preferred', () => {
  render(<XunleiTaskInfo task={{ ...task, aria_gid: '0123456789abcdef', statusMessage: 'download.xunlei.incompatibleFallback' }} name={task.name} />);
  fireEvent.mouseEnter(screen.getByRole('button'));
  const tooltip = screen.getByRole('tooltip');
  expect(tooltip).toHaveTextContent('内置 aria2');
  expect(tooltip).toHaveTextContent('aria2 下载通道');
  expect(tooltip).toHaveTextContent('本机迅雷引擎接口不兼容');
});

it('keeps the assigned engine but stops claiming activity when a task pauses', () => {
  const { rerender } = render(<XunleiTaskInfo task={task} name={task.name} />);
  fireEvent.mouseEnter(screen.getByRole('button'));
  rerender(<XunleiTaskInfo task={{ ...task, status: 'paused' }} name={task.name} />);
  const tooltip = screen.getByRole('tooltip');
  expect(tooltip).toHaveTextContent('迅雷引擎');
  expect(tooltip).toHaveTextContent('已暂停');
  expect(tooltip).toHaveTextContent('当前未传输');
  expect(tooltip).not.toHaveTextContent('已检测到');
});

it('does not infer an assigned engine from a status message without a task handle', () => {
  render(<XunleiTaskInfo task={{ ...task, aria_gid: undefined }} name={task.name} />);
  fireEvent.mouseEnter(screen.getByRole('button'));
  expect(within(screen.getByRole('tooltip')).getAllByText('尚未分配')).toHaveLength(2);
  expect(screen.getByRole('tooltip')).not.toHaveTextContent('迅雷引擎');
});

it('shows the engine state on the file in the directory details', () => {
  const folder: QueueTask = {
    id: 'folder', name: 'files', source: 'cloud-directory://xunlei/dir', kind: 'folder',
    status: 'downloading', progress: 20, children: [task],
  };
  const { container } = render(<TaskDetails task={folder} />);
  const file = screen.getByRole('listitem');
  expect(within(file).getByText('movie.mp4')).toBeInTheDocument();
  expect(within(file).getByText('下载中')).toHaveAttribute('title', '已检测到加速通道流量');
  expect(container.querySelector('.task-detail-file .task-state')).not.toHaveAttribute('title');
});

it('does not add a Xunlei info control to other providers', () => {
  render(<XunleiTaskInfo task={{ ...task, source: 'cloud://pikpak/file', aria_gid: '0123456789abcdef' }} name={task.name} />);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
