/** Isolated UI verification fixture. Never imported by the production entrypoint. */
import ReactDOM from 'react-dom/client';
import { defaultSettings } from '../lib/api';
import type { QueueTask } from '../lib/types';
import { cloudCatalog } from '../test/cloudCatalog';
import { loadActiveLocale } from '../i18n';
import '../styles/index.css';

const tasks: QueueTask[] = [
  { id: 'visual-http', name: 'coastal-reference.zip', kind: 'file', source: 'https://example.test/coastal-reference.zip', status: 'downloading', progress: 68, total_length: 1288490188, completed_length: 876173327, download_speed: 6396313, created_at: 1 },
  { id: 'visual-bt', name: 'studio-deliverables', kind: 'torrent', source: 'magnet:?xt=urn:btih:visual-fixture', status: 'downloading', progress: 34, total_length: 896532480, completed_length: 304821043, download_speed: 2097152, created_at: 2, files: [
    { index: 1, path: 'studio-deliverables/studio-cut-1080p.mp4', length: 882900992, completed_length: 299892736, selected: true },
    { index: 2, path: 'studio-deliverables/cover-frame.png', length: 13421772, completed_length: 6710886, selected: true },
  ] },
  { id: 'visual-paused', name: 'asset-library', kind: 'magnet', status: 'paused', progress: 42, total_length: 2469396480, completed_length: 1037146521, created_at: 3 },
  { id: 'visual-cloud', name: '设计调研资料', kind: 'cloud', source: 'cloud://quark/file', status: 'queued', progress: 0, total_length: 164626432, completed_length: 0, created_at: 4 },
  { id: 'visual-completed', name: 'guide.pdf', kind: 'file', source: 'https://example.test/guide.pdf', status: 'completed', progress: 100, total_length: 1761607, completed_length: 1761607, created_at: 5 },
  { id: 'visual-failed', name: 'archive-backup.zip', kind: 'file', source: 'https://example.test/archive-backup.zip', status: 'failed', progress: 18, total_length: 325058560, completed_length: 58510540, error: '连接超时，请检查网络后重试。', created_at: 6 },
  { id: 'visual-private', name: '个人归档.zip', kind: 'file', is_private: true, status: 'paused', progress: 20, total_length: 192937984, completed_length: 38587596, created_at: 7 },
];
let settings = { ...defaultSettings, downloadDirectory: '/Users/preview/Downloads', privacyDownloadEnabled: true, privacyPasswordConfigured: true };
let privateVisible = false;
const callbacks = new Map<number, (...args: unknown[]) => unknown>();
let sequence = 1;
const internals = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
  transformCallback(callback: (...args: unknown[]) => unknown) { const id = sequence++; callbacks.set(id, callback); return id; },
  unregisterCallback(id: number) { callbacks.delete(id); },
  convertFileSrc(value: string) { return value; },
  async invoke(command: string, args: Record<string, any> = {}) {
    if (command === 'plugin:event|listen') return sequence++;
    if (command.startsWith('plugin:window|')) return command.endsWith('scale_factor') ? 1 : command.endsWith('is_maximized') ? false : null;
    if (command === 'main_window_interaction_state') return { nativeWindowDrag: false, resizing: false };
    if (command === 'startup_health') return { credentialsUnavailable: false };
    if (command === 'get_settings') return settings;
    if (command === 'list_ai_models') return ['model-standard', 'model-reasoning', 'model-long-context'];
    if (command === 'get_agent_connection_info') return { executablePath: '/Applications/VersaDown.app/Contents/MacOS/versadown-mcp', executableExists: true, configJson: '{"mcpServers":{}}', installationPrompt: 'UI verification fixture' };
    if (command === 'update_settings') return settings = args.settings;
    if (command === 'get_privacy_task_visibility') return { enabled: true, unlocked: privateVisible };
    if (command === 'unlock_privacy_tasks' || command === 'lock_privacy_tasks') { privateVisible = command === 'unlock_privacy_tasks'; return { enabled: true, unlocked: privateVisible }; }
    if (command === 'get_download_engine_state' || command === 'retry_download_engine') return { available: true, retrying: false };
    if (command === 'download_global_stat') return { download_speed: 8493465, upload_speed: 0, num_active: 2 };
    if (command === 'list_tasks') return tasks.filter(task => (privateVisible || !task.is_private) && (args.scope === 'active' ? !['completed', 'failed'].includes(task.status) : args.scope === 'terminal' ? ['completed', 'failed'].includes(task.status) : true));
    if (command === 'take_external_links') return [];
    if (command === 'cloud_provider_catalog') return cloudCatalog;
    if (command === 'cloud_provider_capabilities') return cloudCatalog.find(item => item.provider === args.provider)?.authorization;
    if (command === 'cloud_account') { if (args.provider !== 'quark') throw { code: 'not_authorized', message: '尚未授权' }; return { provider: 'quark', id: 'visual-account', displayName: '原型验收账号', authMethod: 'web' }; }
    if (command === 'cloud_account_capacity') return { provider: args.provider, accountId: 'visual-account', capacity: { kind: 'limited', totalBytes: 1099511627776, usedBytes: 219902325555 }, updatedAt: 1 };
    if (command === 'cloud_list_directory') return { id: args.parentId, items: [
      { id: 'visual-folder', parentId: args.parentId, name: '设计资料', kind: 'folder' },
      { id: 'visual-file', parentId: args.parentId, name: '产品说明.pdf', kind: 'file', size: 1298432, modifiedAt: '2026-12-04T08:00:00Z' },
    ] };
    if (command === 'cloud_list_shares') return [];
    if (command === 'scan_download_inputs') return args.input.split(/\s+/).filter(Boolean).map((input: string) => ({ input, valid: true, kind: 'file' }));
    if (command === 'parse_download') return { kind: 'task', task: { id: args.input, name: args.input.split('/').at(-1), kind: 'file', status: 'draft', progress: 0 }, requires_confirmation: true, resources: [{ id: 'visual-resource', name: args.input.split('/').at(-1), size: '12 MB', selected: true }] };
    if (command === 'task_action') { const task = tasks.find(task => task.id === args.taskId)!; task.status = args.action === 'pause' ? 'paused' : 'queued'; return { task }; }
    if (command === 'plugin:clipboard-manager|read_text') return '';
    return null;
  },
};
Object.assign(window, { __TAURI_INTERNALS__: internals, __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} } });
void Promise.all([import('../App'), loadActiveLocale()]).then(([{ App }]) => ReactDOM.createRoot(document.getElementById('root')!).render(<App />));
