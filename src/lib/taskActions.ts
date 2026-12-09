import { t, type TranslationKey } from '../i18n';
import type { IconName } from '../ui/Icon';
import { isPrivateTask } from './queueTask';
import { networkRetryCommand } from './taskNetwork';
import { taskFileIntent, taskFileStatus, taskFileTreeRows } from './taskFileTree';
import type { DownloadFile, QueueTask, TaskCommand } from './types';

export type DownloadActionCommand = TaskCommand | 'exclude_files';
export type DownloadActionTarget = { kind: 'task'; taskId: string }
  | { kind: 'bt-files'; taskId: string; indices: readonly number[] };
export interface DownloadActionRequest { command: DownloadActionCommand; targets: readonly DownloadActionTarget[] }
export interface TaskActionOptions { privacyEnabled: boolean; manualProxyAvailable: boolean; disabledTaskIds?: ReadonlySet<string> }
export interface ResolvedTaskAction {
  command: DownloadActionCommand;
  icon: IconName;
  label: string;
  tooltip: string;
  request: DownloadActionRequest;
  enabled: boolean;
  danger?: boolean;
  separated?: boolean;
  eligibleCount: number;
  totalCount: number;
}
export interface ResolvedRowActions { primary?: ResolvedTaskAction; menu: ResolvedTaskAction[]; notice?: string }

const definitions: Record<DownloadActionCommand, [TranslationKey, IconName]> = {
  pause: ['download.action.pause', 'pause'], resume: ['download.action.resume', 'play'],
  cancel: ['download.action.cancel', 'error'], retry: ['download.action.retry', 'refresh'],
  retry_direct: ['download.action.retryDirect', 'refresh'], retry_proxy: ['download.action.retryProxy', 'refresh'],
  reauthorize: ['download.action.reauthorize', 'refresh'], reopen_share: ['download.action.reopenShare', 'refresh'],
  retry_cleanup: ['download.action.retryCleanup', 'refresh'], open_directory: ['download.action.openDirectory', 'folderOpen'],
  open_file: ['download.openDefaultApp', 'file'], play_videos: ['download.action.play', 'play'],
  copy_link: ['download.action.copyLink', 'link'], details: ['download.action.details', 'info'],
  delete: ['download.action.deleteTask', 'trash'], move_to_private: ['download.action.moveToPrivate', 'eyeOff'],
  move_to_normal: ['download.action.moveToNormal', 'eye'], exclude_files: ['download.excludeFile', 'close'],
};
const countLabels: Partial<Record<DownloadActionCommand, TranslationKey>> = {
  pause: 'download.actions.pauseCount', resume: 'download.actions.resumeCount', retry: 'download.actions.retryCount',
  cancel: 'download.actions.cancelCount', exclude_files: 'download.actions.excludeCount',
};
const videos = new Set(['3gp', 'asf', 'avi', 'flv', 'm2ts', 'm4v', 'mkv', 'mov', 'mp4', 'mpeg', 'mpg', 'mts', 'ts', 'webm', 'wmv']);
const audio = new Set(['aac', 'aiff', 'alac', 'ape', 'flac', 'm4a', 'mka', 'mp3', 'oga', 'ogg', 'opus', 'wav', 'wma']);
const associated = {
  text: new Set(['cfg', 'conf', 'csv', 'css', 'htm', 'html', 'ini', 'json', 'log', 'md', 'markdown', 'rst', 'text', 'toml', 'tsv', 'txt', 'xml', 'yaml', 'yml']),
  image: new Set(['avif', 'bmp', 'gif', 'heic', 'ico', 'jpeg', 'jpg', 'png', 'svg', 'tif', 'tiff', 'webp']),
  pdf: new Set(['pdf']),
  office: new Set(['doc', 'docm', 'docx', 'dot', 'dotm', 'dotx', 'odp', 'ods', 'odt', 'pot', 'potm', 'potx', 'pps', 'ppsm', 'ppsx', 'ppt', 'pptm', 'pptx', 'rtf', 'wps', 'xls', 'xlsb', 'xlsm', 'xlsx', 'xlt', 'xltm', 'xltx']),
};
function extension(path: string): string { return path.trim().replace(/\\/g, '/').split('/').at(-1)?.split('.').pop()?.toLowerCase() ?? ''; }
function media(path: string): boolean { return videos.has(extension(path)) || audio.has(extension(path)); }
function fileType(path: string): keyof typeof associated | undefined {
  return (Object.keys(associated) as (keyof typeof associated)[]).find(type => associated[type].has(extension(path)));
}
function isBt(task: QueueTask): boolean { return task.kind === 'magnet' || task.kind === 'torrent'; }
function resumingMetadata(task: QueueTask): boolean { return task.status === 'awaiting_user' && task.statusMessage === 'download.error.btResumePending'; }
function pendingCloud(task: QueueTask): boolean { return Boolean(task.source?.startsWith('cloud-directory-item://')); }
function countTargets(targets: readonly DownloadActionTarget[]): number { return targets.reduce((n, target) => n + (target.kind === 'task' ? 1 : target.indices.length), 0); }
function disabled(root: QueueTask, options: TaskActionOptions, targetId = root.id): boolean { return Boolean(options.disabledTaskIds?.has(root.id) || options.disabledTaskIds?.has(targetId)); }

function action(command: DownloadActionCommand, targets: readonly DownloadActionTarget[], options: TaskActionOptions, root: QueueTask,
  config: Partial<Pick<ResolvedTaskAction, 'label' | 'tooltip' | 'totalCount' | 'separated'>> = {}): ResolvedTaskAction {
  const [label, icon] = definitions[command];
  const eligibleCount = countTargets(targets);
  return { command, icon, label: t(label), tooltip: t(label), request: { command, targets },
    enabled: targets.length > 0 && targets.every(target => !disabled(root, options, target.taskId)),
    danger: command === 'delete' || command === 'cancel' || command === 'exclude_files', eligibleCount, totalCount: eligibleCount, ...config };
}
function taskTarget(task: QueueTask): DownloadActionTarget[] { return [{ kind: 'task', taskId: task.id }]; }
function selectedPaths(task: QueueTask): string[] {
  if (task.selected === false) return [];
  if (task.files?.length) return task.files.filter(file => taskFileIntent(file) !== 'excluded').map(file => file.path);
  if (task.children?.length) return task.children.flatMap(selectedPaths);
  return task.kind === 'folder' ? [] : [task.name];
}
function completedAction(task: QueueTask, root: QueueTask, options: TaskActionOptions, child: boolean): ResolvedTaskAction {
  const paths = selectedPaths(task);
  const command = paths.length && paths.every(media) && (child || paths.every(path => videos.has(extension(path))) || paths.every(path => audio.has(extension(path))))
    ? 'play_videos' : paths.length && paths.every(path => associated.image.has(extension(path))) ? 'open_file'
      : child && paths.length === 1 && fileType(paths[0]) ? 'open_file' : 'open_directory';
  const label = command === 'play_videos' ? t(child ? 'download.action.play' : paths.every(path => audio.has(extension(path))) ? 'download.quick.audio.title' : 'download.quick.video.title')
    : command === 'open_file' ? t(child ? `download.open.${fileType(paths[0]) ?? 'image'}` : 'download.quick.image.title') : t('download.quick.directory.title');
  return action(command, taskTarget(task), options, root, { label });
}

/** Persisted children are real task IDs; folder children and cloud planning items are virtual. */
function taskActions(task: QueueTask, root: QueueTask, options: TaskActionOptions, child: boolean): ResolvedRowActions {
  if (child && task.status === 'recycled') return { menu: [] };
  if (pendingCloud(task)) {
    if (root.status === 'paused') return { menu: [], notice: t('download.actions.resumeParentFirst') };
    const retry = task.status === 'failed' && !['cancelled', 'recycled', 'completed'].includes(root.status) ? action('retry', taskTarget(task), options, root) : undefined;
    return { primary: retry, menu: retry ? [retry] : [] };
  }
  const menu: ResolvedTaskAction[] = [];
  const add = (command: DownloadActionCommand, config?: Parameters<typeof action>[4]) => {
    const item = action(command, taskTarget(task), options, root, config); menu.push(item); return item;
  };
  const noIncludedFiles = isBt(task) && Boolean(task.files?.length) && task.files!.every(file => taskFileIntent(file) === 'excluded');
  const authorization = task.reauthorization_required || task.failure_code === 'authorization_pending';
  const descendantAuthorization = !child && leaves(task).some(leaf => leaf !== task && (leaf.reauthorization_required || leaf.failure_code === 'authorization_pending'));
  const recovering = task.failure_code === 'authorization_recovering' || task.failure_code === 'authorization_checking';
  const shareExpired = task.status === 'failed' && task.failure_code === 'gofile_link_expired';
  const parentBlocksStart = child && ['paused', 'cancelled', 'recycled', 'completed'].includes(root.status);
  let primary: ResolvedTaskAction | undefined;
  if (authorization) { if (!child) primary = add('reauthorize'); }
  else if (shareExpired) primary = add('reopen_share');
  else if (['downloading', 'queued'].includes(task.status) || resumingMetadata(task)) primary = add('pause');
  else if (task.status === 'paused' && !noIncludedFiles && !recovering && !parentBlocksStart) primary = add('resume');
  else if (task.status === 'failed' && !noIncludedFiles && !parentBlocksStart) primary = add('retry');
  else if (task.status === 'cancelled' && !parentBlocksStart && !task.source?.startsWith('cloud-directory://')) primary = add('retry');
  const network = !child && !authorization && !shareExpired ? networkRetryCommand(task, options.manualProxyAvailable) : null;
  if (network) primary = add(network);
  if (descendantAuthorization && !menu.some(item => item.command === 'reauthorize')) add('reauthorize', { tooltip: t('download.actions.authorizeAccountScope') });
  if (child && ['downloading', 'queued', 'paused'].includes(task.status)) add('cancel');
  if (task.status === 'completed') {
    if (task.cleanup_pending) primary = add('retry_cleanup');
    else { primary = completedAction(task, root, options, child); menu.push(primary); }
    const paths = selectedPaths(task);
    if (!menu.some(item => item.command === 'open_file') && ((paths.length === 1 && fileType(paths[0])) || (paths.length > 0 && paths.every(path => associated.image.has(extension(path)))))) {
      add('open_file', { label: t(`download.open.${fileType(paths[0])!}`), tooltip: t('download.openDefaultApp') });
    }
  }
  if (!menu.some(item => item.command === 'open_directory')) add('open_directory', { separated: true });
  add('details');
  if (task.source) add('copy_link');
  if (/^cloud-share:\/\/gofile\//.test(task.source ?? '') && !menu.some(item => item.command === 'reopen_share')) add('reopen_share');
  // The backend promotes these commands on a linked cloud leaf to its whole group.
  // Keep destructive/privacy capabilities on durable roots only.
  if (!child) {
    if (options.privacyEnabled) add(isPrivateTask(task) ? 'move_to_normal' : 'move_to_private', { separated: true });
    add('delete', { separated: true });
  }
  return { primary, menu, notice: noIncludedFiles ? t('download.selectFilesToResume') : parentBlocksStart && root.status === 'paused' ? t('download.actions.resumeParentFirst') : undefined };
}

function withScopeCount(item: ResolvedTaskAction, total: number, counted: boolean, unit: 'files' | 'tasks' = 'files'): ResolvedTaskAction {
  const key = countLabels[item.command];
  const label = counted && key ? t(key, { count: item.eligibleCount }) : item.label;
  return { ...item, label, totalCount: total,
    tooltip: item.eligibleCount < total ? `${item.tooltip} · ${t(unit === 'tasks' ? 'download.actions.partialTasks' : 'download.actions.partialScope', { count: item.eligibleCount, total })}` : item.tooltip };
}
function btActions(root: QueueTask, files: readonly DownloadFile[], options: TaskActionOptions, folder: boolean): ResolvedRowActions {
  const menu: ResolvedTaskAction[] = [];
  const metadata = resumingMetadata(root);
  const controllable = ['downloading', 'queued', 'paused', 'failed', 'completed', 'processing'].includes(root.status) || metadata;
  const total = files.length;
  const add = (command: DownloadActionCommand, eligible: readonly DownloadFile[], config?: Parameters<typeof action>[4]) => {
    if (!eligible.length) return undefined;
    const target: DownloadActionTarget = { kind: 'bt-files', taskId: root.id, indices: eligible.map(file => file.index) };
    const item = withScopeCount(action(command, [target], options, root, config), total, folder);
    menu.push(item); return item;
  };
  let primary: ResolvedTaskAction | undefined;
  if (controllable) {
    const incomplete = files.filter(file => taskFileStatus(file, root.status) !== 'completed');
    const pause = incomplete.filter(file => taskFileIntent(file) === 'included'
      && (['downloading', 'queued'].includes(taskFileStatus(file, root.status)) || metadata));
    const resume = incomplete.filter(file => ['paused', 'failed', 'cancelled'].includes(taskFileStatus(file, root.status)));
    primary = add('pause', pause, { tooltip: t('download.pauseFile') });
    const resumeAction = add('resume', resume, { tooltip: t('download.resumeFile') });
    primary ??= resumeAction;
    add('exclude_files', incomplete.filter(file => taskFileIntent(file) !== 'excluded'), { tooltip: t('download.excludeFile'), separated: true });
  }
  const completed = files.filter(file => taskFileStatus(file, root.status) === 'completed');
  if (!folder && completed.length === 1) {
    const file = completed[0];
    if (media(file.path)) primary = add('play_videos', completed);
    else if (fileType(file.path)) primary = add('open_file', completed, { label: t(`download.open.${fileType(file.path)!}`), tooltip: t('download.openDefaultApp') });
    else primary = add('open_directory', completed);
  } else if (folder && completed.length === total && total > 0) {
    if (completed.every(file => media(file.path))) primary = add('play_videos', completed);
    else primary = add('open_directory', completed);
  }
  if (completed.length && !menu.some(item => item.command === 'open_directory')) add('open_directory', folder ? files : completed, { separated: true });
  return { primary, menu };
}

function findRow(rows: readonly QueueTask[], id: string): QueueTask | undefined {
  for (const row of rows) {
    if (row.id === id) return row;
    const found = row.children && findRow(row.children, id);
    if (found) return found;
  }
}
function leaves(row: QueueTask): QueueTask[] { return row.children?.length ? row.children.flatMap(leaves) : row.kind === 'folder' ? [] : [row]; }
function mergeTargets(targets: readonly DownloadActionTarget[]): DownloadActionTarget[] {
  const tasks = new Set<string>();
  const files = new Map<string, Set<number>>();
  targets.forEach(target => {
    if (target.kind === 'task') tasks.add(target.taskId);
    else { const indices = files.get(target.taskId) ?? new Set(); target.indices.forEach(index => indices.add(index)); files.set(target.taskId, indices); }
  });
  return [...[...tasks].map(taskId => ({ kind: 'task' as const, taskId })),
    ...[...files].filter(([id]) => !tasks.has(id)).map(([taskId, indices]) => ({ kind: 'bt-files' as const, taskId, indices: [...indices] }))];
}
function aggregate(actions: readonly ResolvedTaskAction[], total: number, unit: 'files' | 'tasks' = 'files'): ResolvedTaskAction[] {
  const commands = [...new Set(actions.map(item => item.command))];
  return commands.flatMap(command => {
    const candidates = actions.filter(item => item.command === command && item.enabled);
    if (!candidates.length) return [];
    const targets = mergeTargets(candidates.flatMap(item => item.request.targets));
    return [withScopeCount({ ...candidates[0], request: { command, targets }, eligibleCount: countTargets(targets) }, total, true, unit)];
  });
}

export function resolveRowActions(root: QueueTask, rowId: string | undefined, options: TaskActionOptions): ResolvedRowActions {
  if (rowId === undefined || rowId === root.id) return taskActions(root, root, options, false);
  const row = findRow(taskFileTreeRows(root), rowId);
  if (!row) return { menu: [] };
  return resolveTreeRowActions(root, row, options);
}

/** Rendering already has the projected row; do not rebuild and scan the full tree for every visible leaf. */
export function resolveTreeRowActions(root: QueueTask, row: QueueTask, options: TaskActionOptions): ResolvedRowActions {
  if (isBt(root) && !root.children?.length) {
    return btActions(root, leaves(row).flatMap(leaf => leaf.files ?? []), options, row.kind === 'folder');
  }
  if (row.kind !== 'folder') return taskActions(row, root, options, true);
  const descendants = leaves(row);
  const supported = new Set<DownloadActionCommand>(['pause', 'resume', 'retry', 'cancel', 'copy_link']);
  const menu = aggregate(descendants.flatMap(leaf => taskActions(leaf, root, options, true).menu.filter(item => supported.has(item.command))), descendants.length);
  const primary = (['pause', 'resume', 'retry'] as const).map(command => menu.find(item => item.command === command)).find(Boolean);
  return { primary, menu, notice: root.status === 'paused' && descendants.some(pendingCloud) ? t('download.actions.resumeParentFirst') : undefined };
}

export function resolveSelectionActions(tasks: readonly QueueTask[], selectedIds: readonly string[], options: TaskActionOptions): ResolvedTaskAction[] {
  const selected = tasks.filter(task => selectedIds.includes(task.id));
  if (selected.length === 1) return resolveRowActions(selected[0], undefined, options).menu;
  const supported = new Set<DownloadActionCommand>(['pause', 'resume', 'retry', 'delete', 'copy_link', 'move_to_private', 'move_to_normal']);
  return aggregate(selected.flatMap(task => resolveRowActions(task, undefined, options).menu.filter(item => supported.has(item.command))), selected.length, 'tasks');
}

export function resolveSelectionToolbarActions(tasks: readonly QueueTask[], selectedIds: readonly string[], options: TaskActionOptions): ResolvedTaskAction[] {
  const selected = tasks.filter(task => selectedIds.includes(task.id));
  if (selected.length === 1) {
    const { primary, menu } = resolveRowActions(selected[0], undefined, options);
    return [primary, menu.find(item => item.command === 'delete')].filter((item): item is ResolvedTaskAction => Boolean(item?.enabled)).map(item => withScopeCount(item, 1, true, 'tasks'));
  }
  const actions = resolveSelectionActions(tasks, selectedIds, options);
  return (['pause', 'resume', 'retry', 'delete'] as const).flatMap(command => actions.filter(item => item.command === command && item.enabled));
}

/** Re-resolve against current state immediately before execution, without broadening the requested scope. */
export function refreshActionRequest(tasks: readonly QueueTask[], request: DownloadActionRequest, options: TaskActionOptions): DownloadActionRequest | undefined {
  const targets = request.targets.flatMap<DownloadActionTarget>(target => {
    const root = tasks.find(task => task.id === target.taskId || Boolean(findRow(task.children ?? [], target.taskId)));
    if (!root || disabled(root, options, target.taskId)) return [];
    const resolved = target.kind === 'bt-files' && root.id === target.taskId && isBt(root)
      ? btActions(root, (root.files ?? []).filter(file => target.indices.includes(file.index)), options, target.indices.length > 1)
      : target.kind === 'task' ? resolveRowActions(root, root.id === target.taskId ? undefined : target.taskId, options) : { menu: [] };
    const candidate = resolved.menu.find(item => item.command === request.command && item.enabled);
    return candidate?.request.targets.filter(next => next.kind === target.kind && next.taskId === target.taskId) ?? [];
  });
  return targets.length ? { command: request.command, targets: mergeTargets(targets) } : undefined;
}
