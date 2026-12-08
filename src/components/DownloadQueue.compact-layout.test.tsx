import { readFileSync } from 'node:fs';
import { fireEvent, render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { DownloadQueue } from './DownloadQueue';

function withQueueStyles(assertions: () => void) {
  const stylesheet = document.createElement('style');
  // jsdom does not implement CSS layers. Apply the queue layer directly;
  // full legacy/layer precedence and horizontal scrolling are checked in Chrome.
  stylesheet.textContent = readFileSync('src/styles/queue-workspace.css', 'utf8');
  document.head.appendChild(stylesheet);
  try { assertions(); } finally { stylesheet.remove(); }
}

it('keeps the ten-column queue compact with separate name and action targets', () => {
  withQueueStyles(() => {
    const { container, getByRole } = render(<DownloadQueue privacyEnabled={false}
      tasks={[{ id: 'compact-task', name: 'compact-task', kind: 'file', status: 'queued', progress: 0 }]}
      selectedTaskId={null} onSelect={() => {}} onAction={() => {}} />);
    const row = container.querySelector('.task-row')!;
    expect(row.querySelectorAll('[role="cell"]')).toHaveLength(10);
    expect(getComputedStyle(row).minHeight).toBe('48px');
    expect(getComputedStyle(getByRole('button', { name: 'compact-task' })).fontSize).toBe('11px');
    expect(getComputedStyle(getByRole('button', { name: '暂停 compact-task' })).height).toBe('28px');
    expect(getComputedStyle(container.querySelector('.task-actions')!).position).toBe('sticky');
    const actions = row.querySelectorAll('.task-actions button');
    expect(actions).toHaveLength(2);
    for (const button of actions) {
      expect(button.textContent?.trim()).toBe('');
      expect(button.querySelector('svg')).not.toBeNull();
    }
  });
});

it('keeps expanded files aligned without clipping sticky actions', () => {
  withQueueStyles(() => {
    const { container, getByRole } = render(<DownloadQueue privacyEnabled={false} tasks={[{
      id: 'directory', name: '目录任务', kind: 'folder', status: 'downloading', progress: 25,
      children: [{ id: 'child', name: 'file.zip', kind: 'file', status: 'downloading', progress: 25 }],
    }]} selectedTaskId={null} onSelect={() => {}} onAction={() => {}} />);
    fireEvent.click(getByRole('button', { name: '展开 目录任务' }));
    const group = container.querySelector('.task-group.is-expanded')!;
    const child = group.querySelector('.queue-tree-row')!;
    expect(child.querySelectorAll('[role="cell"]')).toHaveLength(10);
    expect(getComputedStyle(group).overflow).toBe('visible');
    expect(getComputedStyle(child).minHeight).toBe('42px');
    expect(getComputedStyle(group.querySelector('.child-actions')!).position).toBe('sticky');
  });
});
