import { taskTransferBytes } from '../lib/taskMetrics';
import { Icon } from '../ui';
import { videoMessage } from '../lib/webVideo';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { QueueTask } from '../lib/types';
import { taskFileTreeRows } from '../lib/taskFileTree';
import { resolveRowActions, resolveTreeRowActions, resolveSelectionActions, type DownloadActionRequest, type ResolvedTaskAction, type TaskActionOptions } from '../lib/taskActions';
import { DownloadRowActions } from './DownloadRowActions';
import { formatBytes, formatEta, formatSpeed, transferProgress } from '../lib/downloadEvents';
import { downloadErrorMessage, isPrivateTask } from '../lib/queueTask';
import { reorderTaskIds } from '../lib/taskOrder';
import { t, useTranslation } from '../i18n';
import { xunleiFallbackMessage } from '../i18n/xunleiDownloadMessage';
import { hasXunleiTaskInfo, isXunleiChannelMessage, XunleiTaskInfo } from './XunleiTaskInfo';

interface DownloadQueueProps {
  tasks: readonly QueueTask[];
  sortMode?: string;
  onColumnSort?(field: QueueSortField): void;
  privacyEnabled: boolean;
  selectedTaskId: string | null;
  selectedTaskIds?: readonly string[];
  deletingTaskIds?: readonly string[];
  hideSelectAll?: boolean;
  onSelect(id: string): void;
  onSelectionChange?(ids: readonly string[]): void;
  onAction(request: DownloadActionRequest): void;
  onReorder?(orderedTaskIds: readonly string[]): void;
  /** A manual proxy address exists in the settings, whatever the mode. */
  manualProxyAvailable?: boolean;
}

export type QueueSortField = 'name' | 'source' | 'state' | 'progress' | 'downloaded' | 'size' | 'speed';

export type BatchTaskCommand = 'resume' | 'pause' | 'delete' | 'copy_link' | 'move_to_private' | 'move_to_normal';

function magnetName(value: string): string {
  try {
    const query = value.slice(value.indexOf('?') + 1);
    const params = new URLSearchParams(query);
    const displayName = params.get('dn')?.trim();
    if (displayName) return displayName;
    const hash = params.get('xt')?.split(':').pop();
    if (hash) return `${t('download.name.magnet')} ${hash.slice(0, 8)}`;
  } catch {
    // Fall through to the stable generic label for malformed legacy data.
  }
  return t('download.name.magnet');
}

export function displayTaskName(task: QueueTask): string {
  const candidate = task.name?.trim();
  if (task.kind === 'magnet' && candidate.toLowerCase().startsWith('magnet:')) return magnetName(candidate);
  return candidate || t('download.name.unnamed');
}

export function taskSourceLabel(task: QueueTask): string {
  const provider = task.source?.match(/^cloud(?:-share|-directory|-directory-item)?:\/\/([^/]+)/i)?.[1]?.toLowerCase();
  if (provider && cloudProviderTaskLabels[provider]) return t(cloudProviderTaskLabels[provider] as Parameters<typeof t>[0]);
  if (provider === 'gofile') return 'Gofile';
  if (task.kind === 'web_video') return t('video.taskKind');
  if (task.kind === 'folder') return t('download.column.task');
  if (task.kind === 'magnet') return 'Magnet';
  if (task.kind === 'torrent') return 'BitTorrent';
  if (task.kind !== 'file' && task.kind !== 'cloud') return task.kind.toUpperCase();
  try { return new URL(task.source ?? '').protocol.replace(':', '').toUpperCase(); } catch { return '—'; }
}
export function taskStateLabel(task: QueueTask): string {
  if (task.reauthorization_required || isWaitingForCloudAuthorization(task)) return t('download.action.reauthorize');
  if (isRecoveringCloudAuthorization(task)) return t('download.status.recoveringLogin');
  if (['completed', 'failed', 'paused', 'queued', 'processing', 'cancelled'].includes(task.status)) return t(`download.status.${task.status}` as Parameters<typeof t>[0]);
  if (task.status === 'parsing' || task.status === 'awaiting_user' || task.status === 'draft') return t('download.status.processing');
  return t('download.status.active');
}
function knownBytes(value?: number, fallback = '—') { return value !== undefined && Number.isFinite(value) ? formatBytes(value) : fallback; }

export function completedTaskSize(task: QueueTask): string | undefined {
  const { total, downloaded } = taskTransferBytes(task);
  return total !== undefined ? formatBytes(total) : downloaded !== undefined ? formatBytes(downloaded) : undefined;
}

export function completedAt(completedAt: number | undefined): string | undefined {
  if (!Number.isFinite(completedAt) || !completedAt || completedAt <= 0) return undefined;
  const date = new Date(completedAt < 1_000_000_000_000 ? completedAt * 1000 : completedAt);
  if (Number.isNaN(date.getTime())) return undefined;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const cloudProviderTaskLabels: Record<string, string> = {
  quark: 'cloud.provider.quark',
  pikpak: 'cloud.provider.pikpak',
  baidu: 'cloud.provider.baidu',
  tianyi: 'cloud.provider.tianyi',
  aliyun: 'cloud.provider.aliyun',
  xunlei: 'cloud.provider.xunlei',
  uc: 'cloud.provider.uc',
  mega: 'cloud.provider.mega',
};

function cloudTaskSubtitle(source: string | undefined): string | undefined {
  const provider = source?.match(/^cloud(?:-share|-directory|-directory-item)?:\/\/([^/]+)/i)?.[1]?.toLowerCase();
  const labelKey = provider && cloudProviderTaskLabels[provider];
  return labelKey ? t('download.cloudTask', { name: t(labelKey as Parameters<typeof t>[0]) }) : undefined;
}

function taskSubtitle(task: QueueTask): string | undefined {
  if (task.kind === 'web_video') return task.error ? videoMessage(task.error) : t('video.taskKind');
  if (task.error) return downloadErrorMessage(task.error);
  const cloudSubtitle = cloudTaskSubtitle(task.source);
  if (hasXunleiTaskInfo(task) && isXunleiChannelMessage(task.statusMessage)) return cloudSubtitle;
  if (task.statusMessage) return xunleiDownloadMessage(task.statusMessage);
  const hasTransferData = task.progress > 0 || (task.completed_length ?? 0) > 0 || (task.total_length ?? 0) > 0;
  if (task.kind === 'magnet') return hasTransferData ? t('download.kind.magnet') : t('download.kind.magnetMetadata');
  if (task.kind === 'torrent') return hasTransferData ? t('download.kind.torrent') : t('download.kind.torrentMetadata');
  if (task.kind === 'ed2k') return t('download.kind.ed2k');
  if (task.kind === 'ftp') return t('download.kind.ftp');
  if (task.kind === 'hls') return t('download.kind.hls');
  if (task.kind === 'dash') return t('download.kind.dash');
  return cloudSubtitle;
}

function isFetchingTaskMetadata(task: QueueTask, subtitle: string | undefined): boolean {
  const metadataPending = !task.error
    && task.status === 'downloading'
    && (task.kind === 'magnet' || task.kind === 'torrent')
    && Boolean(subtitle?.match(/正在获取(?:完整)?(?:文件|种子)信息/));
  return metadataPending || isWaitingForCloudAuthorization(task) || isRecoveringCloudAuthorization(task);
}

function isWaitingForCloudAuthorization(task: QueueTask): boolean {
  return task.status === 'paused'
    && task.failure_code === 'authorization_pending'
    && task.error === '恢复网盘登录后继续下载';
}

function isRecoveringCloudAuthorization(task: QueueTask): boolean {
  return task.status === 'paused'
    && (task.failure_code === 'authorization_checking'
      || task.failure_code === 'authorization_recovering');
}

function taskPeerMetric(task: QueueTask): string | undefined {
  if (task.status !== 'downloading') return undefined;
  const connections = task.connections ?? 0;
  return task.kind === 'magnet' || task.kind === 'torrent' || task.kind === 'ed2k'
    ? `(${connections}/${task.discovered_nodes ?? 0})`
    : undefined;
}

function TaskKindIcon({ kind }: { kind: QueueTask['kind'] }) {
  return <Icon name={kind === 'folder' || kind === 'magnet' || kind === 'torrent' ? 'folder' : 'file'} size={15} />;
}

interface ContextMenuState {
  scope: { kind: 'row'; rootId: string; rowId?: string } | { kind: 'selection'; ids: readonly string[] };
  x: number;
  y: number;
}

interface TaskContextMenuPositionInput {
  x: number;
  y: number;
  menuWidth: number;
  menuHeight: number;
  viewportWidth: number;
  viewportHeight: number;
}

export function taskContextMenuPosition({ x, y, menuWidth, menuHeight, viewportWidth, viewportHeight }: TaskContextMenuPositionInput) {
  const inset = 8;
  return {
    left: Math.max(inset, Math.min(x, viewportWidth - menuWidth - inset)),
    top: Math.max(inset, Math.min(y, viewportHeight - menuHeight - inset)),
  };
}

function TaskContextMenu({ state, commands, menuTitle, notice, onClose, onAction }: {
  state: ContextMenuState;
  commands: readonly ResolvedTaskAction[];
  menuTitle: string;
  notice?: string;
  onClose(): void;
  onAction(request: DownloadActionRequest): void;
}) {
  const { t: translate } = useTranslation();
  const menuRef = useRef<HTMLDivElement>(null);
  const isBatch = state.scope.kind === 'selection';
  const [menuSize, setMenuSize] = useState({ width: 224, height: commands.length * 38 + (isBatch ? 64 : 14) });
  const { left, top } = taskContextMenuPosition({
    x: state.x,
    y: state.y,
    menuWidth: menuSize.width,
    menuHeight: menuSize.height,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
  });

  useLayoutEffect(() => {
    const rect = menuRef.current?.getBoundingClientRect();
    if (!rect?.width || !rect.height) return;
    setMenuSize((current) => current.width === rect.width && current.height === rect.height
      ? current
      : { width: rect.width, height: rect.height });
  }, [state.x, state.y, commands.length]);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
    const closeForPointer = (event: PointerEvent) => { if (!menuRef.current?.contains(event.target as Node)) onClose(); };
    const closeForEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    const close = () => onClose();
    document.addEventListener('pointerdown', closeForPointer);
    document.addEventListener('keydown', closeForEscape);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', closeForPointer);
      document.removeEventListener('keydown', closeForEscape);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [onClose]);

  function moveFocus(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []);
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : event.key === 'ArrowDown' ? (current + 1) % items.length : (current - 1 + items.length) % items.length;
    items[next].focus();
  }

  return createPortal(<div ref={menuRef} className="task-context-menu" role="menu" aria-label={translate('download.taskMenu', { name: menuTitle })} style={{ left, top }} onKeyDown={moveFocus}>
    {isBatch && <header><b>{menuTitle}</b></header>}
    {notice && <p className="task-menu-notice" role="status">{notice}</p>}
    {commands.map((item) => <div key={item.command} className={item.separated ? 'menu-separated' : undefined}><button role="menuitem" disabled={!item.enabled} title={item.tooltip} className={item.danger ? 'danger' : undefined} onClick={() => onAction(item.request)}><Icon name={item.icon} size={16} /><span>{item.label}</span></button></div>)}
  </div>, document.body);
}

interface QueueTreeRowsProps {
  nodes: readonly QueueTask[];
  depth: number;
  expanded: Record<string, boolean>;
  onToggle(id: string): void;
  onAction(request: DownloadActionRequest): void;
  onOpenMenu(root: QueueTask, rowId: string | undefined, anchor: Pick<DOMRect, 'left' | 'bottom'>): void;
  parentTask: QueueTask;
  options: TaskActionOptions;
  isBtFileTree: boolean;
  completedRoot: boolean;
  disabled?: boolean;
  sourceLabel: string;
}

function QueueTreeRows({ nodes, depth, expanded, onToggle, onAction, onOpenMenu, parentTask, options, isBtFileTree, completedRoot, sourceLabel, disabled = false }: QueueTreeRowsProps) {
  return <>{nodes.map(node => {
    const nodeChildren = node.children ?? [];
    const hasChildren = nodeChildren.length > 0;
    const isFolder = node.kind === 'folder';
    const isExpanded = expanded[node.id] ?? false;
    const nodeName = displayTaskName(node);
    const fileIsSelected = node.selected !== false;
    const actions = resolveTreeRowActions(parentTask, node, options);
    const failure = node.error ?? (node.status === 'failed' ? node.statusMessage : undefined);
    const error = node.status !== 'completed' && failure && downloadErrorMessage(failure);
    const fallback = !isFolder && xunleiFallbackMessage(node.statusMessage);
    const detailText = error || fallback;
    const bytes = taskTransferBytes(node);
    const childSpeed = node.status === 'downloading'
      ? node.speed ?? (node.download_speed !== undefined
        ? formatSpeed(node.download_speed) : undefined)
      : undefined;
    const isFileLeaf = !hasChildren && !isFolder;
    const completionTime = completedRoot && isFileLeaf && node.status === 'completed' ? completedAt(node.completed_at) : undefined;
    return <div className="queue-tree-node" key={node.id}>
      <article className={`child-row queue-tree-row state-${node.status}${hasChildren ? ' has-children' : ''}`} role="row" onContextMenu={event => {
        event.preventDefault(); event.stopPropagation();
        if (!disabled) onOpenMenu(parentTask, node.id, { left: event.clientX, bottom: event.clientY });
      }}>
        <span className="child-select" role="cell" />
        <span role="cell" />
        <span className="child-name" role="cell" style={{ paddingLeft: `${13 + depth * 12}px` }}>
          {hasChildren && <button className="queue-tree-expand" aria-label={t(isExpanded ? 'common.collapse' : 'common.expand', { name: nodeName })} onClick={() => onToggle(node.id)}><svg aria-hidden="true" viewBox="0 0 20 20"><path d="m7 4 6 6-6 6" /></svg></button>}
          <Icon name={isFolder ? 'folder' : 'file'} size={14} /><b title={nodeName}>{nodeName}</b><XunleiTaskInfo task={node} name={nodeName} />
          {detailText && <small className={error ? 'queue-tree-error' : 'queue-tree-note'} title={detailText}>{node.status === 'completed' ? t('download.xunlei.completedFallback') : detailText}</small>}
        </span>
        <span className="task-source" role="cell">{node.source ? taskSourceLabel(node) : sourceLabel}</span>
        <span className={`task-state state-${node.status}`} role="cell" title={detailText || completionTime}>{isBtFileTree && !fileIsSelected && node.status === 'cancelled' ? t('download.status.excluded') : taskStateLabel(node)}</span>
        <span className="task-progress" role="cell"><span className="progress-track"><i style={{ width: `${node.progress}%` }} /></span><span className="progress-number">{node.progress}%</span></span>
        <span className="child-downloaded" role="cell">{knownBytes(bytes.downloaded, node.size?.includes(' / ') ? node.size.split(' / ')[0] : '—')}</span><span className="child-total" role="cell">{knownBytes(bytes.total, node.size?.split(' / ').at(-1) || '—')}</span><span role="cell" className="child-speed" aria-label={t('download.childSpeed', { name: nodeName })}>{childSpeed || '—'}</span>
        <DownloadRowActions actions={actions} name={nodeName} child disabled={disabled} onAction={onAction} onMore={anchor => onOpenMenu(parentTask, node.id, anchor)} />
      </article>
      {hasChildren && isExpanded && <div className="queue-tree-children"><QueueTreeRows disabled={disabled} nodes={nodeChildren} depth={depth + 1} expanded={expanded} onToggle={onToggle} onAction={onAction} onOpenMenu={onOpenMenu} parentTask={parentTask} options={options} isBtFileTree={isBtFileTree} completedRoot={completedRoot} sourceLabel={node.source ? taskSourceLabel(node) : sourceLabel} /></div>}
    </div>;
  })}</>;
}

function findTreeRow(rows: readonly QueueTask[], id: string): QueueTask | undefined {
  for (const row of rows) {
    if (row.id === id) return row;
    const match = row.children && findTreeRow(row.children, id);
    if (match) return match;
  }
}

export function QueueSelectAll({ tasks, selectedTaskIds, onSelectionChange }: Pick<DownloadQueueProps, 'tasks'> & { selectedTaskIds: readonly string[]; onSelectionChange(ids: string[]): void }) {
  const { t } = useTranslation();
  const selected = new Set(selectedTaskIds);
  const all = tasks.length > 0 && tasks.every(task => selected.has(task.id));
  const partial = !all && tasks.some(task => selected.has(task.id));
  return <input type="checkbox" aria-label={t('ui.workspace.selectAll')} checked={all} disabled={!tasks.length}
    ref={element => { if (element) element.indeterminate = partial; }}
    onChange={event => onSelectionChange(event.target.checked ? tasks.map(task => task.id) : [])} />;
}

export function DownloadQueue({ tasks, sortMode, onColumnSort, privacyEnabled, selectedTaskId, selectedTaskIds: controlledSelectedTaskIds, deletingTaskIds = [], hideSelectAll = false, onSelect, onSelectionChange, onAction, onReorder, manualProxyAvailable = false }: DownloadQueueProps) {
  const { t: translate } = useTranslation();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [localSelectedTaskIds, setLocalSelectedTaskIds] = useState<string[]>(() => selectedTaskId ? [selectedTaskId] : []);
  const selectedTaskIds = controlledSelectedTaskIds ?? localSelectedTaskIds;
  const selectionAnchor = useRef<string | null>(selectedTaskId);
  const heldSelectionModifiers = useRef({ control: false, meta: false, shift: false });
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [dragState, setDragState] = useState<{ movingIds: string[]; targetId?: string; placeAfter?: boolean } | null>(null);
  const dragStateRef = useRef<typeof dragState>(null);
  const [previewOrder, setPreviewOrder] = useState<string[] | null>(null);
  const pendingDrag = useRef<{
    pointerId: number;
    originX: number;
    originY: number;
    offsetX: number;
    offsetY: number;
    movingIds: string[];
    order: string[];
    previewOrder: string[] | null;
    preview: HTMLElement | null;
    source: HTMLElement;
  } | null>(null);
  const suppressClickAfterDrag = useRef(false);
  const closeContextMenu = useCallback(() => setContextMenu(null), []);
  function updateSelectedTaskIds(next: string[]) {
    setLocalSelectedTaskIds(next);
    onSelectionChange?.(next);
  }
  useEffect(() => {
    if (controlledSelectedTaskIds !== undefined) return;
    const visibleIds = new Set(tasks.map((task) => task.id));
    setLocalSelectedTaskIds((current) => {
      const visibleSelection = current.filter((id) => visibleIds.has(id));
      if (visibleSelection.length) return visibleSelection.length === current.length ? current : visibleSelection;
      if (selectedTaskId && visibleIds.has(selectedTaskId)) return [selectedTaskId];
      return current.length ? [] : current;
    });
  }, [controlledSelectedTaskIds, selectedTaskId, tasks]);
  useEffect(() => {
    const updateHeldModifier = (event: KeyboardEvent, pressed: boolean) => {
      if (event.key === 'Control') heldSelectionModifiers.current.control = pressed;
      else if (event.key === 'Meta') heldSelectionModifiers.current.meta = pressed;
      else if (event.key === 'Shift') heldSelectionModifiers.current.shift = pressed;
    };
    const clearHeldModifiers = () => { heldSelectionModifiers.current = { control: false, meta: false, shift: false }; };
    const keyDown = (event: KeyboardEvent) => updateHeldModifier(event, true);
    const keyUp = (event: KeyboardEvent) => updateHeldModifier(event, false);
    document.addEventListener('keydown', keyDown);
    document.addEventListener('keyup', keyUp);
    window.addEventListener('blur', clearHeldModifiers);
    return () => {
      document.removeEventListener('keydown', keyDown);
      document.removeEventListener('keyup', keyUp);
      window.removeEventListener('blur', clearHeldModifiers);
    };
  }, []);
  useEffect(() => {
    const selectAllTasks = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey
        || event.key.toLowerCase() !== 'a' || !tasks.length) return;
      const target = event.target instanceof Element ? event.target : document.activeElement;
      if (target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
      const modalOpen = [...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]')]
        .some(dialog => !dialog.closest('[hidden], [aria-hidden="true"]'));
      if (modalOpen) return;
      event.preventDefault();
      updateSelectedTaskIds(tasks.map(task => task.id));
      selectionAnchor.current = tasks[0].id;
      setContextMenu(null);
      onSelect(tasks[0].id);
    };
    document.addEventListener('keydown', selectAllTasks);
    return () => document.removeEventListener('keydown', selectAllTasks);
  }, [tasks, onSelect, onSelectionChange]);
  useEffect(() => () => {
    pendingDrag.current?.preview?.remove();
  }, []);
  function runAction(request: DownloadActionRequest) { closeContextMenu(); onAction(request); }
  function openRowMenu(root: QueueTask, rowId: string | undefined, anchor: Pick<DOMRect, 'left' | 'bottom'>) {
    setContextMenu({ scope: { kind: 'row', rootId: root.id, rowId }, x: anchor.left, y: anchor.bottom + 6 });
  }
  function selectionModifiers(event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) {
    const held = heldSelectionModifiers.current;
    return {
      controlOrMeta: event.ctrlKey || event.metaKey || held.control || held.meta,
      shift: event.shiftKey || held.shift,
    };
  }
  function selectTask(event: React.MouseEvent<HTMLElement>, task: QueueTask) {
    if (suppressClickAfterDrag.current) {
      suppressClickAfterDrag.current = false;
      return;
    }
    const currentIndex = tasks.findIndex((item) => item.id === task.id);
    const modifiers = selectionModifiers(event);
    let next: string[];
    if (modifiers.shift && selectionAnchor.current) {
      const anchorIndex = tasks.findIndex((item) => item.id === selectionAnchor.current);
      const start = Math.min(anchorIndex < 0 ? currentIndex : anchorIndex, currentIndex);
      const end = Math.max(anchorIndex < 0 ? currentIndex : anchorIndex, currentIndex);
      next = tasks.slice(start, end + 1).map((item) => item.id);
    } else if (modifiers.controlOrMeta) {
      next = selectedTaskIds.includes(task.id)
        ? selectedTaskIds.filter((id) => id !== task.id)
        : [...selectedTaskIds, task.id];
      if (!next.length) next = [task.id];
      // Keep the first task of a multi-selection as the range anchor. A
      // subsequent Shift-click should extend that original selection instead
      // of discarding tasks selected before the last Ctrl-click.
      if (!selectionAnchor.current || !tasks.some((item) => item.id === selectionAnchor.current)) {
        selectionAnchor.current = task.id;
      }
    } else {
      next = [task.id];
      selectionAnchor.current = task.id;
    }
    updateSelectedTaskIds(next);
    onSelect(next.at(-1) ?? task.id);
  }
  function openContextMenu(task: QueueTask, x: number, y: number) {
    const keepsSelection = selectedTaskIds.includes(task.id);
    const targets = keepsSelection ? tasks.filter((item) => selectedTaskIds.includes(item.id)) : [task];
    if (!keepsSelection) {
      updateSelectedTaskIds([task.id]);
      selectionAnchor.current = task.id;
      onSelect(task.id);
    }
    setContextMenu({ scope: targets.length > 1 ? { kind: 'selection', ids: targets.map(target => target.id) } : { kind: 'row', rootId: task.id }, x, y });
  }
  function beginTaskDrag(event: React.PointerEvent<HTMLElement>, task: QueueTask) {
    // Modifier-clicks are selection gestures, not drag gestures. In
    // particular, suppressing the click after a drag preview would otherwise
    // make Ctrl/Shift selection appear to do nothing.
    const modifiers = selectionModifiers(event);
    if (!onReorder || event.button !== 0 || modifiers.controlOrMeta || modifiers.shift || (event.target as Element).closest('button, input, textarea, select, a')) return;
    const movingIds = selectedTaskIds.includes(task.id)
      ? tasks.filter((item) => selectedTaskIds.includes(item.id)).map((item) => item.id)
      : [task.id];
    const group = event.currentTarget.closest<HTMLElement>('.task-group');
    if (!group) return;
    const bounds = group.getBoundingClientRect();
    pendingDrag.current = {
      pointerId: event.pointerId,
      originX: event.clientX,
      originY: event.clientY,
      offsetX: event.clientX - bounds.left,
      offsetY: event.clientY - bounds.top,
      movingIds,
      order: tasks.map((item) => item.id),
      previewOrder: null,
      preview: null,
      source: event.currentTarget,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }
  function startTaskDragPreview(pending: NonNullable<typeof pendingDrag.current>) {
    if (pending.preview) return;
    const group = pending.source.closest<HTMLElement>('.task-group');
    if (!group) return;
    const bounds = group.getBoundingClientRect();
    const preview = group.cloneNode(true) as HTMLElement;
    preview.classList.add('task-drag-preview');
    preview.setAttribute('aria-hidden', 'true');
    preview.style.width = `${bounds.width}px`;
    preview.style.height = `${bounds.height}px`;
    if (pending.movingIds.length > 1) {
      const count = document.createElement('span');
      count.className = 'task-drag-preview-count';
      count.textContent = translate('download.selection.count', { count: pending.movingIds.length });
      preview.append(count);
    }
    document.body.append(preview);
    pending.preview = preview;
    const state = { movingIds: pending.movingIds };
    dragStateRef.current = state;
    setDragState(state);
  }
  function updateTaskDrop(event: React.PointerEvent<HTMLElement>) {
    const pending = pendingDrag.current;
    if (!pending || pending.pointerId !== event.pointerId) return;
    const distance = Math.hypot(event.clientX - pending.originX, event.clientY - pending.originY);
    if (!pending.preview && distance < 5) return;
    startTaskDragPreview(pending);
    if (!pending.preview) return;
    pending.preview.style.left = `${event.clientX - pending.offsetX}px`;
    pending.preview.style.top = `${event.clientY - pending.offsetY}px`;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.task-row[data-task-id]');
    const targetId = target?.dataset.taskId;
    if (!targetId || pending.movingIds.includes(targetId)) return;
    event.preventDefault();
    const bounds = target.getBoundingClientRect();
    const next = { movingIds: pending.movingIds, targetId, placeAfter: event.clientY >= bounds.top + bounds.height / 2 };
    dragStateRef.current = next;
    setDragState(next);
    const nextOrder = reorderTaskIds(pending.order, pending.movingIds, targetId, next.placeAfter);
    if (nextOrder.every((id, index) => id === pending.previewOrder?.[index])) return;
    pending.previewOrder = nextOrder;
    setPreviewOrder(nextOrder);
  }
  function clearTaskDrag(pending: NonNullable<typeof pendingDrag.current>) {
    pending.source.releasePointerCapture?.(pending.pointerId);
    pending.preview?.remove();
    pendingDrag.current = null;
    dragStateRef.current = null;
    setDragState(null);
    setPreviewOrder(null);
  }
  function finishTaskDrop(event: React.PointerEvent<HTMLElement>) {
    const pending = pendingDrag.current;
    if (!pending || pending.pointerId !== event.pointerId) return;
    updateTaskDrop(event);
    const nextOrder = pending.previewOrder;
    const didDrag = Boolean(pending.preview);
    clearTaskDrag(pending);
    if (!didDrag) return;
    suppressClickAfterDrag.current = true;
    if (nextOrder) onReorder?.(nextOrder);
  }
  function cancelTaskDrag(event: React.PointerEvent<HTMLElement>) {
    const pending = pendingDrag.current;
    if (!pending || pending.pointerId !== event.pointerId) return;
    clearTaskDrag(pending);
  }
  const actionOptions: TaskActionOptions = { privacyEnabled, manualProxyAvailable, disabledTaskIds: new Set(deletingTaskIds) };
  const contextData = (() => {
    if (!contextMenu) return undefined;
    const scope = contextMenu.scope;
    if (scope.kind === 'selection') {
      const current = tasks.filter(task => scope.ids.includes(task.id));
      return current.length ? { commands: resolveSelectionActions(tasks, scope.ids, actionOptions), title: translate('download.selection.count', { count: current.length }) } : undefined;
    }
    const root = tasks.find(task => task.id === scope.rootId);
    if (!root) return undefined;
    const row = scope.rowId ? findTreeRow(taskFileTreeRows(root), scope.rowId) : root;
    if (!row) return undefined;
    const resolved = resolveRowActions(root, scope.rowId, actionOptions);
    return { commands: resolved.menu, title: displayTaskName(row), notice: resolved.notice };
  })();
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const displayedTasks = previewOrder
    ? previewOrder.map((id) => taskById.get(id)).filter((task): task is QueueTask => task !== undefined)
    : tasks;
  return (
    <section className="download-queue queue-table" role="table" aria-label={translate('download.queue')} onPointerMove={updateTaskDrop} onPointerUp={finishTaskDrop} onPointerCancel={cancelTaskDrag} onContextMenu={(event) => { if (event.target === event.currentTarget) event.preventDefault(); }}>
      <div className="queue-heading" role="row">
        <span role="columnheader">{!hideSelectAll && <QueueSelectAll tasks={tasks} selectedTaskIds={selectedTaskIds} onSelectionChange={updateSelectedTaskIds} />}</span>
        <span role="columnheader" />
        {([['name', 'download.sort.name'], ['source', 'ui.workspace.source'], ['state', 'ui.workspace.state'], ['progress', 'download.column.progress'], ['downloaded', 'ui.workspace.downloaded'], ['size', 'ui.workspace.total'], ['speed', 'ui.workspace.speed']] as const).map(([field, label]) => <span key={field} role="columnheader" aria-sort={sortMode?.startsWith(field + '-') ? sortMode.endsWith('asc') ? 'ascending' : 'descending' : 'none'}><button type="button" onClick={() => onColumnSort?.(field)}>{translate(label)}{sortMode?.startsWith(field + '-') && <small aria-hidden="true">{sortMode.endsWith('asc') ? '↑' : '↓'}</small>}</button></span>)}
        <span role="columnheader" className="queue-actions-heading">{translate('ui.workspace.actions')}</span>
      </div>
      {tasks.length === 0 ? <p className="queue-empty">{translate('download.empty')}</p> : displayedTasks.map((task) => {
        const isExpanded = expanded[task.id] ?? false;
        const isCompleted = task.status === 'completed';
        const completedFallback = isCompleted && task.kind !== 'folder' ? xunleiFallbackMessage(task.statusMessage) : undefined;
        const hasPersistentChildren = Boolean(task.children?.length);
        const isBtFileTree = !hasPersistentChildren && (task.kind === 'magnet' || task.kind === 'torrent') && Boolean(task.files?.length);
        const taskChildren = hasPersistentChildren || isBtFileTree ? taskFileTreeRows(task) : undefined;
        const hasChildren = Boolean(taskChildren?.length)
          && (isBtFileTree || task.kind === 'folder' || taskChildren!.length > 1 || taskChildren!.some((child) => child.kind === 'folder'))
          && (!isCompleted || (task.kind === 'folder' && hasPersistentChildren) || isBtFileTree);
        const taskName = displayTaskName(task);
        const bytes = taskTransferBytes(task);
        const deleting = deletingTaskIds.includes(task.id);
        const rowActions = resolveRowActions(task, undefined, actionOptions);
        const fileSelectionRequired = rowActions.notice === t('download.selectFilesToResume');
        const isPaused = task.status === 'paused';
        const isDownloading = task.status === 'downloading';
        const speed = !isPaused ? task.speed ?? formatSpeed(task.download_speed) : undefined;
        const eta = isDownloading ? task.eta ?? (task.eta_seconds !== undefined ? formatEta(task.eta_seconds) : undefined) : undefined;
        const hasSpeed = !isPaused && (task.speed !== undefined || task.download_speed !== undefined);
        const transferSize = task.total_length !== undefined || task.completed_length !== undefined ? transferProgress(task) : task.size;
        const subtitle = taskSubtitle(task);
        const fetchingMetadata = isFetchingTaskMetadata(task, subtitle);
        const waitingForCloudAuthorization = isWaitingForCloudAuthorization(task);
        const recoveringCloudAuthorization = isRecoveringCloudAuthorization(task);
        const peerMetric = taskPeerMetric(task);
        const completedSize = isCompleted ? completedTaskSize(task) : undefined;
        const completionTime = isCompleted ? completedAt(task.completed_at) : undefined;
        const isDragged = dragState?.movingIds.includes(task.id) ?? false;
        const dropPosition = dragState?.targetId === task.id ? (dragState.placeAfter ? ' drop-after' : ' drop-before') : '';
        return <div data-task-id={task.id} className={`task-group${isCompleted ? ' completed-task-group' : ''}${isExpanded ? ' is-expanded' : ''}${isDragged ? ' is-dragging' : ''}${dropPosition}`} key={task.id}>
          <article role="row" data-task-id={task.id} className={`task-row state-${task.status} ${isCompleted ? 'completed-task' : ''} ${hasChildren ? 'has-children' : ''} ${selectedTaskIds.includes(task.id) ? 'selected' : ''}`} aria-selected={selectedTaskIds.includes(task.id)} aria-busy={deleting} onPointerDown={(event) => beginTaskDrag(event, task)} onClick={(event) => selectTask(event, task)} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); if (!deleting) openContextMenu(task, event.clientX, event.clientY); }}>
            <span className="task-select" role="cell"><input type="checkbox" disabled={deleting} checked={selectedTaskIds.includes(task.id)} aria-label={translate('ui.workspace.selectTask', { name: taskName })} onClick={event => event.stopPropagation()} onChange={event => { updateSelectedTaskIds(event.target.checked ? [...selectedTaskIds.filter(id => id !== task.id), task.id] : selectedTaskIds.filter(id => id !== task.id)); selectionAnchor.current = task.id; }} /></span>
            <span className="expand-slot" role="cell">{hasChildren && <button className="expand-button" aria-expanded={isExpanded} title={fileSelectionRequired ? t('download.selectFilesToResume') : undefined} aria-label={t(isExpanded ? 'common.collapse' : 'common.expand', { name: taskName })} onClick={(event) => { event.stopPropagation(); setExpanded((current) => ({ ...current, [task.id]: !isExpanded })); }}><Icon name="chevronRight" size={14} /></button>}</span>
            <div className="task-name" role="cell"><span className={`kind-icon ${task.kind}`}><TaskKindIcon kind={task.kind} /></span><span className="task-copy"><button className="task-details-link" title={taskName} onClick={event => { event.stopPropagation(); const modifiers = selectionModifiers(event); if (modifiers.controlOrMeta || modifiers.shift) selectTask(event, task); else onAction({ command: 'details', targets: [{ kind: 'task', taskId: task.id }] }); }}>{taskName}</button>{hasXunleiTaskInfo(task) && <XunleiTaskInfo task={task} name={taskName} />}{isPrivateTask(task) && <Icon name="eyeOff" size={12} />}</span></div>
            <span className="task-source" role="cell" title={task.source}>{taskSourceLabel(task)}</span>
            <span className={`task-state state-${task.status}`} role="cell" title={[fileSelectionRequired && translate('download.selectFilesToResume'), subtitle, completedFallback, completionTime, task.p2p_sharing && t('download.p2pSharing'), peerMetric, eta && t('download.remaining', { eta })].filter(Boolean).join(' · ')}>{deleting ? t('download.deleting') : fileSelectionRequired ? translate('download.status.excluded') : isCompleted && task.p2p_sharing ? t('download.p2pSharing') : taskStateLabel(task)}{task.error && !waitingForCloudAuthorization && <span className="task-error-dot" aria-label={subtitle}>!</span>}</span>
            <div className="task-progress" role="cell"><div className={`progress-track${fetchingMetadata || task.status === 'processing' || task.status === 'parsing' ? ' indeterminate' : ''}`} role="progressbar" aria-label={t('download.progressNamed', { name: taskName })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={fetchingMetadata || task.status === 'processing' || task.status === 'parsing' ? undefined : isCompleted ? 100 : task.progress}><i style={{ width: `${isCompleted ? 100 : task.progress}%` }} /></div><span className="progress-number">{fetchingMetadata || task.status === 'processing' || task.status === 'parsing' ? '—' : `${isCompleted ? 100 : Math.floor(task.progress)}%`}</span></div>
            <span className="task-downloaded" role="cell">{knownBytes(bytes.downloaded, completedSize || '—')}</span>
            <span className="task-total" role="cell">{knownBytes(bytes.total, task.size?.split(' / ').at(-1) || completedSize || '—')}</span>
            <span className="task-speed" role="cell">{isDownloading && hasSpeed ? speed : '—'}</span>
            <DownloadRowActions actions={rowActions} name={taskName} disabled={deleting} onAction={onAction} onMore={anchor => openRowMenu(task, undefined, anchor)} />
          </article>
          {hasChildren && isExpanded && <div className="children queue-tree"><QueueTreeRows disabled={deleting} nodes={taskChildren!} depth={0} expanded={expanded} onToggle={(id) => setExpanded((current) => ({ ...current, [id]: !current[id] }))} onAction={onAction} onOpenMenu={openRowMenu} parentTask={task} options={actionOptions} isBtFileTree={isBtFileTree} completedRoot={isCompleted} sourceLabel={taskSourceLabel(task)} /></div>}
        </div>;
      })}
      {contextMenu && contextData && contextData.commands.length > 0 && <TaskContextMenu state={contextMenu} commands={contextData.commands} menuTitle={contextData.title} notice={contextData.notice} onClose={closeContextMenu} onAction={runAction} />}
    </section>
  );
}
