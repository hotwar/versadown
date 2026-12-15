import { fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, vi } from 'vitest';
import { DuplicateDownloadDialog } from './DuplicateDownloadDialog';
import { useState } from 'react';
import { Dialog } from '../ui';

let stylesheet: HTMLStyleElement;

beforeEach(() => {
  stylesheet = document.createElement('style');
  // jsdom does not apply the browser's :hover pseudo-state.  Use an
  // equivalent attribute only inside this integration-style CSS test so the
  // real cascade, including selector specificity, is still exercised.
  stylesheet.textContent = readFileSync('src/styles/shared-controls.css', 'utf8').replaceAll(':hover', '[data-ui-hover]');
  document.head.appendChild(stylesheet);
});

afterEach(() => stylesheet.remove());

it('clearly explains that a completed record has no files and requires a new download', async () => {
  const user = userEvent.setup();
  const onRestartMissing = vi.fn();
  render(
    <DuplicateDownloadDialog
      task={{ id: 'task-1', name: 'fixture.mkv', kind: 'file', status: 'completed', progress: 100 }}
      state="completed_files_missing"
      onShowExisting={() => {}}
      onOpenDirectory={() => {}}
      onResolve={() => {}}
      onRestartMissing={onRestartMissing}
      onClose={() => {}}
    />,
  );

  expect(screen.getByRole('dialog', { name: '检测到重复下载' })).toHaveTextContent(
    '已经下载过，但下载文件不存在，将重新进行下载',
  );
  await user.click(screen.getByRole('button', { name: '重新下载' }));
  expect(onRestartMissing).toHaveBeenCalledOnce();
});

it('only exposes overwrite after explaining that a safe resume is unavailable', () => {
  render(
    <DuplicateDownloadDialog
      task={{ id: 'task-1', name: 'fixture.mkv', kind: 'file', status: 'failed', progress: 28 }}
      state="overwrite_required"
      onShowExisting={() => {}}
      onOpenDirectory={() => {}}
      onResolve={() => {}}
      onRestartMissing={() => {}}
      onClose={() => {}}
    />,
  );

  expect(screen.getByText(/无法安全续传/)).toBeVisible();
  expect(screen.getByRole('button', { name: '覆盖并重新下载' })).toBeVisible();
});

it('keeps duplicate-download resolution open when its backdrop is clicked', () => {
  const onClose = vi.fn();
  render(
    <DuplicateDownloadDialog
      task={{ id: 'task-1', name: 'fixture.mkv', kind: 'file', status: 'failed', progress: 28 }}
      state="overwrite_required"
      onShowExisting={() => {}}
      onOpenDirectory={() => {}}
      onResolve={() => {}}
      onRestartMissing={() => {}}
      onClose={onClose}
    />,
  );

  fireEvent.mouseDown(screen.getByRole('presentation'));
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog', { name: '检测到重复下载' })).toBeVisible();
});

it('keeps the existing-task primary action colored while hovered', () => {
  render(
    <DuplicateDownloadDialog
      task={{ id: 'task-1', name: 'fixture.mkv', kind: 'file', status: 'downloading', progress: 28 }}
      state="existing_active"
      onShowExisting={() => {}}
      onOpenDirectory={() => {}}
      onResolve={() => {}}
      onRestartMissing={() => {}}
      onClose={() => {}}
    />,
  );

  const action = screen.getByRole('button', { name: '查看现有任务' });
  action.setAttribute('data-ui-hover', '');
  expect(action).toHaveClass('vd-primary');
  expect(stylesheet.textContent).toContain('.vd-task-confirm-dialog .vd-dialog-footer > .vd-primary[data-ui-hover] { background: var(--vd-primary-hover); }');
});

it('keeps the overwrite action colored while hovered', () => {
  render(
    <DuplicateDownloadDialog
      task={{ id: 'task-1', name: 'fixture.mkv', kind: 'file', status: 'failed', progress: 28 }}
      state="overwrite_required"
      onShowExisting={() => {}}
      onOpenDirectory={() => {}}
      onResolve={() => {}}
      onRestartMissing={() => {}}
      onClose={() => {}}
    />,
  );

  const action = screen.getByRole('button', { name: '覆盖并重新下载' });
  action.setAttribute('data-ui-hover', '');
  expect(getComputedStyle(action).filter).toBe('brightness(.94)');
});

it('closes only the upper duplicate dialog on Escape and restores the composer focus', async () => {
  const user = userEvent.setup(), closeComposer = vi.fn();
  function Composer() {
    const [duplicate, setDuplicate] = useState(false);
    return <Dialog open title="新建下载" onClose={closeComposer}>
      <button onClick={() => setDuplicate(true)}>创建下载</button>
      {duplicate && <DuplicateDownloadDialog task={{ id: 'task', name: 'fixture.mkv', kind: 'file', status: 'paused', progress: 28 }} state="resume_available" onShowExisting={() => {}} onOpenDirectory={() => {}} onResolve={() => {}} onRestartMissing={() => {}} onClose={() => setDuplicate(false)}/>}
    </Dialog>;
  }
  render(<Composer/>);
  const create = screen.getByRole('button', { name: '创建下载' });
  await user.click(create);
  expect(screen.getAllByRole('dialog')).toHaveLength(2);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog', { name: '检测到重复下载' })).not.toBeInTheDocument();
  expect(screen.getByRole('dialog', { name: '新建下载' })).toBeVisible();
  expect(closeComposer).not.toHaveBeenCalled();
  expect(create).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(closeComposer).toHaveBeenCalledOnce();
});

it('keeps a pending resolution open and displays its error inside the duplicate dialog', async () => {
  const user = userEvent.setup(), onClose = vi.fn(), onResolve = vi.fn();
  const props = { task: { id: 'task', name: 'fixture.mkv', kind: 'file', status: 'paused', progress: 28 } as const, state: 'resume_available' as const, onShowExisting: vi.fn(), onOpenDirectory: vi.fn(), onResolve, onRestartMissing: vi.fn(), onClose };
  const { rerender } = render(<DuplicateDownloadDialog {...props} busy/>);
  expect(screen.getByRole('button', { name: '继续下载' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '取消' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '关闭' })).toBeDisabled();
  await user.keyboard('{Escape}');
  expect(onClose).not.toHaveBeenCalled();
  expect(onResolve).not.toHaveBeenCalled();
  rerender(<DuplicateDownloadDialog {...props} error="续传连接失败"/>);
  expect(screen.getByRole('alert')).toHaveTextContent('续传连接失败');
  expect(screen.getByRole('dialog', { name: '检测到重复下载' })).toContainElement(screen.getByRole('alert'));
  expect(screen.getByRole('button', { name: '继续下载' })).toBeEnabled();
});
