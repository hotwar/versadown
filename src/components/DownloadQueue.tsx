import { taskTransferBytes } from '../lib/taskMetrics';
import { Icon } from '../ui';
import { videoMessage } from '../lib/webVideo';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { QueueTask } from '../lib/types';
import { resolveRowActions, resolveSelectionActions, type DownloadActionRequest, type ResolvedTaskAction, type TaskActionOptions } from '../lib/taskActions';
import { DownloadRowActions } from './DownloadRowActions';
import { WorkspaceTableHeader } from './WorkspaceTableHeader';
import { formatBytes, formatEta, formatSpeed } from '../lib/downloadEvents';
import { downloadErrorMessage, isPrivateTask } from '../lib/queueTask';
import { reorderTaskIds } from '../lib/taskOrder';
import { t, useTranslation } from '../i18n';

interface DownloadQueueProps {
  tasks: readonly QueueTask[];
  sortMode?: string;
  onColumnSort?(field: QueueSortField): void;
  privacyEnabled: boolean;
  selectedTaskId: string | null;
  selectedTaskIds?: readonly string[];
  deletingTaskIds?: readonly string[];
  onSelect(id: string): void;
  onSelectionChange?(ids: readonly string[]): void;
  onAction(request: DownloadActionRequest): void;
  onReorder?(orderedTaskIds: readonly string[]): void;
  /** A manual proxy address exists in the settings, whatever the mode. */
  manualProxyAvailable?: boolean;
}

export type QueueSortField = 'name' | 'source' | 'state' | 'progress' | 'downloaded' | 'size' | 'speed';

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
  if (task.kind === 'magnet') return t('download.name.magnet');
  if (task.kind === 'torrent') return 'BT';
  if (task.kind !== 'file' && task.kind !== 'cloud') return task.kind.toUpperCase();
  try { return new URL(task.source ?? '').protocol.replace(':', '').toUpperCase(); } catch { return '—'; }
}
export function taskStateLabel(task: QueueTask): string {
  if (task.reauthorization_required || isWaitingForCloudAuthorization(task)) return t('download.action.reauthorize');
  if (isRecoveringCloudAuthorization(task)) return t('download.status.recoveringLogin');
  if (['completed', 'failed', 'queued', 'parsing', 'awaiting_user', 'draft', 'recycled'].includes(task.status)) return t(`download.state.${task.status}` as Parameters<typeof t>[0]);
  if (['paused', 'processing', 'cancelled'].includes(task.status)) return t(`download.status.${task.status}` as Parameters<typeof t>[0]);
  return t('download.status.active');
}
function knownBytes(value?: number, fallback = '—') { return value !== undefined && Number.isFinite(value) ? formatBytes(value) : fallback; }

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
  gdrive: 'cloud.provider.gdrive',
  onedrive: 'cloud.provider.onedrive',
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
  if (task.statusMessage) return downloadErrorMessage(task.statusMessage);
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

export function TaskKindIcon({ task }: { task: QueueTask }) {
  const icon = task.kind === 'magnet' ? 'magnet' : task.children?.length || ['folder', 'torrent'].includes(task.kind) ? 'folder' : 'file';
  return <Icon name={icon} size={16} />;
}

export function TaskProgress({ task, inline = false, status, extra, tooltip }: { task: QueueTask; inline?: boolean; status?: string; extra?: string; tooltip?: string }) {
  const label = status ?? taskStateLabel(task);
  const excluded = inline && task.selected === false && task.status !== 'completed';
  const indeterminate = excluded || ['processing', 'parsing', 'awaiting_user', 'draft'].includes(task.status) || isFetchingTaskMetadata(task, taskSubtitle(task));
  const percent = task.status === 'completed' ? 100 : Math.max(0, Math.min(100, Math.floor(task.progress)));
  return <div className={`task-progress-v019${inline ? ' inline' : ''} state-${task.status}`}>
    <span className={`task-state state-${task.status}`} title={tooltip ?? extra}>{label}</span>
    {!excluded && <span className={`progress-track${indeterminate ? ' indeterminate' : ''}`} role="progressbar"
      aria-label={t('download.progressNamed', { name: displayTaskName(task) })} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : percent} aria-valuetext={indeterminate ? label : undefined}>
      <i style={{ width: `${percent}%` }} />
    </span>}
    <span className="progress-number">{indeterminate ? (inline ? '–' : '') : `${percent}%`}</span>
    {extra && <span className="task-status-extra" title={extra}>{extra}</span>}
  </div>;
}

interface ContextMenuState {
  scope: { kind: 'row'; rootId: string } | { kind: 'selection'; ids: readonly string[] };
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

export function DownloadQueue({ tasks, sortMode, onColumnSort, privacyEnabled, selectedTaskId, selectedTaskIds: controlledSelectedTaskIds, deletingTaskIds = [], onSelect, onSelectionChange, onAction, onReorder, manualProxyAvailable = false }: DownloadQueueProps) {
  const { t: translate } = useTranslation();
  const [localSelectedTaskIds, setLocalSelectedTaskIds] = useState<string[]>(() => selectedTaskId ? [selectedTaskId] : []);
  const selectedTaskIds = controlledSelectedTaskIds ?? localSelectedTaskIds;
  const selectionAnchor = useRef<string | null>(selectedTaskId);
  const heldSelectionModifiers = useRef({ control: false, meta: false, shift: false });
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [dragState, setDragState] = useState<{ movingIds: string[]; targetId?: string; placeAfter?: boolean } | null>(null);
  const [previewOrder, setPreviewOrder] = useState<string[] | null>(null);
  const dragPreviewHost = useRef<HTMLDivElement>(null);
  const pendingDrag = useRef<{
    listeners: AbortController;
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
  const disposeTaskDrag = useCallback(() => {
    const pending = pendingDrag.current;
    pendingDrag.current = null;
    pending?.listeners.abort();
    pending?.preview?.remove();
  }, []);
  const clearTaskDrag = useCallback(() => {
    if (pendingDrag.current?.preview) suppressClickAfterDrag.current = true;
    disposeTaskDrag();
    setDragState(null);
    setPreviewOrder(null);
  }, [disposeTaskDrag]);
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
  useLayoutEffect(() => disposeTaskDrag, [disposeTaskDrag]);
  useLayoutEffect(() => {
    const pending = pendingDrag.current;
    if (pending && (tasks.length !== pending.order.length || tasks.some((task, index) => task.id !== pending.order[index]))) {
      clearTaskDrag();
    }
  }, [tasks, clearTaskDrag]);
  function runAction(request: DownloadActionRequest) { closeContextMenu(); onAction(request); }
  function openRowMenu(root: QueueTask, anchor: Pick<DOMRect, 'left' | 'bottom'>) {
    setContextMenu({ scope: { kind: 'row', rootId: root.id }, x: anchor.left, y: anchor.bottom + 6 });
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
    if (event.button !== 0 || event.isPrimary === false) return;
    if (pendingDrag.current) clearTaskDrag();
    suppressClickAfterDrag.current = false;
    // Modifier-clicks are selection gestures, not drag gestures. In
    // particular, suppressing the click after a drag preview would otherwise
    // make Ctrl/Shift selection appear to do nothing.
    const modifiers = selectionModifiers(event);
    if (!onReorder || modifiers.controlOrMeta || modifiers.shift || (event.target as Element).closest('button, input, textarea, select, a')) return;
    const movingIds = selectedTaskIds.includes(task.id)
      ? tasks.filter((item) => selectedTaskIds.includes(item.id)).map((item) => item.id)
      : [task.id];
    const bounds = event.currentTarget.getBoundingClientRect();
    const listeners = new AbortController();
    pendingDrag.current = {
      listeners,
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
    const options = { capture: true, signal: listeners.signal };
    const pointerId = event.pointerId;
    const complete = (release: MouseEvent) => {
      const pending = pendingDrag.current;
      if (!pending || release.button !== 0) return;
      const order = pending.previewOrder;
      const inQueue = order && pending.source.closest('.download-queue')
        ?.contains(document.elementFromPoint(release.clientX, release.clientY));
      clearTaskDrag();
      if (order && inQueue) onReorder(order);
    };
    const cancelPointer = (pointer: PointerEvent) => {
      if (pointer.pointerId === pointerId) clearTaskDrag();
    };
    // Reordering can move the pressed row to a different position in the DOM.
    // Listen for release independently of that row and of pointer capture.
    window.addEventListener('pointermove', updateTaskDrop, options);
    window.addEventListener('pointerup', release => { if (release.pointerId === pointerId) complete(release); }, options);
    window.addEventListener('pointercancel', cancelPointer, options);
    window.addEventListener('lostpointercapture', cancelPointer, options);
    if (!event.pointerType || event.pointerType === 'mouse') window.addEventListener('mouseup', complete, options);
    // Window deactivation cancels the drag; moving focus from another control does not.
    window.addEventListener('blur', clearTaskDrag, { signal: listeners.signal });
    window.addEventListener('keydown', key => { if (key.key === 'Escape') clearTaskDrag(); }, options);
    document.documentElement.addEventListener('pointerleave', cancelPointer, { signal: listeners.signal });
    document.addEventListener('visibilitychange', () => { if (document.hidden) clearTaskDrag(); }, options);
  }
  function startTaskDragPreview(pending: NonNullable<typeof pendingDrag.current>) {
    const host = dragPreviewHost.current;
    if (pending.preview || !host) return;
    const bounds = pending.source.getBoundingClientRect();
    const preview = document.createElement('div');
    preview.className = 'task-drag-preview queue-table';
    preview.inert = true;
    preview.setAttribute('aria-hidden', 'true');
    preview.style.width = `${bounds.width}px`;
    preview.style.height = `${bounds.height}px`;
    const columns = getComputedStyle(pending.source).getPropertyValue('--vd-workspace-table-columns');
    preview.style.setProperty('--vd-workspace-table-columns', columns);
    const row = pending.source.cloneNode(true) as HTMLElement;
    row.classList.add('selected');
    preview.append(row);
    host.replaceChildren(preview);
    pending.preview = preview;
    setDragState({ movingIds: pending.movingIds });
  }
  function updateTaskDrop(event: PointerEvent) {
    const pending = pendingDrag.current;
    if (!pending || pending.pointerId !== event.pointerId) return;
    if (!(event.buttons & 1)) {
      clearTaskDrag();
      return;
    }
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
    setDragState(next);
    const nextOrder = reorderTaskIds(pending.order, pending.movingIds, targetId, next.placeAfter);
    if (nextOrder.every((id, index) => id === pending.previewOrder?.[index])) return;
    pending.previewOrder = nextOrder;
    setPreviewOrder(nextOrder);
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
    const resolved = resolveRowActions(root, undefined, actionOptions);
    return { commands: resolved.menu, title: displayTaskName(root), notice: resolved.notice };
  })();
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const displayedTasks = previewOrder
    ? previewOrder.map((id) => taskById.get(id)).filter((task): task is QueueTask => task !== undefined)
    : tasks;
  return (
    <section className="download-queue queue-table" role="table" aria-label={translate('download.queue')} onDragStart={event => event.preventDefault()} onContextMenu={(event) => { if (event.target === event.currentTarget) event.preventDefault(); }}>
      <WorkspaceTableHeader className="queue-heading" storageId="downloads" tableRow
        columns={([
          ['name', 'download.sort.name'], ['size', 'download.sort.size'], ['state', 'ui.workspace.state'],
        ] as const).map(([field, key]) => {
          const label = translate(key);
          return {
            id: field, label,
            sort: sortMode?.startsWith(field + '-') ? sortMode.endsWith('asc') ? 'ascending' : 'descending' : 'none',
            content: <button type="button" onClick={() => onColumnSort?.(field)}>{label}</button>,
          };
        })} />
      {displayedTasks.length === 0 ? <p className="queue-empty">{translate('download.empty')}</p> : displayedTasks.map(task => {
        const name = displayTaskName(task);
        const bytes = taskTransferBytes(task);
        const deleting = deletingTaskIds.includes(task.id);
        const actions = resolveRowActions(task, undefined, actionOptions);
        const selected = selectedTaskIds.includes(task.id);
        const status = deleting ? translate('download.deleting') : actions.notice === translate('download.selectFilesToResume') ? translate('download.status.excluded') : undefined;
        const subtitle = taskSubtitle(task);
        const gettingMetadata = isFetchingTaskMetadata(task, subtitle);
        const feedback = task.error || task.statusMessage || gettingMetadata ? subtitle : undefined;
        const speed = task.status === 'downloading' && !gettingMetadata && (task.download_speed !== undefined || task.speed)
          ? task.speed ?? formatSpeed(task.download_speed) : undefined;
        const extra = speed ?? feedback;
        const eta = task.status === 'downloading' ? task.eta ?? (task.eta_seconds !== undefined ? formatEta(task.eta_seconds) : undefined) : undefined;
        const tooltip = [feedback ?? speed, actions.notice, eta && translate('download.remaining', { eta }),
          task.status === 'completed' && completedAt(task.completed_at), task.p2p_sharing && translate('download.p2pSharing')].filter(Boolean).join(' · ');
        const dropPosition = dragState?.targetId === task.id ? (dragState.placeAfter ? ' drop-after' : ' drop-before') : '';
        return <div data-task-id={task.id} className={`task-group${dragState?.movingIds.includes(task.id) ? ' is-dragging' : ''}${dropPosition}`} key={task.id}>
          <article role="row" tabIndex={0} data-task-id={task.id} data-private={isPrivateTask(task) || undefined}
            className={`task-row state-${task.status}${selected ? ' selected' : ''}`} aria-selected={selected} aria-busy={deleting}
            onPointerDown={event => beginTaskDrag(event, task)}
            onClick={event => { if (!deleting) selectTask(event, task); }}
            onKeyDown={event => {
              if (event.target !== event.currentTarget || deleting || !['Enter', ' '].includes(event.key)) return;
              event.preventDefault();
              if (event.key === 'Enter') onAction({ command: 'details', targets: [{ kind: 'task', taskId: task.id }] });
              else updateSelectedTaskIds(selected ? selectedTaskIds.filter(id => id !== task.id) : [...selectedTaskIds, task.id]);
            }}
            onContextMenu={event => { event.preventDefault(); event.stopPropagation(); if (!deleting) openContextMenu(task, event.clientX, event.clientY); }}>
            <div className="task-name" role="cell">
              <span className="kind-icon"><TaskKindIcon task={task} /></span>
              <button type="button" className="task-details-link" title={name} disabled={deleting} onClick={event => {
                event.stopPropagation();
                const modifiers = selectionModifiers(event);
                if (modifiers.controlOrMeta || modifiers.shift) selectTask(event, task);
                else onAction({ command: 'details', targets: [{ kind: 'task', taskId: task.id }] });
              }}>{name}</button>
              {isPrivateTask(task) && <span className="task-private-eye" title={translate('details.private')}><Icon name="eyeOff" size={12} /></span>}
            </div>
            <div className="task-size-cell" role="cell">
              <span className="task-size-value">{bytes.downloaded !== undefined && bytes.total !== undefined
                ? `${knownBytes(bytes.downloaded)} / ${knownBytes(bytes.total)}` : knownBytes(bytes.total, task.size ?? '–')}</span>
              <DownloadRowActions actions={actions} name={name} disabled={deleting} onAction={onAction} onMore={anchor => openRowMenu(task, anchor)} />
            </div>
            <div className="task-status-cell" role="cell"><TaskProgress task={task} status={status} extra={extra} tooltip={tooltip || undefined} /></div>
          </article>
        </div>;
      })}
      {contextMenu && contextData && contextData.commands.length > 0 && <TaskContextMenu state={contextMenu} commands={contextData.commands} menuTitle={contextData.title} notice={contextData.notice} onClose={closeContextMenu} onAction={runAction} />}
      {createPortal(<div ref={dragPreviewHost} className="task-drag-layer" aria-hidden="true" />, document.body)}
    </section>
  );
}
