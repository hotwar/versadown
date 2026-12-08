import { describe, expect, it } from 'vitest';
import { refreshActionRequest, resolveRowActions, resolveTreeRowActions, resolveSelectionActions, resolveSelectionToolbarActions } from './taskActions';
import { taskFileTreeRows } from './taskFileTree';
import type { QueueTask } from './types';

const options = { privacyEnabled: true, manualProxyAvailable: true };
const task = (id: string, status: QueueTask['status'], extra: Partial<QueueTask> = {}): QueueTask => ({ id, name: id, kind: 'file', status, progress: 20, source: `https://example.test/${id}`, ...extra });
const commands = (root: QueueTask, rowId?: string) => resolveRowActions(root, rowId, options).menu.map(item => item.command);

describe('shared task capabilities', () => {
  it.each([['downloading', 'pause'], ['queued', 'pause'], ['paused', 'resume'], ['failed', 'retry'], ['cancelled', 'retry']] as const)('chooses %s -> %s consistently', (state, command) => {
    const root = task('file', state);
    expect(resolveRowActions(root, undefined, options).primary?.command).toBe(command);
    expect(resolveSelectionToolbarActions([root], [root.id], options)[0].command).toBe(command);
  });

  it('separates pause, resume and retry counts and filters privacy to actual changes', () => {
    const tasks = [task('run', 'downloading'), task('wait', 'queued'), task('pause', 'paused'), task('fail', 'failed'), task('done', 'completed', { is_private: true })];
    const actions = resolveSelectionActions(tasks, tasks.map(item => item.id), options);
    expect(actions.find(item => item.command === 'pause')).toMatchObject({ eligibleCount: 2, totalCount: 5, label: '暂停 2' });
    expect(actions.find(item => item.command === 'pause')?.tooltip).toContain('2/5 项任务');
    expect(actions.find(item => item.command === 'resume')?.request.targets).toEqual([{ kind: 'task', taskId: 'pause' }]);
    expect(actions.find(item => item.command === 'retry')?.request.targets).toEqual([{ kind: 'task', taskId: 'fail' }]);
    expect(actions.find(item => item.command === 'move_to_private')?.eligibleCount).toBe(4);
    expect(resolveSelectionToolbarActions(tasks, tasks.map(item => item.id), options).map(item => item.command)).toEqual(['pause', 'resume', 'retry', 'delete']);
  });

  it('keeps auth and expired-share recovery out of generic retry', () => {
    expect(commands(task('auth', 'failed', { kind: 'cloud', reauthorization_required: true }))).not.toContain('retry');
    expect(resolveRowActions(task('share', 'failed', { failure_code: 'gofile_link_expired' }), undefined, options).primary?.command).toBe('reopen_share');
    expect(resolveRowActions(task('login', 'paused', { failure_code: 'authorization_recovering' }), undefined, options).primary).toBeUndefined();
  });

  it('preserves supported file-open choices in completed root menus', () => {
    expect(commands(task('report', 'completed', { files: [{ index: 1, path: '/Downloads/report.pdf', length: 10, completed_length: 10, selected: true }] }))).toContain('open_file');
  });

  it('does not enable a deleting target or keep stale actions executable', () => {
    const root = task('one', 'downloading');
    const request = resolveRowActions(root, undefined, options).primary!.request;
    expect(refreshActionRequest([task('one', 'completed')], request, options)).toBeUndefined();
    expect(refreshActionRequest([], request, options)).toBeUndefined();
    expect(refreshActionRequest([root], request, { ...options, disabledTaskIds: new Set(['one']) })).toBeUndefined();
  });
});

describe('BT scoped actions', () => {
  const root: QueueTask = task('bt', 'downloading', { kind: 'torrent', files: [
    { index: 3, path: '/Downloads/dir/running.bin', resource_relative_path: 'dir/running.bin', length: 100, completed_length: 20, selected: true, intent: 'included' },
    { index: 8, path: '/Downloads/dir/paused.bin', resource_relative_path: 'dir/paused.bin', length: 100, completed_length: 20, selected: false, intent: 'paused' },
    { index: 11, path: '/Downloads/dir/excluded.bin', resource_relative_path: 'dir/excluded.bin', length: 100, completed_length: 0, selected: false, intent: 'excluded' },
    { index: 20, path: '/Downloads/dir/done.mp4', resource_relative_path: 'dir/done.mp4', length: 100, completed_length: 100, selected: true, intent: 'included' },
  ] });
  it('aggregates a virtual BT directory into real indices with explicit partial counts', () => {
    const folder = taskFileTreeRows(root)[0];
    const result = resolveRowActions(root, folder.id, options);
    expect(result.primary).toMatchObject({ command: 'pause', eligibleCount: 1, totalCount: 4, label: '暂停 1' });
    expect(result.primary?.request.targets).toEqual([{ kind: 'bt-files', taskId: 'bt', indices: [3] }]);
    expect(result.menu.find(item => item.command === 'resume')?.request.targets).toEqual([{ kind: 'bt-files', taskId: 'bt', indices: [8, 11] }]);
    expect(result.menu.find(item => item.command === 'exclude_files')?.request.targets).toEqual([{ kind: 'bt-files', taskId: 'bt', indices: [3, 8] }]);
    expect(result.menu.map(item => item.command)).not.toContain('delete');
  });
  it('uses an already projected leaf without scanning the parent manifest during rendering', () => {
    const leaf = taskFileTreeRows(root)[0].children![0];
    const parent = { ...root };
    Object.defineProperty(parent, 'files', { get() { throw new Error('Rendering one leaf must not read the full manifest'); } });
    expect(resolveTreeRowActions(parent, leaf, options).primary?.request).toEqual({ command: 'pause', targets: [{ kind: 'bt-files', taskId: 'bt', indices: [3] }] });
  });
  it('opens completed files with parent identity and does not enlarge stale file scopes', () => {
    const result = resolveRowActions(root, 'bt-file-20', options);
    expect(result.primary?.request).toEqual({ command: 'play_videos', targets: [{ kind: 'bt-files', taskId: 'bt', indices: [20] }] });
    const request = { command: 'resume' as const, targets: [{ kind: 'bt-files' as const, taskId: 'bt', indices: [8, 11] }] };
    const updated = { ...root, files: root.files!.map(file => file.index === 8 ? { ...file, intent: 'included' as const } : file) };
    expect(refreshActionRequest([updated], request, options)?.targets).toEqual([{ kind: 'bt-files', taskId: 'bt', indices: [11] }]);
  });
  it('allows root retry after cancellation but never resume on a cancelled parent leaf', () => {
    const cancelled = { ...root, status: 'cancelled' as const, files: root.files!.map(file => ({ ...file, intent: 'excluded' as const })) };
    expect(resolveRowActions(cancelled, undefined, options).primary?.command).toBe('retry');
    expect(commands(cancelled, 'bt-file-11')).not.toContain('resume');
  });
  it('opens a partly completed directory using its whole file scope, including unfinished siblings', () => {
    const folder = taskFileTreeRows(root)[0];
    const request = resolveRowActions(root, folder.id, options).menu.find(item => item.command === 'open_directory')!.request;
    expect(request.targets).toEqual([{ kind: 'bt-files', taskId: 'bt', indices: [3, 8, 11, 20] }]);
    expect(refreshActionRequest([root], request, options)).toEqual(request);
  });
});

describe('cloud directory scope boundaries', () => {
  const root = task('group', 'downloading', { kind: 'folder', source: 'cloud-directory://baidu/group', children: [
    task('virtual-dir', 'downloading', { kind: 'folder', children: [
      task('linked', 'downloading', { kind: 'cloud', source: 'cloud://baidu/file' }),
      task('pending', 'failed', { kind: 'cloud', source: 'cloud-directory-item://baidu/group/pending' }),
    ] }),
  ] });
  it('never exposes group deletion/privacy from a linked leaf or a virtual directory', () => {
    for (const id of ['linked', 'virtual-dir']) {
      expect(commands(root, id)).not.toEqual(expect.arrayContaining(['delete']));
      expect(commands(root, id)).not.toContain('move_to_private');
    }
    expect(commands(root, 'virtual-dir')).not.toContain('open_directory');
    expect(commands(root, 'virtual-dir')).not.toContain('play_videos');
    expect(commands(root, 'pending')).toEqual(['retry']);
    const pause = resolveRowActions(root, 'virtual-dir', options).primary!;
    expect(pause).toMatchObject({ eligibleCount: 1, totalCount: 2 });
    expect(pause.request.targets).toEqual([{ kind: 'task', taskId: 'linked' }]);
  });
  it('blocks pending/linked resume and retry while the durable group is paused', () => {
    const paused = { ...root, status: 'paused' as const, children: [task('linked', 'paused', { kind: 'cloud' }), task('pending', 'failed', { kind: 'cloud', source: 'cloud-directory-item://baidu/group/pending' })] };
    expect(commands(paused, 'linked')).not.toContain('resume');
    expect(commands(paused, 'pending')).not.toContain('retry');
    expect(resolveRowActions(paused, 'pending', options).notice).toBe('请先继续所属目录任务');
    expect(refreshActionRequest([root], { command: 'delete', targets: [{ kind: 'task', taskId: 'linked' }] }, options)).toBeUndefined();
  });
  it('offers account authorization only on the active root when a descendant needs it', () => {
    const mixed = { ...root, children: [task('active', 'downloading', { kind: 'cloud' }), task('auth', 'failed', { kind: 'cloud', reauthorization_required: true })] };
    const actions = resolveRowActions(mixed, undefined, options);
    expect(actions.primary?.command).toBe('pause');
    expect(actions.menu.find(item => item.command === 'reauthorize')).toMatchObject({
      tooltip: '重新授权此服务商账号，并恢复该账号下符合条件的任务',
      request: { command: 'reauthorize', targets: [{ kind: 'task', taskId: 'group' }] },
    });
    expect(commands(mixed, 'auth')).not.toContain('reauthorize');
    expect(commands(mixed, 'auth')).not.toContain('retry');
  });
  it('does not promise retry on a cancelled durable cloud directory', () => {
    const cancelled = { ...root, status: 'cancelled' as const };
    expect(commands(cancelled)).not.toContain('retry');
    expect(commands(cancelled)).toContain('delete');
    expect(refreshActionRequest([cancelled], { command: 'retry', targets: [{ kind: 'task', taskId: 'group' }] }, options)).toBeUndefined();
  });
});
