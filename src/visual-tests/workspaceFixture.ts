/** Native-shaped in-memory data for the real App visual entrypoint. No user IO. */
import { defaultSettings } from '../lib/api';
import type { BtFileAction, QueueTask } from '../lib/types';
import { BaseDirectory } from '@tauri-apps/api/path';
import { cloudCatalog } from '../test/cloudCatalog';

export const workspaceVisualTasks: readonly QueueTask[] = [
  { id: 'visual-http', name: 'coastal-reference.zip', kind: 'file', source: 'https://example.test/coastal-reference.zip', status: 'downloading', progress: 68, total_length: 1288490188, completed_length: 876173327, download_speed: 6396313, created_at: 1 },
  { id: 'visual-bt', name: 'studio-deliverables', kind: 'torrent', source: '/fixture/studio.torrent', output_directory: '/fixture/downloads', status: 'downloading', progress: 34, total_length: 300, completed_length: 120, download_speed: 2097152, created_at: 2, files: [
    { index: 1, path: '/fixture/downloads/studio-deliverables/影片/studio-cut.mp4', resource_relative_path: '影片/studio-cut.mp4', length: 100, completed_length: 20, selected: true, intent: 'included' },
    { index: 2, path: '/fixture/downloads/studio-deliverables/影片/alternate-cut.mp4', resource_relative_path: '影片/alternate-cut.mp4', length: 100, completed_length: 0, selected: false, intent: 'paused' },
    { index: 3, path: '/fixture/downloads/studio-deliverables/封面/cover.png', resource_relative_path: '封面/cover.png', length: 100, completed_length: 100, selected: true, intent: 'included' },
    { index: 4, path: '/fixture/downloads/studio-deliverables/备选/notes.txt', resource_relative_path: '备选/notes.txt', length: 100, completed_length: 0, selected: false, intent: 'excluded' },
  ] },
  { id: 'visual-paused', name: 'asset-library', kind: 'magnet', status: 'paused', progress: 42, total_length: 2469396480, completed_length: 1037146521, created_at: 3, files: [{ index: 1, path: '/fixture/downloads/asset-library/素材/sample.bin', resource_relative_path: '素材/sample.bin', length: 100, completed_length: 42, selected: false, intent: 'paused' }] },
  { id: 'visual-cloud', name: '设计调研资料', kind: 'folder', source: 'cloud-directory://quark/visual-cloud', status: 'downloading', progress: 15, total_length: 200, completed_length: 30, created_at: 4, children: [
    { id: 'visual-cloud-subfolder', name: '文档', kind: 'folder', status: 'downloading', progress: 15, children: [
      { id: 'visual-cloud-file', name: '产品说明.pdf', kind: 'cloud', source: 'cloud://quark/visual-file', status: 'downloading', progress: 30, total_length: 100, completed_length: 30 },
      { id: 'visual-cloud-paused', name: '调研记录.txt', kind: 'cloud', source: 'cloud://quark/visual-paused', status: 'paused', progress: 0, total_length: 100, completed_length: 0 },
    ] },
  ] },
  { id: 'visual-completed', name: 'guide.pdf', kind: 'file', source: 'https://example.test/guide.pdf', status: 'completed', progress: 100, total_length: 1761607, completed_length: 1761607, created_at: 5 },
  { id: 'visual-failed', name: 'archive-backup.zip', kind: 'file', source: 'https://example.test/archive-backup.zip', status: 'failed', progress: 18, total_length: 325058560, completed_length: 58510540, error: '连接超时，请检查网络后重试。', created_at: 6 },
  { id: 'visual-ftp', name: 'ftp-package.tar', kind: 'ftp', source: 'ftp://example.test/package.tar', status: 'paused', progress: 20, total_length: 100, completed_length: 20, created_at: 7 },
  { id: 'visual-ed2k', name: 'ed2k-package.iso', kind: 'ed2k', source: 'ed2k://|file|fixture.iso|100|0123456789ABCDEF0123456789ABCDEF|/', status: 'queued', progress: 0, total_length: 100, completed_length: 0, created_at: 8 },
  { id: 'visual-video', name: '课程视频合集', kind: 'folder', source: 'video-page:fixture', status: 'completed', progress: 100, total_length: 200, completed_length: 200, created_at: 9, children: [
    { id: 'visual-video-hls', name: 'lesson-one.mp4', kind: 'hls', source: 'https://example.test/one.m3u8', status: 'completed', progress: 100, total_length: 100, completed_length: 100 },
    { id: 'visual-video-dash', name: 'lesson-two.mp4', kind: 'dash', source: 'https://example.test/two.mpd', status: 'completed', progress: 100, total_length: 100, completed_length: 100 },
  ] },
  { id: 'visual-private', name: '个人归档.zip', kind: 'file', is_private: true, status: 'paused', progress: 20, total_length: 192937984, completed_length: 38587596, created_at: 7 },
];

type Args = Record<string, any>;
const terminal = new Set(['completed', 'failed', 'cancelled', 'recycled']);
const copy = <T,>(value: T): T => structuredClone(value);

export function createWorkspaceFixture() {
  const tasks = copy(workspaceVisualTasks) as QueueTask[];
  let settings = { ...copy(defaultSettings), downloadDirectory: '/fixture/downloads', privacyDownloadEnabled: true, privacyPasswordConfigured: true };
  let privateVisible = false;
  const prepared = new Map<string, QueueTask>();
  let sequence = 1;
  const callbacks = new Map<number, (...args: any[]) => unknown>();
  const listeners = new Map<number, { event: string; handler: number }>();
  const calls: Array<{ command: string; args: Args }> = [];

  function find(id: string): { task: QueueTask; root: QueueTask } {
    for (const root of tasks) {
      const walk = (task: QueueTask): QueueTask | undefined => task.id === id ? task : task.children?.map(walk).find(Boolean);
      const task = walk(root);
      if (task) return { task, root };
    }
    throw new Error(`Visual fixture task not found: ${id}`);
  }

  function emit(event: string, payload: unknown) {
    for (const [id, listener] of listeners) {
      if (listener.event === event) callbacks.get(listener.handler)?.({ event, id, payload: copy(payload) });
    }
  }

  function publish(task: QueueTask, root: QueueTask) {
    emit('download-task-updated', root);
    // Rust TaskActionOutcome flattens the task, with a separate directory root.
    return { ...copy(task), ...(root !== task ? { queueTask: copy(root) } : {}) };
  }

  function btAction(task: QueueTask, indices: readonly number[], action: BtFileAction) {
    const selected = new Set(indices);
    task.files = task.files?.map(file => selected.has(file.index) ? {
      ...file, intent: action === 'pause' ? 'paused' : action === 'exclude' ? 'excluded' : 'included', selected: action === 'resume',
    } : file);
    const wanted = (task.files ?? []).filter(file => file.intent !== 'excluded');
    task.total_length = wanted.reduce((total, file) => total + file.length, 0);
    task.completed_length = wanted.reduce((total, file) => total + file.completed_length, 0);
    task.progress = task.total_length ? Math.floor(task.completed_length * 100 / task.total_length) : 0;
    task.status = wanted.length && wanted.every(file => file.completed_length >= file.length) ? 'completed'
      : wanted.some(file => file.intent === 'included' && file.completed_length < file.length) ? 'downloading' : 'paused';
    if (task.status !== 'completed') task.completed_at = undefined;
  }

  function taskAction(task: QueueTask, action: string) {
    if (task.files?.length && ['magnet', 'torrent'].includes(task.kind) && ['pause', 'resume', 'retry'].includes(action)) {
      btAction(task, task.files.filter(file => file.intent !== 'excluded').map(file => file.index), action === 'pause' ? 'pause' : 'resume');
    } else {
      task.status = action === 'pause' ? 'paused' : action === 'cancel' ? 'cancelled' : 'downloading';
      task.error = undefined;
      task.children?.forEach(child => taskAction(child, action));
    }
  }

  async function dispatch(command: string, args: Args = {}): Promise<unknown> {
    if (command === 'plugin:event|listen') { const id = sequence++; listeners.set(id, { event: args.event, handler: args.handler }); return id; }
    if (command === 'plugin:event|unlisten') { listeners.delete(args.eventId); return; }
    if (command.startsWith('plugin:window|')) return command.endsWith('scale_factor') ? 1 : command.endsWith('is_maximized') ? false : null;
    if (command === 'main_window_interaction_state') return { nativeDrag: false, active: false, frameOutline: false };
    if (command === 'startup_health') return { credentialsUnavailable: false };
    if (command === 'plugin:path|resolve_directory') {
      const paths: Partial<Record<BaseDirectory, string>> = {
        [BaseDirectory.Download]: '/fixture/downloads',
        [BaseDirectory.Document]: '/fixture/documents',
        [BaseDirectory.Desktop]: '/fixture/desktop',
      };
      return paths[args.directory as BaseDirectory];
    }
    if (command === 'get_settings') return settings;
    if (command === 'update_settings') return settings = args.settings;
    if (command === 'get_xunlei_engine_status') return { detected: false, available: false, reason: 'unsupported_platform' };
    if (command === 'list_ai_models') return ['model-standard', 'model-reasoning', 'model-long-context'];
    if (command === 'get_agent_connection_info') return { executablePath: '/fixture/versadown-mcp', executableExists: true, configJson: '{"mcpServers":{}}', installationPrompt: 'UI verification fixture' };
    if (command === 'get_privacy_task_visibility') return { enabled: true, unlocked: privateVisible };
    if (command === 'unlock_privacy_tasks' || command === 'lock_privacy_tasks') { privateVisible = command === 'unlock_privacy_tasks'; return { enabled: true, unlocked: privateVisible }; }
    if (command === 'get_download_engine_state' || command === 'retry_download_engine') return { available: true, retrying: false };
    if (command === 'download_global_stat') return { download_speed: 8493465, upload_speed: 0, num_active: 2 };
    if (command === 'list_tasks') return tasks.filter(task => (privateVisible || !task.is_private)
      && (args.scope === 'active' ? !terminal.has(task.status) : args.scope === 'terminal' ? terminal.has(task.status) : true));
    if (command === 'take_external_links') return [];
    if (command === 'cloud_provider_catalog') return cloudCatalog;
    if (command === 'cloud_provider_capabilities') return cloudCatalog.find(item => item.provider === args.provider)?.authorization;
    if (command === 'cloud_account') { if (args.provider !== 'quark') throw { code: 'not_authorized', message: '尚未授权' }; return { provider: 'quark', id: 'visual-account', displayName: '原型验收账号', authMethod: 'web' }; }
    if (command === 'cloud_account_capacity') return { provider: args.provider, accountId: 'visual-account', capacity: { kind: 'limited', totalBytes: 1099511627776, usedBytes: 219902325555 }, updatedAt: 1 };
    if (command === 'cloud_list_directory' && args.parentId === 'visual-folder') return { id: args.parentId, items: [{ id: 'visual-child', parentId: args.parentId, name: '索引.txt', kind: 'file', size: 32 }] };
    if (command === 'cloud_list_directory') return { id: args.parentId, items: [
      { id: 'visual-folder', parentId: args.parentId, name: '设计资料', kind: 'folder' },
      { id: 'visual-file', parentId: args.parentId, name: '产品说明.pdf', kind: 'file', size: 1298432, modifiedAt: '2026-12-04T08:00:00Z' },
    ] };
    if (command === 'cloud_list_shares') return [];
    if (command === 'scan_download_inputs') return args.input.split(/\s+/).filter(Boolean).map((input: string) => ({ input, valid: true, kind: 'file' }));
    if (command === 'plugin:dialog|open') return '/fixture/chosen';
    if (command === 'parse_download') {
      if (args.input.includes('/protected/') && args.accessCode !== 'test') {
        return { kind: 'access_code_required', provider: 'baidu', message: '分享需要提取码' };
      }
      const task: QueueTask = { id: args.input, name: args.input.split('/').at(-1), kind: 'file', source: args.input, status: 'draft', progress: 0 };
      prepared.set(task.id, task);
      return { kind: 'task', task, requires_confirmation: true, resources: [{ id: 'visual-resource', name: task.name, size: '12 MB', selected: true }] };
    }
    if (command === 'confirm_download_command') {
      const draft = prepared.get(args.taskId);
      if (!draft) throw new Error('Unknown prepared task');
      const task: QueueTask = { ...draft, status: 'queued', output_directory: args.destinationDirectory, is_private: args.privateDownload === true };
      prepared.delete(task.id);
      tasks.push(task);
      return task;
    }

    if (command === 'task_action') {
      const { task, root } = find(args.taskId); taskAction(task, args.action); return publish(task, root);
    }
    if (command === 'control_download_files') {
      const { task, root } = find(args.taskId); btAction(task, args.indices, args.action); return publish(task, root);
    }
    if (command === 'set_task_private') {
      const { task, root } = find(args.taskId); task.is_private = args.isPrivate; publish(task, root); return task;
    }
    if (command === 'delete_tasks') return { outcomes: args.taskIds.map((taskId: string) => {
      const index = tasks.findIndex(task => task.id === taskId);
      if (index >= 0) tasks.splice(index, 1);
      return { taskId, deleted: index >= 0 };
    }) };
    if (command === 'plugin:clipboard-manager|read_text') return '';
    return null;
  }

  const internals = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback(callback: (...args: any[]) => unknown) { const id = sequence++; callbacks.set(id, callback); return id; },
    unregisterCallback(id: number) { callbacks.delete(id); },
    convertFileSrc(value: string) { return value; },
    async invoke(command: string, args: Args = {}) {
      calls.push({ command, args: copy(args) });
      return copy(await dispatch(command, args));
    },
  };
  return {
    internals,
    setManagerVisible: (shown: boolean) => emit('main-window-visibility', shown),
    snapshot: () => copy(tasks),
    calls: () => copy(calls),
    clearCalls: () => { calls.length = 0; },
    patchTask(id: string, patch: Partial<QueueTask>) { const { task, root } = find(id); Object.assign(task, copy(patch)); publish(task, root); },
  };
}
