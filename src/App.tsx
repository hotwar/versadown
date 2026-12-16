import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { displayTaskName, DownloadQueue, taskSourceLabel, type QueueSortField } from './components/DownloadQueue';
import { NewDownloadDialog } from './components/NewDownloadDialog';
import { effectiveDownloadDirectory, settingsWithRememberedDirectory } from './lib/downloadDirectory';
import { selectedResourceIds, type DraftSubmissionFailure, type DownloadDraftItem } from './components/useDownloadDraftBatch';
import { ParseConfirmDialog } from './components/ParseConfirmDialog';
import { browserShareCaptureMessage, captureSignalKind, openBrowserShare, reopenBrowserShare, subscribeBrowserShareCapture, subscribeBrowserShareClosed, type BrowserShareSignal } from './lib/browserShare';
import { DuplicateDownloadDialog } from './components/DuplicateDownloadDialog';
import { RemoveTaskDialog } from './components/RemoveTaskDialog';
import { TaskDetailsDialog } from './components/TaskDetailsDialog';
import type { CloudManagerClient } from './components/CloudManager';
import { CloudWorkspace, type CloudWorkspacePage } from './components/CloudWorkspace';
import { CloudNavigation } from './components/CloudNavigation';
import { NavDisclosure } from './components/NavDisclosure';
import { mergeSettingsPatch, type SettingsPatch } from './components/settings/useSettingsDraft';
import { SettingsPanel } from './components/SettingsPanel';
import { AboutPanel, type AppUpdateCheckStatus } from './components/AboutPanel';
import { StartupNotice } from './components/StartupNotice';
import { controlDownloadFiles, checkForAppUpdate, configurePrivacyDownload, confirmCloudShareDownload, confirmDownload, submitVideoFormats, defaultSettings, deleteTasks, discardPreparedDownload, getDownloadEngineState, getPrivacyTaskVisibility, getSettings, isTauriRuntime, listAiModels, listPersistedTasks, lockPrivacyTasks, openExternalUrl, openTaskDirectory, openTaskFile, parseDownload, playTaskVideos, resolveDuplicateDownload, retryDownloadEngine, retryTaskWithNetwork, runTaskAction, scanDownloadInputs, setTaskPrivacy, syncMainWindowIcon, takeExternalLinks, unlockPrivacyTasks, updateAiSettings, updateSettings } from './lib/api';
import * as cloudApi from './lib/cloudApi';
import { configureAgentAccess, listStandardDownloadDirectories } from './lib/api';
import type { AgentAccessSettings } from './lib/types';
import { createTaskUpdateMerger, subscribeToDownloadEvents, type TaskSnapshotScope } from './lib/downloadEvents';
import { downloadErrorMessage, isPrivateTask, normalizeQueueTask, normalizeQueueTasks } from './lib/queueTask';
import { sendDownloadNotification, shouldNotifyTask } from './lib/downloadNotifications';
import { AiSettingsInput, AppSettings, AppUpdate, DownloadEngineState, DuplicateDownload, ParseResult, PrivacyTaskVisibility, QueueTask, QueueTaskInput, TaskActionResult, TaskCommand, TaskNetwork, VideoPreview } from './lib/types';
import { hasManualProxy } from './lib/proxyMode';
import { isCloudSourceTask } from './lib/taskNetwork';
import { managerViewFromLauncherPayload, ManagerView } from './lib/managerNavigation';
import { startNativeMenuLabelSync } from './lib/nativeMenuLabels';
import darkMintIcon from './assets/launcher/dark_mint.svg';
import mintWhiteIcon from './assets/launcher/mint_white.svg';
import { getResolvedTheme, getResolvedThemeId, subscribeTheme } from './lib/theme';
import type { CloudAuthorization, CloudSessionPersistenceWarning, ProviderDescriptor } from './lib/cloudTypes';
import { cloudProviderLabel } from './i18n/cloudProviderLabel';
import { installWindowResizePerformanceMode } from './lib/windowResizePerformance';
import { connectWindowInteraction, createWindowInteraction, supportsNativeWindowDrag, type WindowInteractionSnapshot } from './lib/windowInteraction';
import { applyStoredTaskOrder, mergeVisibleTaskOrder } from './lib/taskOrder';
import { applyMainWindowDpiSizing, installMainWindowFrame } from './lib/mainWindow';
import { taskTransferBytes } from './lib/taskMetrics';
import { taskFileResourcePath } from './lib/taskFileTree';
import { settleTaskOperations } from './lib/taskBatch';
import { refreshActionRequest, resolveSelectionToolbarActions, type DownloadActionRequest } from './lib/taskActions';
import { t, useTranslation } from './i18n';
import { BrandWordmark } from './ui/BrandMark';
import { Dialog, GlassActionButton, Icon, StatusRegion, TooltipProvider, useFeedback } from './ui';
import { version } from '../src-tauri/tauri.conf.json';
import type { CloudHit, SearchDrive } from './lib/cloudSearch';
import { TaskSearchDialog } from './components/TaskSearchDialog';
import { GettingStarted, guideDismissedKey, type DownloadGuide, type GuideTopic } from './components/GettingStarted';
import { CloudAuthorizationDialog } from './components/CloudAuthorizationDialog';
import type { CloudAccount, CloudProvider } from './lib/cloudTypes';

type TaskListTab = 'all' | 'active' | 'completed' | 'failed';
type TaskSortMode = 'manual' | 'default-all' | 'created-desc' | 'created-asc' | 'finished-desc' | 'finished-asc' | 'progress-asc' | 'progress-desc' | 'name-asc' | 'name-desc' | 'size-asc' | 'size-desc' | 'source-asc' | 'source-desc' | 'state-asc' | 'state-desc' | 'downloaded-asc' | 'downloaded-desc' | 'speed-asc' | 'speed-desc';
type HeaderPanelMode = 'search' | 'drive-search' | null;
type PrivacyTaskFilter = 'all' | 'private' | 'ordinary';

const initialTaskSorts: Record<TaskListTab, TaskSortMode> = {
  all: 'default-all',
  active: 'created-desc',
  completed: 'finished-desc',
  failed: 'finished-desc',
};
const initialTaskOrders: Record<TaskListTab, string[]> = { all: [], active: [], completed: [], failed: [] };

interface TaskOrderPreferences {
  sorts: Record<TaskListTab, TaskSortMode>;
  orders: Record<TaskListTab, string[]>;
}

function taskSizeBytes(task: QueueTask): number | undefined { return taskTransferBytes(task).total; }

function sortTasks(tasks: readonly QueueTask[], mode: TaskSortMode): QueueTask[] {
  if (mode === 'manual') return [...tasks];
  if (mode === 'default-all') return [
    ...sortTasks(tasks.filter((task) => isActiveDownloadTask(task.status)), 'created-desc'),
    ...sortTasks(tasks.filter((task) => !isActiveDownloadTask(task.status)), 'created-desc'),
  ];
  const [field, direction] = mode.split('-') as ['created' | 'finished' | 'progress' | 'name' | 'size' | 'source' | 'state' | 'downloaded' | 'speed', 'asc' | 'desc'];
  return tasks.map((task, index) => ({ task, index })).sort((left, right) => {
    let comparison = 0;
    if (field === 'source' || field === 'state') {
      comparison = (field === 'source' ? taskSourceLabel(left.task) : left.task.status).localeCompare(field === 'source' ? taskSourceLabel(right.task) : right.task.status);
    } else if (field === 'name') {
      comparison = displayTaskName(left.task).localeCompare(displayTaskName(right.task), 'zh-CN', { numeric: true, sensitivity: 'base' });
    } else {
      const leftValue = field === 'created' ? left.task.created_at || left.task.updated_at || undefined
        : field === 'finished' ? left.task.status === 'failed'
          ? left.task.updated_at || left.task.created_at || undefined
          : left.task.completed_at || left.task.updated_at || left.task.created_at || undefined
        : field === 'progress' ? left.task.progress
          : field === 'downloaded' ? taskTransferBytes(left.task).downloaded : field === 'speed' ? left.task.download_speed : taskSizeBytes(left.task);
      const rightValue = field === 'created' ? right.task.created_at || right.task.updated_at || undefined
        : field === 'finished' ? right.task.status === 'failed'
          ? right.task.updated_at || right.task.created_at || undefined
          : right.task.completed_at || right.task.updated_at || right.task.created_at || undefined
        : field === 'progress' ? right.task.progress
          : field === 'downloaded' ? taskTransferBytes(right.task).downloaded : field === 'speed' ? right.task.download_speed : taskSizeBytes(right.task);
      if (leftValue === undefined || rightValue === undefined) {
        if (leftValue === undefined && rightValue !== undefined) return 1;
        if (leftValue !== undefined && rightValue === undefined) return -1;
      } else {
        comparison = leftValue - rightValue;
      }
    }
    if (comparison === 0) return left.index - right.index;
    return direction === 'asc' ? comparison : -comparison;
  }).map(({ task }) => task);
}

function prioritizeNewActiveTasks(tasks: readonly QueueTask[], newTaskIds: readonly string[]): QueueTask[] {
  if (!newTaskIds.length) return [...tasks];
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const prioritizedIds = new Set(newTaskIds.filter((id) => {
    const task = byId.get(id);
    return task && isActiveDownloadTask(task.status);
  }));
  return [
    ...newTaskIds.flatMap((id) => {
      const task = byId.get(id);
      return task && prioritizedIds.has(id) ? [task] : [];
    }),
    ...tasks.filter((task) => !prioritizedIds.has(task.id)),
  ];
}

type TranslationKey = Parameters<typeof t>[0];
type TaskSortGroup = { labelKey: TranslationKey; options: ReadonlyArray<{ mode: TaskSortMode; labelKey: TranslationKey; ariaKey: TranslationKey }> };
const taskSortGroups: ReadonlyArray<TaskSortGroup> = [
  { labelKey: 'download.sort.createdAt', options: [
    { mode: 'created-desc', labelKey: 'download.sort.newest', ariaKey: 'download.sort.createdNewest' },
    { mode: 'created-asc', labelKey: 'download.sort.oldest', ariaKey: 'download.sort.createdOldest' },
  ] },
  { labelKey: 'download.sort.progress', options: [
    { mode: 'progress-asc', labelKey: 'download.sort.lowToHigh', ariaKey: 'download.sort.progressLowToHigh' },
    { mode: 'progress-desc', labelKey: 'download.sort.highToLow', ariaKey: 'download.sort.progressHighToLow' },
  ] },
  { labelKey: 'download.sort.fileName', options: [
    { mode: 'name-asc', labelKey: 'download.sort.aToZ', ariaKey: 'download.sort.fileNameAToZ' },
    { mode: 'name-desc', labelKey: 'download.sort.zToA', ariaKey: 'download.sort.fileNameZToA' },
  ] },
  { labelKey: 'download.sort.fileSize', options: [
    { mode: 'size-asc', labelKey: 'download.sort.smallToLarge', ariaKey: 'download.sort.fileSizeSmallToLarge' },
    { mode: 'size-desc', labelKey: 'download.sort.largeToSmall', ariaKey: 'download.sort.fileSizeLargeToSmall' },
  ] },
];
const privacyTaskFilterOptions: ReadonlyArray<{ value: Exclude<PrivacyTaskFilter, 'all'>; labelKey: TranslationKey }> = [
  { value: 'private', labelKey: 'download.filter.private' },
  { value: 'ordinary', labelKey: 'download.filter.ordinary' },
];

function PrivacyLockIcon({ unlocked }: { unlocked: boolean }) {
  return <Icon name={unlocked ? 'eye' : 'eyeOff'} size={18} />;
}

function TaskSortControl({ tab, value, onChange, privacyFilter, onPrivacyFilterChange, showPrivacyFilter }: { tab: TaskListTab; value: TaskSortMode; onChange(mode: TaskSortMode): void; privacyFilter: PrivacyTaskFilter; onPrivacyFilterChange(filter: PrivacyTaskFilter): void; showPrivacyFilter: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const availableSortGroups: ReadonlyArray<TaskSortGroup> = tab === 'all'
    ? [{ labelKey: 'download.sort.default', options: [{ mode: 'default-all' as const, labelKey: 'download.sort.activeFirst', ariaKey: 'download.sort.defaultActiveFirst' }] }, ...taskSortGroups]
    : tab === 'completed' || tab === 'failed'
      ? [{ labelKey: 'download.sort.finishedAt', options: [
        { mode: 'finished-desc' as const, labelKey: 'download.sort.newest', ariaKey: 'download.sort.finishedNewest' },
        { mode: 'finished-asc' as const, labelKey: 'download.sort.oldest', ariaKey: 'download.sort.finishedOldest' },
      ] }, ...taskSortGroups]
      : taskSortGroups;
  useEffect(() => {
    if (!open) return;
    const closeFromOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeFromKeyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', closeFromOutside);
    document.addEventListener('keydown', closeFromKeyboard);
    return () => {
      document.removeEventListener('pointerdown', closeFromOutside);
      document.removeEventListener('keydown', closeFromKeyboard);
    };
  }, [open]);
  return <div className="task-sort-control" ref={rootRef}>
    <button type="button" className="task-sort-trigger" aria-label={t('download.sort.tasks')} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
      <Icon name="sort" size={16} />
    </button>
    {open && <div className="task-sort-menu" role="menu" aria-label={t('download.sort.menu')}>
      {availableSortGroups.map((group) => <section key={group.labelKey}><p>{t(group.labelKey)}</p><div>{group.options.map((option) => <button type="button" key={option.mode} role="menuitemradio" aria-checked={value === option.mode} aria-label={t(option.ariaKey)} className={value === option.mode ? 'selected' : ''} onClick={() => { onChange(option.mode); setOpen(false); }}>{t(option.labelKey)}</button>)}</div></section>)}
      {showPrivacyFilter && <section><p>{t('download.filter.title')}</p><div>{privacyTaskFilterOptions.map((option) => {
        const checked = privacyFilter === 'all' || privacyFilter === option.value;
        const onlySelected = privacyFilter === option.value;
        return <button type="button" key={option.value} role="menuitemcheckbox" aria-checked={checked} aria-disabled={onlySelected} title={onlySelected ? t('download.filter.atLeastOne') : undefined} className={checked ? 'selected' : ''} onClick={() => {
          if (onlySelected) return;
          onPrivacyFilterChange(privacyFilter === 'all' ? (option.value === 'private' ? 'ordinary' : 'private') : 'all');
        }}>{t(option.labelKey)}</button>;
      })}</div></section>}
    </div>}
  </div>;
}

const hiddenTaskStatuses = new Set<QueueTask['status']>(['recycled']);
const completedOrFailedStatuses = new Set<QueueTask['status']>(['completed', 'failed', 'cancelled']);

function isActiveDownloadTask(status: QueueTask['status']) {
  return !hiddenTaskStatuses.has(status) && !completedOrFailedStatuses.has(status);
}

const cloudClient: CloudManagerClient = cloudApi;

function droppedTorrentPaths(paths: readonly string[]): string[] {
  return paths.filter((path) => path.trim().toLocaleLowerCase().endsWith('.torrent'));
}

function dropPositionHitsElement(position: { toLogical(scaleFactor: number): { x: number; y: number } }, scaleFactor: number, element: HTMLElement | null): boolean {
  if (!element) return false;
  const point = position.toLogical(scaleFactor);
  const bounds = element.getBoundingClientRect();
  return point.x >= bounds.left && point.x <= bounds.right && point.y >= bounds.top && point.y <= bounds.bottom;
}

function taskTabForSearchResult(task: QueueTask): TaskListTab {
  if (task.status === 'completed') return 'completed';
  if (task.status === 'failed') return 'failed';
  if (task.status === 'cancelled') return 'all';
  return 'active';
}

function searchTaskMatches(task: QueueTask, keyword: string): boolean {
  const normalizedKeyword = keyword.trim().toLocaleLowerCase();
  if (!normalizedKeyword || task.status === 'recycled') return false;
  return [displayTaskName(task), task.source, task.error].some((value) => value?.toLocaleLowerCase().includes(normalizedKeyword));
}

function isQueueTask(value: unknown): value is QueueTask {
  if (typeof value !== 'object' || value === null) return false;
  const task = value as Partial<QueueTask>;
  return typeof task.id === 'string' && typeof task.name === 'string' && typeof task.status === 'string' && typeof task.progress === 'number';
}

function findQueueTask(tasks: readonly QueueTask[], id: string): QueueTask | undefined {
  for (const task of tasks) {
    if (task.id === id) return task;
    const child = task.children && findQueueTask(task.children, id);
    if (child) return child;
  }
  return undefined;
}

function formatSpeed(bytes: number): string {
  const units = ['B/s', 'KB/s', 'MB/s', 'GB/s', 'TB/s'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return unit === 0 ? `${Math.round(value)} ${units[unit]}` : `${value.toFixed(1)} ${units[unit]}`;
}

async function runWindowAction(action: 'minimize' | 'maximize' | 'hide') {
  if (!isTauriRuntime()) return;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const window = getCurrentWindow();
    if (action === 'minimize') await window.minimize();
    if (action === 'maximize') await window.toggleMaximize();
    // The native side hides the window and keeps the tray menu label in sync.
    if (action === 'hide') await invoke('hide_manager_window');
  } catch {
    // Window chrome is inert in browser previews and during shutdown.
  }
}

async function browseDownloadDirectory(currentDirectory: string): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const selected = await open({ directory: true, multiple: false, defaultPath: currentDirectory || undefined, title: t('settings.directory.choose') });
  return typeof selected === 'string' ? selected : null;
}

async function browseVideoCookieFile(currentFile: string): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const selected = await open({
    directory: false,
    multiple: false,
    defaultPath: currentFile || undefined,
    title: t('settings.videoCookies.choose'),
    filters: [
      { name: t('settings.videoCookies.textFiles'), extensions: ['txt'] },
      { name: t('settings.videoCookies.allFiles'), extensions: ['*'] }
    ]
  });
  return typeof selected === 'string' ? selected : null;
}

export function App() {
  const { t } = useTranslation();
  const [tasks, setTasks] = useState<QueueTask[]>([]);
  const [newActiveTaskIds, setNewActiveTaskIds] = useState<string[]>([]);
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const selectedTaskId = selectedTaskIds.at(-1) ?? null;
  const setSelectedTaskId = (id: string | null) => setSelectedTaskIds(id ? [id] : []);
  const [confirmation, setConfirmation] = useState<ParseResult | null>(null);
  const [duplicateQueue, setDuplicateQueue] = useState<DuplicateDownload[]>([]);
  const [resolvingDuplicateId, setResolvingDuplicateId] = useState<string | null>(null);
  const [duplicateError, setDuplicateError] = useState<string | undefined>();
  const [view, setView] = useState<ManagerView | 'about'>('downloads');
  const [cloudPage, setCloudPage] = useState<CloudWorkspacePage>('management');
  const [authorizedCloudProviders, setAuthorizedCloudProviders] = useState<readonly ProviderDescriptor[]>([]);
  const [downloadTab, setDownloadTab] = useState<TaskListTab>('all');
  const [taskOrderPreferences, setTaskOrderPreferences] = useState<TaskOrderPreferences>(() => ({
    sorts: { ...initialTaskSorts }, orders: { ...initialTaskOrders },
  }));
  const taskSorts = taskOrderPreferences.sorts;
  const taskOrders = taskOrderPreferences.orders;
  const [searchDrives, setSearchDrives] = useState<readonly SearchDrive[]>([]);
  const [searchLocation, setSearchLocation] = useState<CloudHit | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [headerPanel, setHeaderPanel] = useState<HeaderPanelMode>(null);
  const [settings, setSettings] = useState<AppSettings>(defaultSettings);
  const [standardDirectories, setStandardDirectories] = useState<Awaited<ReturnType<typeof listStandardDownloadDirectories>>>([]);
  const directoryOptions = [
    ...standardDirectories.map(({ kind, path }) => ({ label: t(`ui.directory.${kind}`), value: path })),
    { label: t('ui.settings.defaultDirectory'), value: settings.downloadDirectory.trim() },
    { label: t('ui.settings.lastDirectory'), value: settings.lastDownloadDirectory?.trim() ?? '' },
  ].filter(({ value }) => value);
  const [appUpdate, setAppUpdate] = useState<AppUpdate | null>(null);
  const [appUpdateStatus, setAppUpdateStatus] = useState<AppUpdateCheckStatus>('idle');
  const [openUpdateFailed, setOpenUpdateFailed] = useState(false);
  const updateChecksActive = useRef(false);
  const [privacyVisibility, setPrivacyVisibility] = useState<PrivacyTaskVisibility>({ enabled: false, unlocked: false });
  const [privacyTaskFilter, setPrivacyTaskFilter] = useState<PrivacyTaskFilter>('all');
  const [privacyUnlockOpen, setPrivacyUnlockOpen] = useState(false);
  const [privacyUnlockError, setPrivacyUnlockError] = useState<string | null>(null);
  const [privacyUnlocking, setPrivacyUnlocking] = useState(false);
  const [newDownloadOpen, setNewDownloadOpen] = useState(false);
  const [newDownloadInput, setDownloadInput] = useState('');
  const [inputRequestId, setInputRequestId] = useState(0);
  const [preparedVideos, setPreparedVideos] = useState<VideoPreview[]>();
  const setNewDownloadInput = (input: string) => {
    setDownloadInput(input);
    setInputRequestId(id => id + 1);
    setPreparedVideos(undefined);
  };
  const [detailsTaskId, setDetailsTaskId] = useState<string | null>(null);
  const [pendingPurgeTaskIds, setPendingPurgeTaskIds] = useState<string[] | null>(null);
  const [browserShareSignals, setBrowserShareSignals] = useState<BrowserShareSignal[]>([]);
  const browserShareSignalId = useRef(0);
  const pendingBrowserDirectories = useRef(new Map<string, string | undefined>());
  const downloadFeedback = useFeedback(), aboutFeedback = useFeedback();
  const pageNotice = view === 'about' ? aboutFeedback : downloadFeedback;
  const notice = pageNotice.feedback;
  const [headerFeedbackHost, setHeaderFeedbackHost] = useState<HTMLDivElement | null>(null);
  const setNotice = (next: { kind: 'success' | 'error' | 'working' | 'info'; message: string }) => { downloadFeedback.publish(next.message, next.kind); };
  const [settingsCategory, setSettingsCategory] = useState<'general' | 'transfer' | 'network' | 'advanced'>('general');
  const [settingsExpanded, setSettingsExpanded] = useState(false);
  const [autoGuide, setAutoGuide] = useState(() => {
    try { return window.localStorage.getItem(guideDismissedKey) !== 'true'; } catch { return true; }
  });
  const [guideOpen, setGuideOpen] = useState(autoGuide);
  const [composerGuide, setComposerGuide] = useState<DownloadGuide>();
  const [authorizationDescriptor, setAuthorizationDescriptor] = useState<ProviderDescriptor | null>(null);
  const authorizationRequest = useRef<{ resolve(): void; reject(error: Error): void } | null>(null);
  const [authorizedAccount, setAuthorizedAccount] = useState<CloudAccount | null>(null);
  function dismissGuide() {
    setGuideOpen(false);
    setComposerGuide(undefined);
    setAutoGuide(false);
    try { window.localStorage.setItem(guideDismissedKey, 'true'); } catch { /* session still works */ }
  }

  function startGuide(topic: GuideTopic) {
    setGuideOpen(false);
    switch (topic) {
      case 'direct':
      case 'share':
      case 'video':
        setComposerGuide(topic);
        setNewDownloadOpen(true);
        break;
      case 'manage':
      case 'cloud':
        setCloudPage('management');
        setView('cloud');
        break;
      case 'tasks':
        setView('downloads');
        break;
      case 'search':
        // Keep a returning drive search, but never reuse a local task query.
        if (!searchLocation) setSearchInput('');
        setHeaderPanel('drive-search');
        break;
    }
  }

  useEffect(() => {
    if (newDownloadOpen || headerPanel) setGuideOpen(false);
  }, [newDownloadOpen, headerPanel]);

  async function authorizeDraftProvider(provider: CloudProvider): Promise<void> {
    const descriptor = (await cloudApi.getCloudProviderCatalog()).find(item => item.provider === provider && item.account);
    if (!descriptor) throw new Error(t('ui.workspace.authorizationUnavailable'));
    return new Promise<void>((resolve, reject) => { authorizationRequest.current = { resolve, reject }; setAuthorizationDescriptor(descriptor); });
  }
  function closeDraftAuthorization(account?: CloudAccount) {
    const request = authorizationRequest.current;
    authorizationRequest.current = null;
    setAuthorizationDescriptor(null);
    if (account) { setAuthorizedAccount(account); request?.resolve(); }
    else request?.reject(new Error(t('ui.workspace.authorizationCancelled')));
  }
  useEffect(() => () => { authorizationRequest.current?.reject(new Error('Authorization interrupted')); }, []);
  useEffect(() => {
    const shortcuts = (event: KeyboardEvent) => {
      if (event.isComposing || event.altKey || !(event.metaKey || event.ctrlKey) || document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]')) return;
      if (event.key.toLowerCase() === 'n') { event.preventDefault(); setNewDownloadOpen(true); }
      if (event.key.toLowerCase() === 'k') { event.preventDefault(); setHeaderPanel('search'); }
    };
    window.addEventListener('keydown', shortcuts);
    return () => window.removeEventListener('keydown', shortcuts);
  }, []);
  const [sessionPersistenceWarning, setSessionPersistenceWarning] = useState<CloudSessionPersistenceWarning | null>(null);
  const [taskReauthorization, setTaskReauthorization] = useState<CloudAuthorization | null>(null);
  const taskAuthorizationActive = useRef(false);
  const taskAuthorizationGeneration = useRef(0);
  useEffect(() => () => { taskAuthorizationActive.current = false; taskAuthorizationGeneration.current += 1; }, []);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const resolvedTheme = useSyncExternalStore(subscribeTheme, getResolvedTheme, getResolvedTheme);
  const resolvedThemeId = useSyncExternalStore(subscribeTheme, getResolvedThemeId, getResolvedThemeId);
  useEffect(() => {
    // Tauri's regular set_icon call only controls Windows' small title-bar
    // icon.  Keep the native taskbar icon in step with the concrete palette.
    void syncMainWindowIcon(resolvedThemeId).catch(() => undefined);
  }, [resolvedThemeId]);
  // The tray menu is drawn natively: hand it the localized text now and after each language change.
  useEffect(() => startNativeMenuLabelSync(), []);
  const nativeWindowsFrame = isTauriRuntime() && navigator.platform.startsWith('Win');
  useEffect(() => {
    if (isTauriRuntime() && !nativeWindowsFrame) return installMainWindowFrame(getCurrentWindow());
  }, [nativeWindowsFrame]);
  useEffect(() => {
    if (!isTauriRuntime()) return;
    const mainWindow = getCurrentWindow();
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const synchronize = (nativeScaleFactor = 1) => {
      void applyMainWindowDpiSizing(mainWindow, nativeScaleFactor).catch(() => undefined);
    };

    void mainWindow.scaleFactor()
      .then((scaleFactor) => { if (!disposed) synchronize(scaleFactor); })
      .catch(() => { if (!disposed) synchronize(); });
    mainWindow.onScaleChanged(({ payload }) => {
      if (!disposed) synchronize(payload.scaleFactor);
    }).then((stop) => { if (disposed) stop(); else unlisten = stop; }).catch(() => undefined);

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  const privacyVisibleTasks = useMemo(() => tasks.filter((task) => privacyVisibility.unlocked || !isPrivateTask(task)), [privacyVisibility.unlocked, tasks]);
  const filteredPrivacyTasks = useMemo(() => privacyVisibleTasks.filter((task) => {
    if (privacyTaskFilter === 'all') return true;
    return privacyTaskFilter === 'private' ? isPrivateTask(task) : !isPrivateTask(task);
  }), [privacyTaskFilter, privacyVisibleTasks]);
  const allTasks = useMemo(() => filteredPrivacyTasks.filter((task) => !hiddenTaskStatuses.has(task.status)), [filteredPrivacyTasks]);
  const activeTasks = useMemo(() => allTasks.filter((task) => isActiveDownloadTask(task.status)), [allTasks]);
  const completedTasks = useMemo(() => allTasks.filter((task) => task.status === 'completed'), [allTasks]);
  const failedTasks = useMemo(() => allTasks.filter((task) => task.status === 'failed'), [allTasks]);
  const taskSearchResults = useMemo(() => headerPanel !== null && searchInput.trim()
    ? filteredPrivacyTasks.filter((task) => searchTaskMatches(task, searchInput))
    : [], [filteredPrivacyTasks, headerPanel, searchInput]);
  const unsortedVisibleTasks = downloadTab === 'all' ? allTasks
    : downloadTab === 'active' ? activeTasks
      : downloadTab === 'completed' ? completedTasks
        : failedTasks;
  const visibleTasks = useMemo(() => {
    const sorted = (taskSorts[downloadTab] === 'manual' || taskSorts[downloadTab].startsWith('speed-'))
      ? applyStoredTaskOrder(unsortedVisibleTasks, taskOrders[downloadTab])
      : sortTasks(unsortedVisibleTasks, taskSorts[downloadTab]);
    const mode = taskSorts[downloadTab];
    return mode === 'default-all' || mode === 'created-desc' ? prioritizeNewActiveTasks(sorted, newActiveTaskIds) : sorted;
  }, [downloadTab, newActiveTaskIds, taskOrders, taskSorts, unsortedVisibleTasks]);
  const detailsTask = useMemo(() => detailsTaskId ? findQueueTask(filteredPrivacyTasks, detailsTaskId) : undefined, [detailsTaskId, filteredPrivacyTasks]);
  const downloadingTasks = filteredPrivacyTasks.filter((task) => task.status === 'downloading');
  const currentSpeed = formatSpeed(downloadingTasks.reduce((total, task) => total + (task.download_speed ?? 0), 0));
  const pendingPurgeTasks = (pendingPurgeTaskIds ?? []).flatMap((id) => {
    const task = privacyVisibleTasks.find((item) => item.id === id);
    return task ? [task] : [];
  });
  const [eventsReady, setEventsReady] = useState(false);
  const [engineState, setEngineState] = useState<DownloadEngineState>({ available: true, retrying: false });
  const taskUpdates = useRef(createTaskUpdateMerger());
  const purgingTaskIds = useRef(new Set<string>());
  const [deletingTaskIds, setDeletingTaskIds] = useState<readonly string[]>([]);
  const permanentlyPurgedTaskIds = useRef(new Set<string>());
  const purgeInProgressRef = useRef(false);
  const engineEventEpoch = useRef(0);
  const privacyUnlockPassword = useRef<HTMLInputElement>(null);
  const previousPrivacyUnlocked = useRef(false);
  const tasksRef = useRef<QueueTask[]>(tasks);
  const settingsRef = useRef<AppSettings>(settings);
  const settingsWriteQueue = useRef<Promise<unknown>>(Promise.resolve());
  const terminalNotificationStatuses = useRef(new Map<string, QueueTask['status']>());
  // Keep a locally requested start visible until its RPC action settles.  A
  // polling snapshot can otherwise put the old paused/failed state back on
  // screen while aria2 is still handling the request.
  const pendingStartTaskIds = useRef(new Set<string>());
  const searchDropTarget = useRef<HTMLDivElement>(null);
  const confirmationGeneration = useRef(0);
  const shareConfirmationsInFlight = useRef(new Set<string>());
  const duplicateActionInFlight = useRef(false);
  const duplicateCloseInFlight = useRef(false);
  tasksRef.current = tasks;
  settingsRef.current = settings;
  const duplicate = duplicateQueue[0] ?? null;
  const selectionActions = resolveSelectionToolbarActions(visibleTasks, selectedTaskIds, {
    privacyEnabled: settings.privacyDownloadEnabled === true,
    manualProxyAvailable: hasManualProxy(settings.proxy),
    disabledTaskIds: new Set(deletingTaskIds),
  });
  useEffect(() => {
    const visibleIds = new Set(visibleTasks.map(task => task.id));
    setSelectedTaskIds(current => {
      const next = current.filter(id => visibleIds.has(id));
      return next.length === current.length ? current : next;
    });
  }, [visibleTasks]);

  const windowInteraction = useRef<ReturnType<typeof createWindowInteraction> | null>(null);
  const [nativeWindowDrag, setNativeWindowDrag] = useState(false);
  useEffect(() => {
    const interaction = createWindowInteraction();
    windowInteraction.current = interaction;
    const stopResizeMode = installWindowResizePerformanceMode(interaction.subscribe);
    const stopNative = isTauriRuntime() ? connectWindowInteraction(
      interaction,
      (handler) => listen<boolean>('main-window-interaction', ({ payload }) => handler(payload)),
      () => invoke<WindowInteractionSnapshot>('main_window_interaction_state'),
      (enabled) => setNativeWindowDrag(supportsNativeWindowDrag(enabled)),
    ) : undefined;
    return () => {
      stopNative?.();
      stopResizeMode();
      interaction.dispose();
      if (windowInteraction.current === interaction) windowInteraction.current = null;
    };
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    const currentWindow = getCurrentWindow();
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let scaleFactor = window.devicePixelRatio || 1;
    void currentWindow.scaleFactor().then((value) => { if (!disposed && Number.isFinite(value) && value > 0) scaleFactor = value; }).catch(() => undefined);
    currentWindow.onDragDropEvent((event) => {
      if (disposed || event.payload.type !== 'drop') return;
      const paths = droppedTorrentPaths(event.payload.paths);
      if (!paths.length || !dropPositionHitsElement(event.payload.position, scaleFactor, searchDropTarget.current)) return;
      setView('downloads');
      setDownloadTab('active');
      setHeaderPanel(null);
      setSearchInput('');
      setNewDownloadInput(paths.join('\n'));
      setNewDownloadOpen(true);
    }).then((stop) => { if (disposed) stop(); else unlisten = stop; }).catch(() => undefined);
    return () => { disposed = true; unlisten?.(); };
  }, []);

  function enqueueDuplicate(next: DuplicateDownload) {
    setDuplicateQueue((current) => [...current, next]);
  }

  function showConfirmation(next: ParseResult) {
    confirmationGeneration.current += 1;
    setConfirmation(next);
  }

  function dismissConfirmation() {
    const prepared = confirmation;
    confirmationGeneration.current += 1;
    setConfirmation(null);
    if (prepared && !prepared.taskId.startsWith('cloud-share://')) void discardPreparedDownload(prepared.taskId).catch(() => undefined);
  }

  function dismissDuplicate(taskId: string) {
    if (duplicateActionInFlight.current || duplicateCloseInFlight.current) return;
    duplicateCloseInFlight.current = true;
    setDuplicateError(undefined);
    setDuplicateQueue((current) => current[0]?.task.id === taskId ? current.slice(1) : current);
    window.setTimeout(() => { duplicateCloseInFlight.current = false; }, 0);
  }

  function applyTaskUpdates(
    incoming: readonly QueueTaskInput[],
    request?: { version: number; scope?: TaskSnapshotScope; protectPurgeInProgress?: boolean },
  ) {
    const normalized = normalizeQueueTasks(incoming);
    const protectedIds = new Set(permanentlyPurgedTaskIds.current);
    if (request?.protectPurgeInProgress !== false) {
      for (const id of purgingTaskIds.current) protectedIds.add(id);
    }
    if (request) {
      for (const id of pendingStartTaskIds.current) protectedIds.add(id);
    }
    const next = taskUpdates.current.merge(tasksRef.current, normalized, {
      requestVersion: request?.version, scope: request?.scope, protectedIds,
    });
    tasksRef.current = next;
    setTasks(next);
    return next;
  }

  function applyTaskProjection(task: QueueTaskInput) {
    const normalized = normalizeQueueTask(task);
    applyTaskUpdates([normalized]);
    return normalized;
  }

  function addNewDownloadTask(task: QueueTask) {
    applyTaskProjection(task);
    if (isActiveDownloadTask(task.status)) {
      // Only default/newest-first views prioritize new tasks. An explicit
      // name, size, progress or manual order remains authoritative.
      setNewActiveTaskIds((current) => [task.id, ...current.filter((id) => id !== task.id)]);
    }
  }

  function queueTaskOptimistically(task: QueueTask) {
    pendingStartTaskIds.current.add(task.id);
    applyTaskProjection({
      ...task,
      status: 'queued',
      speed: t('download.waitingToStart'),
      download_speed: 0,
      upload_speed: 0,
      eta: undefined,
      eta_seconds: undefined,
      statusMessage: t('download.submitting'),
      error: undefined,
      failure_code: undefined,
      reauthorization_required: undefined,
    });
  }

  function restoreTaskAfterStartFailure(task: QueueTask, error: unknown) {
    const message = error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
      ? error.message : String(error);
    applyTaskProjection({ ...task, statusMessage: undefined, error: message });
    return message;
  }

  function protectRemovedTasksFromOlderSnapshots(taskIds: readonly string[]) {
    taskUpdates.current.protectRemoved(taskIds);
  }

  function refreshTaskSnapshot(
    disposed: () => boolean,
    scope?: 'active' | 'terminal',
    protectPurgeInProgress = true,
  ) {
    const requestVersion = taskUpdates.current.beginSnapshot();
    const snapshot = scope ? listPersistedTasks(scope) : listPersistedTasks();
    return snapshot.then((saved) => {
      if (disposed()) return [] as QueueTask[];
      applyTaskUpdates(saved, { version: requestVersion, scope, protectPurgeInProgress });
      return normalizeQueueTasks(saved);
    }).catch((error: unknown) => {
      if (!disposed()) setNotice({ kind: 'error', message: String(error) });
      return [] as QueueTask[];
    });
  }


  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<CloudSessionPersistenceWarning>('cloud-session-persistence-warning', ({ payload }) => {
      if (!disposed) setSessionPersistenceWarning(current => current ?? payload);
    }).then(stop => { if (disposed) stop(); else unlisten = stop; }).catch(() => undefined);
    return () => { disposed = true; unlisten?.(); };
  }, []);

  // File requests the user starts in a provider's own browser window (Gofile).
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let unlistenClosed: (() => void) | undefined;
    const signal = (sharePage: string, kind: BrowserShareSignal['kind']) => {
      browserShareSignalId.current += 1;
      // A list, not the latest value: a capture and the close that follows it
      // can land in one render, and the dialog must still see both.
      setBrowserShareSignals(current => [...current.slice(-19), { id: browserShareSignalId.current, sharePage, kind }]);
    };
    void subscribeBrowserShareCapture((capture) => {
      if (disposed) return;
      setNotice(browserShareCaptureMessage(capture));
      if (capture.outcome === 'queued' && pendingBrowserDirectories.current.has(capture.sharePage)) {
        rememberDownloadDirectory(pendingBrowserDirectories.current.get(capture.sharePage));
        pendingBrowserDirectories.current.delete(capture.sharePage);
      } else if (capture.outcome === 'duplicate') pendingBrowserDirectories.current.delete(capture.sharePage);
      const kind = captureSignalKind(capture);
      if (kind) signal(capture.sharePage, kind);
    }).then(stop => { if (disposed) stop(); else unlisten = stop; }).catch(() => undefined);
    void subscribeBrowserShareClosed((sharePage) => {
      if (!disposed) { pendingBrowserDirectories.current.delete(sharePage); signal(sharePage, 'closed'); }
    }).then(stop => { if (disposed) stop(); else unlistenClosed = stop; }).catch(() => undefined);
    return () => { disposed = true; unlisten?.(); unlistenClosed?.(); };
  }, []);

  useEffect(() => {
    if (!taskReauthorization) return;
    let cancelled = false;
    let completed = false;
    let unlisten: (() => void) | undefined;
    let timer: number | undefined;
    const generation = taskAuthorizationGeneration.current;
    const current = () => !cancelled && generation === taskAuthorizationGeneration.current;
    const finish = async () => {
      if (!current() || completed) return;
      completed = true;
      if (timer !== undefined) window.clearTimeout(timer);
      await refreshTaskSnapshot(() => cancelled, 'active');
      await refreshTaskSnapshot(() => cancelled, 'terminal');
      if (current()) {
        taskAuthorizationActive.current = false;
        setTaskReauthorization(null);
        setNotice({ kind: 'working', message: t('cloud.authorization.restoringTasks') });
      }
    };
    let querying = false;
    const wake = async () => {
      if (!current() || completed || querying) return;
      querying = true;
      try {
        const account = await cloudApi.getCompletedCloudAuthorization(taskReauthorization.provider);
        if (current() && account?.provider === taskReauthorization.provider) await finish();
      } catch { /* Watchdog covers missed completion events. */ }
      finally { querying = false; }
    };
    void cloudApi.subscribeCloudAuthorization(taskReauthorization.provider, event => {
      if (event.state === 'Ready') void wake();
    }).then(stop => { if (cancelled) stop(); else unlisten = stop; }).catch(() => {});
    const poll = () => {
      timer = window.setTimeout(async () => {
        try {
          await cloudApi.completeCloudAuthorization(taskReauthorization.provider);
          await finish();
        } catch (error) {
          const code = typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code?: unknown }).code)
            : '';
          if (current() && !completed && code !== 'authorization_pending') {
            taskAuthorizationActive.current = false;
            setTaskReauthorization(null);
            setNotice({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
            return;
          }
        }
        if (current() && !completed) poll();
      }, 10_000);
    };
    poll();
    return () => {
      cancelled = true;
      unlisten?.();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [taskReauthorization]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let terminalLoadTimer: number | undefined;
    subscribeToDownloadEvents({
      onTask: (incoming) => {
        const task = normalizeQueueTask(incoming);
        if (disposed || purgingTaskIds.current.has(task.id) || permanentlyPurgedTaskIds.current.has(task.id)) return;
        const previousStatus = terminalNotificationStatuses.current.get(task.id);
        if (task.status === 'completed' || task.status === 'failed') {
          if (settingsRef.current.downloadStatusNotifications !== false && shouldNotifyTask(task, previousStatus)) {
            void sendDownloadNotification(task);
          }
          terminalNotificationStatuses.current.set(task.id, task.status);
        } else {
          terminalNotificationStatuses.current.delete(task.id);
        }
        applyTaskUpdates([task]);
        setConfirmation((current) => {
          if (!current || current.taskId !== task.id || !task.files?.length) return current;
          return {
            ...current,
            ...(current.isBitTorrent ? { title: task.name } : {}),
            resources: task.files.map((file) => ({
              id: String(file.index), index: file.index, name: taskFileResourcePath(file),
              size: `${file.completed_length} B / ${file.length} B`,
              selected: current.resources.find((resource) => resource.index === file.index || resource.id === String(file.index))?.selected ?? file.selected
            }))
          };
        });

      },
      onGlobalStat: () => undefined
    }).then((stop) => {
      if (disposed) stop();
      else {
        unlisten = stop;
        setEventsReady(true);
        void refreshTaskSnapshot(() => disposed, 'active').then(() => {
          if (disposed) return;
          terminalLoadTimer = window.setTimeout(() => {
            void refreshTaskSnapshot(() => disposed, 'terminal');
          }, 0);
        });
      }
    }).catch((error: unknown) => {
      if (!disposed) setNotice({ kind: 'error', message: String(error) });
    });
    return () => {
      disposed = true;
      if (terminalLoadTimer !== undefined) window.clearTimeout(terminalLoadTimer);
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    const activeConfirmation = confirmation;
    const setActiveConfirmation = setConfirmation;
    const pendingMagnet = activeConfirmation?.isBitTorrent && activeConfirmation.resources.length === 0;
    if (!pendingMagnet || !isTauriRuntime()) return;
    let disposed = false;
    const refreshMetadata = () => {
      const requestVersion = taskUpdates.current.beginSnapshot();
      void listPersistedTasks().then((saved) => {
        if (disposed) return;
        const snapshot = normalizeQueueTasks(saved).find((item) => item.id === activeConfirmation.taskId);
        if (!snapshot) return;
        const accepted = applyTaskUpdates([snapshot], { version: requestVersion });
        const task = accepted.find((item) => item.id === activeConfirmation.taskId);
        if (!task) return;
        const files = task.files;
        if (!files?.length) return;
        setActiveConfirmation((current) => {
          if (!current || current.taskId !== task.id) return current;
          return {
            ...current,
            ...(current.isBitTorrent ? { title: task.name } : {}),
            resources: files.map((file) => ({
              id: String(file.index), index: file.index, name: taskFileResourcePath(file),
              size: `${file.completed_length} B / ${file.length} B`,
              selected: current.resources.find((resource) => resource.index === file.index || resource.id === String(file.index))?.selected ?? file.selected
            }))
          };
        });
      }).catch(() => undefined);
    };
    refreshMetadata();
    const timer = window.setInterval(refreshMetadata, 500);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [confirmation?.isBitTorrent, confirmation?.resources.length, confirmation?.taskId]);

  useEffect(() => {
    if (!isTauriRuntime() || !eventsReady) return;
    let disposed = false;
    let stopFocus: (() => void) | undefined;
    let terminalRefreshTimer: number | undefined;
    const refreshTasks = () => {
      void refreshTaskSnapshot(() => disposed, 'active').then(() => {
        if (disposed) return;
        if (terminalRefreshTimer !== undefined) window.clearTimeout(terminalRefreshTimer);
        terminalRefreshTimer = window.setTimeout(() => {
          windowInteraction.current?.schedule('focus-terminal', () => {
            if (!disposed) void refreshTaskSnapshot(() => disposed, 'terminal');
          });
        }, 0);
      });
    };
    getCurrentWindow().onFocusChanged(({ payload }) => {
      if (payload) windowInteraction.current?.schedule('focus', () => { if (!disposed) refreshTasks(); });
    })
      .then((stop) => { if (disposed) stop(); else stopFocus = stop; })
      .catch(() => undefined);
    return () => {
      disposed = true;
      if (terminalRefreshTimer !== undefined) window.clearTimeout(terminalRefreshTimer);
      stopFocus?.();
    };
  }, [eventsReady]);

  useEffect(() => {
    if (!isTauriRuntime() || !eventsReady || activeTasks.length === 0) return;
    let disposed = false;
    let refreshing = false;
    const refreshActiveProgress = async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        const previousTasks = tasksRef.current;
        const activeSnapshot = await refreshTaskSnapshot(() => disposed, 'active');
        if (disposed) return;
        const activeIds = new Set(activeSnapshot.map((task) => task.id));
        const hasMissingActiveTask = previousTasks.some((task) => (
          isActiveDownloadTask(task.status) && !activeIds.has(task.id)
        ));
        if (hasMissingActiveTask) await refreshTaskSnapshot(() => disposed, 'terminal');
      } finally {
        refreshing = false;
      }
    };
    const timer = window.setInterval(() => { void refreshActiveProgress(); }, 1_000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [activeTasks.length, eventsReady]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    listen<DownloadEngineState>('download-engine-state-updated', (event) => {
      engineEventEpoch.current += 1;
      if (!disposed) setEngineState(event.payload);
    }).then((stop) => {
      if (disposed) { stop(); return; }
      unlisten = stop;
      const requestEpoch = engineEventEpoch.current;
      void getDownloadEngineState().then((state) => {
        if (!disposed && engineEventEpoch.current === requestEpoch) setEngineState(state);
      }).catch((error: unknown) => {
        if (!disposed && engineEventEpoch.current === requestEpoch) setEngineState({ available: false, retrying: false, error: String(error) });
      });
    }).catch((error: unknown) => {
      if (!disposed) setEngineState({ available: false, retrying: false, error: String(error) });
    });
    return () => { disposed = true; unlisten?.(); };
  }, []);

  useEffect(() => {
    let active = true;
    void serializeSettingsChange(() => getSettings()).catch(() => undefined);
    void listStandardDownloadDirectories().then(directories => { if (active) setStandardDirectories(directories); });
    getPrivacyTaskVisibility().then((visibility) => { if (active) setPrivacyVisibility(visibility); }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<AppSettings>('agent-access-changed', ({ payload }) => {
      if (!disposed) { const next = { ...settingsRef.current, agentAccess: payload.agentAccess }; settingsRef.current = next; setSettings(next); }
    }).then(stop => { if (disposed) stop(); else unlisten = stop; }).catch(() => undefined);
    return () => { disposed = true; unlisten?.(); };
  }, []);

  const checkUpdates = useCallback(async () => {
    setOpenUpdateFailed(false);
    setAppUpdateStatus('checking');
    try {
      const update = await checkForAppUpdate();
      if (!updateChecksActive.current) return;
      setAppUpdate(update);
      setAppUpdateStatus(update ? 'available' : 'upToDate');
    } catch {
      // A failed check must not discard a previously discovered update.
      if (updateChecksActive.current) setAppUpdateStatus('error');
    }
  }, []);

  useEffect(() => {
    updateChecksActive.current = true;
    void checkUpdates();
    return () => { updateChecksActive.current = false; };
  }, [checkUpdates]);

  async function openAppUpdate(update: AppUpdate) {
    setOpenUpdateFailed(false);
    try {
      await openExternalUrl(update.downloadUrl);
    } catch {
      if (updateChecksActive.current) setOpenUpdateFailed(true);
    }
  }

  useEffect(() => {
    if (openUpdateFailed) aboutFeedback.publish(t('about.openUpdateFailed'), 'error', { replace: true });
    else if (appUpdateStatus === 'error') aboutFeedback.publish(t('about.checkUpdateFailed'), 'error', { replace: true });
    else if (appUpdateStatus === 'checking') aboutFeedback.publish(t('about.checkingUpdates'), 'working', { replace: true });
    else if (appUpdateStatus === 'upToDate') aboutFeedback.publish(t('about.noUpdate'), 'success', { replace: true });
    else aboutFeedback.clear();
  }, [appUpdateStatus, openUpdateFailed, aboutFeedback.publish, aboutFeedback.clear, t]);

  useEffect(() => {
    const wasUnlocked = previousPrivacyUnlocked.current;
    previousPrivacyUnlocked.current = privacyVisibility.unlocked;
    if (privacyVisibility.unlocked) return;
    setPrivacyTaskFilter('all');
    const visibleTaskIds = new Set(privacyVisibleTasks.map((task) => task.id));
    setSelectedTaskIds((ids) => {
      const visibleSelectedIds = ids.filter((id) => visibleTaskIds.has(id));
      return visibleSelectedIds.length === ids.length ? ids : visibleSelectedIds;
    });
    setDetailsTaskId((id) => id && findQueueTask(privacyVisibleTasks, id) ? id : null);
    if (!wasUnlocked) return;
    setHeaderPanel(null);
    setSearchLocation(null);
    setSearchInput('');
    setConfirmation(null);
    setDuplicateQueue([]);
    setPendingPurgeTaskIds(null);
    setTaskReauthorization(null);
  }, [privacyVisibility.unlocked, privacyVisibleTasks]);

  useEffect(() => {
    if (privacyUnlockOpen) privacyUnlockPassword.current?.focus();
  }, [privacyUnlockOpen]);

  // A directory chosen while creating a download becomes the default for the
  // next one. The current download already carries it, so a failed save only
  // costs the convenience and must not block the task.
  function rememberDownloadDirectory(usedDirectory?: string) {
    const next = settingsWithRememberedDirectory(settingsRef.current, usedDirectory);
    if (!next) return;
    void saveSettings(next, { lastDownloadDirectory: next.lastDownloadDirectory }).catch((error) => {
      setNotice({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
    });
  }

  // Every settings writer shares this queue. Apply a group patch only when its turn
  // starts, so a recent directory, privacy or agent save cannot be overwritten.
  function serializeSettingsChange(operation: (current: AppSettings) => Promise<AppSettings>): Promise<AppSettings> {
    const pending = settingsWriteQueue.current.catch(() => undefined).then(async () => {
      const baseline = settingsRef.current;
      const saved = await operation(baseline);
      // A native agent approval can arrive while a write is awaiting its reply.
      const applied = settingsRef.current.agentAccess !== baseline.agentAccess
        ? { ...saved, agentAccess: settingsRef.current.agentAccess } : saved;
      settingsRef.current = applied;
      setSettings(applied);
      return applied;
    });
    settingsWriteQueue.current = pending;
    return pending;
  }
  function saveSettings(next: AppSettings, patch?: SettingsPatch): Promise<AppSettings> {
    return serializeSettingsChange(current => updateSettings(mergeSettingsPatch(current, patch ?? next)));
  }
  async function saveAiConfiguration(configuration: AiSettingsInput) {
    const saved = await serializeSettingsChange(async () => { const ai = await updateAiSettings(configuration); return { ...settingsRef.current, ai }; });
    return saved.ai!;
  }
  async function savePrivacyConfiguration(enabled: boolean, currentPassword?: string, newPassword?: string) {
    const saved = await serializeSettingsChange(() => configurePrivacyDownload(enabled, currentPassword, newPassword));
    setPrivacyVisibility(await getPrivacyTaskVisibility());
    return saved;
  }
  async function saveAgentConfiguration(configuration: AgentAccessSettings) {
    return serializeSettingsChange(async () => {
      try { return await configureAgentAccess(configuration); }
      catch (error) {
        // Failed host refresh can revoke access; reflect the actual policy.
        try { const saved = await getSettings(); settingsRef.current = saved; setSettings(saved); } catch { /* retain last confirmed snapshot */ }
        throw error;
      }
    });
  }

  async function togglePrivacyVisibility() {
    if (privacyVisibility.unlocked) {
      try { setPrivacyVisibility(await lockPrivacyTasks()); }
      catch (error) { downloadFeedback.publish(error instanceof Error ? error.message : String(error), 'error'); }
      return;
    }
    setPrivacyUnlockError(null);
    setPrivacyUnlockOpen(true);
  }

  async function unlockPrivateTasks() {
    const input = privacyUnlockPassword.current;
    const password = input?.value ?? '';
    if (input) input.value = '';
    if (!password) {
      setPrivacyUnlockError(t('privacy.passwordRequired'));
      return;
    }
    setPrivacyUnlocking(true);
    try {
      const visibility = await unlockPrivacyTasks(password);
      setPrivacyVisibility(visibility);
      setPrivacyUnlockOpen(false);
      if (visibility.unlocked) {
        await refreshTaskSnapshot(() => false, 'active');
        await refreshTaskSnapshot(() => false, 'terminal');
      }
    } catch (error) {
      setPrivacyUnlockError(error instanceof Error ? error.message : String(error));
    } finally {
      setPrivacyUnlocking(false);
    }
  }

  async function runLauncherBatchAction(command: 'pause' | 'resume') {
    const request = refreshActionRequest(tasksRef.current, { command, targets: tasksRef.current
      .filter(task => privacyVisibility.unlocked || !isPrivateTask(task))
      .map(task => ({ kind: 'task' as const, taskId: task.id })) }, {
      privacyEnabled: settingsRef.current.privacyDownloadEnabled === true,
      manualProxyAvailable: hasManualProxy(settingsRef.current.proxy),
      disabledTaskIds: purgingTaskIds.current,
    });
    if (request) await executeDownloadAction(request);
  }

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    listen<unknown>('launcher-navigate', (event) => {
      const destination = managerViewFromLauncherPayload(event.payload);
      if (destination) {
        setView(destination);
        if (destination !== 'downloads') setSidebarCollapsed(false);
      }
    }).then((stop) => { if (disposed) stop(); else unlisten = stop; }).catch(() => undefined);
    return () => { disposed = true; unlisten?.(); };
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    listen<string>('launcher-new-download', (event) => {
      const input = event.payload.trim();
      if (!input) return;
      setView('downloads');
      setDownloadTab('active');
      setHeaderPanel(null);
      setNewDownloadInput(input);
      setNewDownloadOpen(true);
    }).then((stop) => { if (disposed) stop(); else unlisten = stop; }).catch(() => undefined);
    return () => { disposed = true; unlisten?.(); };
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    // Links clicked in a browser wait in the native app until this window takes
    // them: the one that launched the app, and any that arrive while it runs.
    // Taking them drains the queue, so they are shown even if this effect was
    // torn down meanwhile (a StrictMode remount) rather than lost.
    const openExternalLinks = () => {
      void takeExternalLinks().then((links) => {
        if (!links.length) return;
        setView('downloads');
        setDownloadTab('active');
        setHeaderPanel(null);
        setNewDownloadInput(links.join('\n'));
        setNewDownloadOpen(true);
      }).catch(() => undefined);
    };
    listen('external-links-available', openExternalLinks)
      .then((stop) => { if (disposed) stop(); else unlisten = stop; })
      .catch(() => undefined);
    openExternalLinks();
    return () => { disposed = true; unlisten?.(); };
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    listen<'new-download' | 'resume-all' | 'pause-all'>('launcher-command', async (event) => {
      if (event.payload === 'new-download') {
        setView('downloads');
        setDownloadTab('active');
        setNewDownloadInput('');
        setNewDownloadOpen(true);
      }
      if (event.payload === 'resume-all') void runLauncherBatchAction('resume');
      if (event.payload === 'pause-all') void runLauncherBatchAction('pause');
    }).then((stop) => { if (disposed) stop(); else unlisten = stop; }).catch(() => undefined);
    return () => { disposed = true; unlisten?.(); };
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    const unlisten: (() => void)[] = [];
    // This generic native input entry point is retained for non-launcher
    // sources. The floating launcher itself no longer emits it on left click.
    listen<string>('launcher-parse', (event) => {
      void parse(event.payload).catch((error) => setNotice({ kind: 'error', message: error instanceof Error ? error.message : String(error) }));
    }).then((stop) => { if (disposed) stop(); else unlisten.push(stop); }).catch(() => undefined);
    listen('launcher-open-all-tasks', () => {
      setView('downloads');
      setDownloadTab('all');
      setTaskOrderPreferences((current) => ({
        sorts: { ...current.sorts, all: initialTaskSorts.all },
        orders: { ...current.orders, all: [] },
      }));
      setHeaderPanel(null);
    }).then((stop) => { if (disposed) stop(); else unlisten.push(stop); }).catch(() => undefined);
    return () => { disposed = true; unlisten.forEach((stop) => stop()); };
  }, []);

  async function parse(input: string, accessCode?: string, probeVideo?: boolean) {
    const result = probeVideo !== undefined
      ? await parseDownload(input, accessCode, probeVideo || (settings.privacyDownloadEnabled ?? false), probeVideo)
      : await parseDownload(input, accessCode, settings.privacyDownloadEnabled ?? false);
    if (result.task) addNewDownloadTask(result.task);
    if (result.videos) {
      setNewDownloadInput(input);
      setPreparedVideos(result.videos);
      setNewDownloadOpen(true);
      setHeaderPanel(null);
    }
    if (result.confirmation) {
      showConfirmation(result.confirmation);
    }
    if (result.duplicate) {
      applyTaskProjection(result.duplicate.task);
      enqueueDuplicate(result.duplicate);
    }
    if (result.browserShare || result.shareAuthorizationRequired || result.shareAccessCodeRequired) {
      setNewDownloadInput(input);
      setNewDownloadOpen(true);
      setHeaderPanel(null);
    }
    return result;
  }

  async function resolveDuplicate(action: 'resume' | 'restart_missing' | 'overwrite') {
    if (!duplicate || duplicateActionInFlight.current) return;
    duplicateActionInFlight.current = true;
    setDuplicateError(undefined);
    const taskId = duplicate.task.id;
    setResolvingDuplicateId(taskId);
    try {
      const updated = await resolveDuplicateDownload(taskId, action);
      if (updated) {
        applyTaskProjection(updated);
      }
      setDuplicateQueue((current) => current[0]?.task.id === taskId ? current.slice(1) : current);
    } catch (error) {
      setDuplicateError(error instanceof Error ? error.message : String(error));
    } finally {
      duplicateActionInFlight.current = false;
      setResolvingDuplicateId((current) => current === taskId ? null : current);
    }
  }

  async function openDuplicateDirectory() {
    if (!duplicate || duplicateActionInFlight.current) return;
    duplicateActionInFlight.current = true;
    setDuplicateError(undefined);
    const taskId = duplicate.task.id;
    setResolvingDuplicateId(taskId);
    try {
      await openTaskDirectory(taskId);
      setDuplicateQueue((current) => current[0]?.task.id === taskId ? current.slice(1) : current);
    } catch (error) {
      setDuplicateError(error instanceof Error ? error.message : String(error));
    } finally {
      duplicateActionInFlight.current = false;
      setResolvingDuplicateId((current) => current === taskId ? null : current);
    }
  }

  async function confirm(selectedIds: string[], destinationDirectory?: string, privateDownload = false) {
    const activeConfirmation = confirmation;
    if (!activeConfirmation) return;
    const effectiveDirectory = destinationDirectory || effectiveDownloadDirectory(settingsRef.current);
    const activeGeneration = confirmationGeneration;
    const setActiveConfirmation = setConfirmation;
    const generationAtSubmit = activeGeneration.current;
    const planKey = `modal:${generationAtSubmit}`;
    if (activeConfirmation.video) {
      if (shareConfirmationsInFlight.current.has(planKey)) return;
      shareConfirmationsInFlight.current.add(planKey);
      const generation = activeGeneration.current;
      try {
        const failed = await submitVideoFormats(activeConfirmation.video, selectedIds, effectiveDirectory, privateDownload, task => {
          addNewDownloadTask(task);
          rememberDownloadDirectory(effectiveDirectory);
        });
        if (activeGeneration.current !== generation) return;
        if (failed.length) {
          setActiveConfirmation({ ...activeConfirmation, resources: activeConfirmation.resources.map(r => ({ ...r, selected: failed.some(f => f.selectedId === r.id) })) });
          throw new Error(failed[0].message);
        } else {
          setActiveConfirmation(null); setHeaderPanel(null); setSearchInput(''); setView('downloads'); setDownloadTab('active');
        }
      } catch (error) {
        if (activeGeneration.current === generation) throw error;
      } finally { shareConfirmationsInFlight.current.delete(planKey); }
      return;
    }
    if (activeConfirmation.taskId.startsWith('cloud-share://')) {
      const planSource = activeConfirmation.taskId;
      const requestGeneration = activeGeneration.current;
      if (shareConfirmationsInFlight.current.has(planKey)) return;
      shareConfirmationsInFlight.current.add(planKey);
      let createdTaskId: string | undefined;
      const onCreated = (task: QueueTask) => {
        addNewDownloadTask(task);
        rememberDownloadDirectory(effectiveDirectory);
        if (createdTaskId || activeGeneration.current !== requestGeneration) return;
        createdTaskId = task.id;
        revealQueueTask(task.id);
      };
      try {
        const result = await confirmCloudShareDownload(planSource, selectedIds, effectiveDirectory, privateDownload, onCreated);
        const outcomes = result.outcomes;
        const cloudTasks = outcomes.flatMap((outcome) => outcome.queueTask ? [outcome.queueTask] : outcome.task ? [outcome.task] : []);
        const duplicates = outcomes.flatMap((outcome) => outcome.duplicate ? [outcome.duplicate] : []);
        cloudTasks.forEach(addNewDownloadTask);
        duplicates.forEach(({ task }) => applyTaskProjection(task));
        if (!createdTaskId && result.failures.length === 0 && cloudTasks.length) onCreated(cloudTasks[0]);
        setDuplicateQueue((current) => [...current, ...duplicates]);
        const failedTask = cloudTasks.find((task) => task.status === 'failed');
        if (failedTask && activeGeneration.current === requestGeneration) {
          setNotice({ kind: 'error', message: t('download.submitFailedRetry', { name: failedTask.name, error: failedTask.error || t('download.submitFailed'), tab: t('download.tabs.active') }) });
        }
        if (result.failures.length > 0) {
          const failedIds = new Set(result.failures.map((failure) => failure.selectedId));
          setActiveConfirmation((current) => activeGeneration.current === requestGeneration && (current?.taskId === planSource || (!current && createdTaskId)) ? {
            ...activeConfirmation,
            resources: activeConfirmation.resources.map((resource) => ({ ...resource, selected: failedIds.has(resource.id) })),
          } : current);
          if (activeGeneration.current === requestGeneration) {
            const first = result.failures[0];
            const prefix = result.failures.length > 1 ? t('download.filesFailedPrefix', { count: result.failures.length }) : '';
            throw new Error(`${prefix}${downloadErrorMessage(first.message)}`);
          }
        } else {
          setActiveConfirmation((current) => current?.taskId === planSource && activeGeneration.current === requestGeneration ? null : current);
        }
      } catch (error) {
        if (activeGeneration.current === requestGeneration) {
          if (createdTaskId) setActiveConfirmation((current) => current ?? activeConfirmation);
          throw error;
        }
      } finally {
        shareConfirmationsInFlight.current.delete(planKey);
      }
      return;
    }
    const confirmed = await confirmDownload(activeConfirmation.taskId, selectedIds, effectiveDirectory, privateDownload);
    if (!confirmed) throw new Error(t('download.error.taskSubmissionFailed', { name: activeConfirmation.title || t('download.name.unnamed') }));
    addNewDownloadTask(confirmed);
    rememberDownloadDirectory(effectiveDirectory);
    if (activeGeneration.current === generationAtSubmit) {
      setActiveConfirmation(null);
    }
  }

  async function taskCommand(id: string, command: TaskCommand) {
    if (taskIsBeingDeleted(id)) return;
    const task = findQueueTask(tasksRef.current, id);
    if (!task) return;
    if (command === 'details') { setDetailsTaskId(id); return; }
    if (command === 'delete') { setPendingPurgeTaskIds([id]); return; }
    const optimisticStart = command === 'resume' || command === 'retry' || command === 'retry_direct' || command === 'retry_proxy';
    if (optimisticStart) {
      if (pendingStartTaskIds.current.has(id)) return;
      queueTaskOptimistically(task);
    }
    try {
      if (command === 'reauthorize') {
        if (taskAuthorizationActive.current) return;
        setNotice({ kind: 'working', message: t('cloud.authorization.opening') });
        taskAuthorizationActive.current = true;
        const generation = ++taskAuthorizationGeneration.current;
        let authorization: CloudAuthorization;
        try { authorization = await cloudApi.reauthorizeFailedCloudTask(id); }
        catch (error) {
          if (generation !== taskAuthorizationGeneration.current) return;
          taskAuthorizationActive.current = false;
          throw error;
        }
        if (generation !== taskAuthorizationGeneration.current) return;
        setTaskReauthorization(authorization.completed ? null : authorization);
        if (authorization.completed) {
          taskAuthorizationActive.current = false;
          await refreshTaskSnapshot(() => false, 'active');
          await refreshTaskSnapshot(() => false, 'terminal');
        }
        setNotice({ kind: 'info', message: authorization.instructions });
        return;
      }
      if (command === 'move_to_private' || command === 'move_to_normal') {
        const updated = await setTaskPrivacy(id, command === 'move_to_private');
        if (updated) {
          const projected = applyTaskProjection(updated);
          if (command === 'move_to_private' && !privacyVisibility.unlocked && isPrivateTask(projected)) {
            setSelectedTaskIds((current) => current.filter((selectedId) => selectedId !== id));
            setDetailsTaskId((current) => current === id ? null : current);
          }
        }
        return;
      }
      if (command === 'open_directory') {
        await openTaskDirectory(id);
        return;
      }
      if (command === 'open_file') {
        await openTaskFile(id);
        return;
      }
      if (command === 'play_videos') {
        await playTaskVideos(id);
        return;
      }
      if (command === 'copy_link') {
        if (!task.source) throw new Error(t('download.error.noSourceToCopy'));
        await writeClipboardText(task.source);
        setNotice({ kind: 'success', message: t('download.linkCopied') });
        return;
      }
      if (command === 'reopen_share') {
        await reopenBrowserShare(id, task.source);
        return;
      }
      const result = command === 'retry_direct' || command === 'retry_proxy'
        ? await retryTaskWithNetwork(id, command === 'retry_direct' ? 'direct' : 'proxy')
        : await runTaskAction(id, command);
      if (result.duplicate) {
        const projection = result.queueTask ?? result.duplicate.task;
        applyTaskProjection(projection);
        enqueueDuplicate(result.duplicate);
      } else if (result.queueTask) {
        applyTaskProjection(result.queueTask);
      } else if (result.task) {
        applyTaskProjection(result.task);
      } else if (optimisticStart) {
        void refreshTaskSnapshot(() => false, 'active');
      }
    } catch (error) {
      const message = optimisticStart
        ? restoreTaskAfterStartFailure(task, error)
        : error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
          ? error.message : String(error);
      if (['magnet', 'torrent'].includes(task.kind) && ['pause', 'resume', 'retry'].includes(command)) {
        await refreshTaskSnapshot(() => false, undefined, false);
      }
      setNotice({ kind: 'error', message });
    } finally {
      if (optimisticStart) pendingStartTaskIds.current.delete(id);
    }
  }

  async function writeClipboardText(value: string) {
    if (isTauriRuntime()) {
      const { writeText } = await import('@tauri-apps/plugin-clipboard-manager');
      await writeText(value);
      return;
    }
    await navigator.clipboard.writeText(value);
  }

  async function executeDownloadAction(request: DownloadActionRequest) {
    const current = refreshActionRequest(tasksRef.current, request, {
      privacyEnabled: settingsRef.current.privacyDownloadEnabled === true,
      manualProxyAvailable: hasManualProxy(settingsRef.current.proxy),
      disabledTaskIds: purgingTaskIds.current,
    });
    if (!current) {
      setNotice({ kind: 'info', message: t('download.actions.selectionChanged') });
      return;
    }
    const { command, targets } = current;
    if (targets.length === 1 && targets[0].kind === 'task' && command !== 'exclude_files') {
      await taskCommand(targets[0].taskId, command);
      return;
    }
    const tasksById = new Map(targets.flatMap(target => {
      const task = findQueueTask(tasksRef.current, target.taskId);
      return task ? [[target.taskId, task] as const] : [];
    }));
    try {
      if (command === 'copy_link') {
        const links = [...tasksById.values()].flatMap(task => task.source?.trim() ? [task.source.trim()] : []);
        if (!links.length) throw new Error(t('download.error.noSelectedSourcesToCopy'));
        await writeClipboardText(links.join('\n'));
        setNotice({ kind: 'success', message: t('download.linksCopied', { count: links.length }) });
        return;
      }
      if (command === 'delete') {
        setPendingPurgeTaskIds([...tasksById.keys()]);
        return;
      }
      const privacyTarget = command === 'move_to_private' ? true : command === 'move_to_normal' ? false : undefined;
      type Operation = { task: QueueTask; scoped: boolean; optimistic: boolean; run(): Promise<TaskActionResult | undefined> };
      const operations = targets.flatMap<Operation>(target => {
        const task = tasksById.get(target.taskId);
        if (!task) return [];
        if (target.kind === 'bt-files') return [{ task, scoped: true, optimistic: false, run: async () => {
          if (command === 'pause' || command === 'resume' || command === 'exclude_files') {
            return controlDownloadFiles(task.id, target.indices, command === 'exclude_files' ? 'exclude' : command);
          }
          if (command === 'open_file') await openTaskFile(task.id, target.indices);
          else if (command === 'play_videos') await playTaskVideos(task.id, target.indices);
          else if (command === 'open_directory') await openTaskDirectory(task.id, target.indices);
          return undefined;
        } }];
        if (command === 'exclude_files') return [];
        const optimistic = ['resume', 'retry', 'retry_direct', 'retry_proxy'].includes(command);
        if (optimistic && pendingStartTaskIds.current.has(task.id)) return [];
        return [{ task, scoped: false, optimistic, run: async () => {
          if (privacyTarget !== undefined) return { task: await setTaskPrivacy(task.id, privacyTarget) };
          if (command === 'retry_direct' || command === 'retry_proxy') {
            return retryTaskWithNetwork(task.id, command === 'retry_direct' ? 'direct' : 'proxy');
          }
          if (command === 'pause' || command === 'resume' || command === 'cancel' || command === 'retry' || command === 'retry_cleanup') {
            return runTaskAction(task.id, command);
          }
          throw new Error(t('download.actions.selectionChanged'));
        } }];
      });
      operations.filter(operation => operation.optimistic).forEach(({ task }) => queueTaskOptimistically(task));
      const results = await settleTaskOperations(operations, command === 'pause');
      const failures: { name: string; message: string }[] = [];
      const newlyHiddenIds = new Set<string>();
      let refreshNeeded = false;
      let scopedFailure = false;
      results.forEach((result, index) => {
        const operation = operations[index];
        if (result.status === 'rejected') {
          const message = operation.optimistic
            ? restoreTaskAfterStartFailure(operation.task, result.reason)
            : result.reason instanceof Error ? result.reason.message : String(result.reason);
          failures.push({ name: displayTaskName(operation.task), message });
          scopedFailure ||= operation.scoped || ['magnet', 'torrent'].includes(operation.task.kind);
        } else {
          const updated = result.value?.queueTask ?? result.value?.task;
          if (updated) {
            const projected = applyTaskProjection(updated);
            if (privacyTarget === true && !privacyVisibility.unlocked && isPrivateTask(projected)) newlyHiddenIds.add(projected.id);
          } else if (operation.optimistic) refreshNeeded = true;
          if (result.value?.duplicate) enqueueDuplicate(result.value.duplicate);
        }
        if (operation.optimistic) pendingStartTaskIds.current.delete(operation.task.id);
      });
      if (newlyHiddenIds.size) {
        setSelectedTaskIds(ids => ids.filter(id => !newlyHiddenIds.has(id)));
        setDetailsTaskId(id => id && newlyHiddenIds.has(id) ? null : id);
      }
      // A scoped selection can succeed before engine resume fails. Show the
      // durable result before the error rather than restoring obsolete intent.
      if (scopedFailure) await refreshTaskSnapshot(() => false, undefined, false);
      else if (refreshNeeded) void refreshTaskSnapshot(() => false, 'active');
      if (failures.length) setNotice({ kind: 'error', message: operations.length === 1
        ? failures[0].message
        : t('download.actions.partialFailure', {
          count: operations.length - failures.length, failed: failures.length,
          details: failures.map(failure => `${failure.name}: ${failure.message}`).join('\n'),
        }) });
    } catch (error) {
      setNotice({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  }

  async function applyDetailFileSelection(taskId: string, include: readonly number[], exclude: readonly number[]) {
    const options = { privacyEnabled: false, manualProxyAvailable: false, disabledTaskIds: purgingTaskIds.current };
    try {
      for (const [command, indices] of [['exclude_files', exclude], ['resume', include]] as const) {
        if (indices.length === 0) continue;
        const request = refreshActionRequest(tasksRef.current, {
          command, targets: [{ kind: 'bt-files', taskId, indices }],
        }, options);
        const target = request?.targets[0];
        if (target?.kind !== 'bt-files' || target.indices.length !== indices.length) throw new Error(t('download.actions.selectionChanged'));
        const result = await controlDownloadFiles(taskId, target.indices, command === 'exclude_files' ? 'exclude' : 'resume');
        const task = result.queueTask ?? result.task;
        if (task) applyTaskProjection(task);
        else await refreshTaskSnapshot(() => false, undefined, false);
      }
    } catch (error) {
      await refreshTaskSnapshot(() => false, undefined, false);
      throw error;
    }
  }

  function taskIsBeingDeleted(id: string) {
    return [...purgingTaskIds.current].some(rootId => {
      const root = findQueueTask(tasksRef.current, rootId);
      return rootId === id || Boolean(root && findQueueTask([root], id));
    });
  }

  async function confirmTaskRemoval(deleteFiles: boolean) {
    const ids = pendingPurgeTaskIds ?? [];
    if (!ids.length || purgeInProgressRef.current) return;
    purgeInProgressRef.current = true;
    ids.forEach(id => purgingTaskIds.current.add(id));
    setDeletingTaskIds(ids);
    setPendingPurgeTaskIds(null);
    setNotice({ kind: 'working', message: t('download.removingTasks', { count: ids.length }) });
    try {
      const result = await deleteTasks(ids, deleteFiles);
      const deleted = result.outcomes.filter(item => item.deleted).map(item => item.taskId);
      const removed = new Set(deleted);
      // Only an acknowledged deletion blocks late engine events and snapshots.
      const deletedTreeIds = new Set(deleted);
      const collectDeletedChildren = (task: QueueTask) => {
        deletedTreeIds.add(task.id);
        task.children?.forEach(collectDeletedChildren);
      };
      deleted.forEach(id => { const task = findQueueTask(tasksRef.current, id); if (task) collectDeletedChildren(task); });
      protectRemovedTasksFromOlderSnapshots([...deletedTreeIds]);
      deletedTreeIds.forEach(id => permanentlyPurgedTaskIds.current.add(id));
      tasksRef.current = tasksRef.current.filter(task => !removed.has(task.id));
      setTasks(tasksRef.current);
      setSelectedTaskIds(current => current.filter(id => !removed.has(id)));
      setDetailsTaskId(current => current && removed.has(current) ? null : current);
      ids.forEach(id => purgingTaskIds.current.delete(id));
      await refreshTaskSnapshot(() => false, undefined, false);
      const failures = result.outcomes.filter(item => !item.deleted);
      if (failures.length) {
        // Keep a cancelled/failed item reachable even when deletion began in an active tab.
        setDownloadTab('all');
        const detail = failures.map(item => {
          const task = findQueueTask(tasksRef.current, item.taskId);
          return `${task ? displayTaskName(task) : item.taskId}: ${item.error ?? t('download.removeFailed')}`;
        }).join('\n');
        setNotice({ kind: 'error', message: t('download.removalPartial', { removed: deleted.length, failed: failures.length, detail }) });
      } else {
        setNotice({ kind: 'success', message: t(deleteFiles ? 'download.removedWithFiles' : 'download.removedKeepingFiles') });
      }
    } catch (error) {
      ids.forEach(id => purgingTaskIds.current.delete(id));
      // A failed cancel can leave an active task; restore both snapshot scopes.
      await refreshTaskSnapshot(() => false, undefined, false);
      setDownloadTab('all');
      setNotice({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
    } finally {
      ids.forEach(id => purgingTaskIds.current.delete(id));
      setDeletingTaskIds([]);
      purgeInProgressRef.current = false;
    }
  }

  useEffect(() => {
    if (searchLocation && (view !== 'cloud' || cloudPage !== searchLocation.drive.descriptor.provider ||
      !searchDrives.includes(searchLocation.drive))) setSearchLocation(null);
  }, [view, cloudPage, searchDrives, searchLocation]);

  function revealCloudHit(hit: CloudHit) {
    if (!searchDrives.includes(hit.drive)) return;
    setSearchLocation({ ...hit });
    setCloudPage(hit.drive.descriptor.provider);
    setView('cloud');
    setHeaderPanel(null);
  }

  function selectSearchResult(task: QueueTask) {
    setSelectedTaskId(task.id);
    revealQueueTask(task.id, taskTabForSearchResult(task));
  }

  function revealQueueTask(id: string, tab: TaskListTab = 'active') {
    setHeaderPanel(null);
    setSearchInput('');
    setView('downloads');
    setDownloadTab(tab);
    window.setTimeout(() => {
      Array.from(document.querySelectorAll<HTMLElement>('[data-task-id]'))
        .find((element) => element.dataset.taskId === id)
        ?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    }, 0);
  }

  function sortTaskColumn(field: QueueSortField) {
    const mode = `${field}-${taskSorts[downloadTab] === `${field}-asc` ? 'desc' : 'asc'}` as TaskSortMode;
    setTaskOrderPreferences(current => ({ sorts: { ...current.sorts, [downloadTab]: mode }, orders: { ...current.orders, [downloadTab]: sortTasks(visibleTasks, mode).map(task => task.id) } }));
  }
  function selectDownloadTab(tab: TaskListTab) {
    setDownloadTab(tab);
    setSelectedTaskId(null);
  }

  function acceptCloudDownload(value: unknown) {
    const outcome = value as TaskActionResult | undefined;
    if (outcome?.duplicate) {
      const task = outcome.queueTask ?? outcome.duplicate.task;
      applyTaskProjection(task);
      enqueueDuplicate(outcome.duplicate);
      return;
    }
    if (outcome?.queueTask) {
      addNewDownloadTask(outcome.queueTask);
      return;
    }
    const task = outcome?.task ?? value;
    if (!isQueueTask(task)) {
      throw new Error(t('download.error.invalidCloudResponse'));
    }
    addNewDownloadTask(task);
  }

  async function submitPreparedBatch(
    items: DownloadDraftItem[],
    destinationDirectory?: string,
    privateDownload = false,
    postProcessingNote?: string,
    network: TaskNetwork = 'follow',
  ) {
    let firstCreated = false;
    const acceptCreated = (task: QueueTask, newlyCreated = true) => {
      if (!newlyCreated) {
        applyTaskProjection(task);
        return;
      }
      addNewDownloadTask(task);
      if (firstCreated) return;
      firstCreated = true;
      rememberDownloadDirectory(destinationDirectory);
      revealQueueTask(task.id);
    };

    const outcomes = await Promise.allSettled(items.map(async (item) => {
      if (item.result?.browserShare) {
        const page = item.result.browserShare.page;
        pendingBrowserDirectories.current.set(page, destinationDirectory || effectiveDownloadDirectory(settingsRef.current));
        try { await openBrowserShare(item.result.browserShare.provider, page, destinationDirectory, privateDownload); }
        catch (error) { pendingBrowserDirectories.current.delete(page); throw error; }
        return { id: item.id, pending: true, message: t('cloud.browserShare.opened', { provider: cloudProviderLabel(item.result.browserShare.provider, t) }) };
      }
      if (item.result?.duplicate) {
        acceptCreated(item.result.duplicate.task, false);
        enqueueDuplicate(item.result.duplicate);
        return;
      }
      if (item.result?.task) {
        acceptCreated(item.result.task);
        return;
      }
      const prepared = item.result?.confirmation;
      if (!prepared) throw new Error(t('download.error.taskNotParsed', { input: item.input }));
      const ids = selectedResourceIds(item);
      if (prepared.video) {
        const failed = await submitVideoFormats(prepared.video, ids, destinationDirectory, privateDownload, acceptCreated, postProcessingNote, network);
        if (failed.length) return { id: item.id, resourceIds: failed.map(f => f.selectedId), message: failed[0].message };
        return;
      }
      if (prepared.taskId.startsWith('cloud-share://')) {
        const result = await confirmCloudShareDownload(
          prepared.taskId,
          ids,
          destinationDirectory,
          privateDownload,
          acceptCreated,
          postProcessingNote,
        );
        for (const outcome of result.outcomes) {
          const task = outcome.queueTask ?? outcome.task ?? outcome.duplicate?.task;
          if (task) acceptCreated(task, !outcome.duplicate);
          if (outcome.duplicate) enqueueDuplicate(outcome.duplicate);
        }
        if (result.failures.length) return { id: item.id, resourceIds: result.failures.map(f => f.selectedId), message: downloadErrorMessage(result.failures[0].message) };
        return;
      }
      const task = await confirmDownload(
        prepared.taskId,
        ids,
        destinationDirectory,
        privateDownload,
        postProcessingNote,
        isCloudSourceTask({ kind: 'file', source: prepared.taskId }) ? 'follow' : network,
      );
      if (!task) throw new Error(t('download.error.taskSubmissionFailed', { name: prepared.title || item.input }));
      acceptCreated(task);
    }));

    const failures = outcomes.flatMap<DraftSubmissionFailure>((outcome, index) => {
      if (outcome.status === 'fulfilled') return outcome.value ? [outcome.value] : [];
      const reason = outcome.reason;
      const message = reason instanceof Error
        ? reason.message
        : typeof reason === 'object' && reason !== null && 'message' in reason && typeof reason.message === 'string'
          ? reason.message
          : String(reason);
      return [{ id: items[index].id, message }];
    });
    return failures;
  }

  const hasGlobalFeedback = !engineState.available || sessionPersistenceWarning !== null;
  const pageFeedbackHost = hasGlobalFeedback ? null : headerFeedbackHost;
  const workspaceFeedback = (hasGlobalFeedback || view === 'downloads' || view === 'about') && (
          <StatusRegion key={hasGlobalFeedback ? 'global' : view} scope="header" message={!engineState.available ? engineState.retrying ? t('engine.starting') : t('engine.unavailable') : sessionPersistenceWarning ? t(sessionPersistenceWarning.operationSucceeded ? 'cloud.session.saveFailedAfterSuccess' : 'cloud.session.saveFailed', { name: cloudProviderLabel(sessionPersistenceWarning.provider, t) }) : notice?.message}
            kind={!engineState.available ? engineState.retrying ? 'working' : 'error' : sessionPersistenceWarning ? 'error' : notice?.kind}
            details={!engineState.available ? engineState.error : hasGlobalFeedback ? undefined : notice?.details}
            action={!engineState.available ? { label: t('engine.restart'), disabled: engineState.retrying, onClick: () => { setEngineState(current => ({ ...current, retrying: true })); void retryDownloadEngine().then(setEngineState).catch(error => setEngineState({ available: false, retrying: false, error: String(error) })); } } : undefined}
            onDismiss={engineState.available ? () => { if (sessionPersistenceWarning) setSessionPersistenceWarning(null); else pageNotice.clear(); } : undefined} />
  );
  const pageTitle = view === 'downloads' ? t('ui.workspace.tasks') : view === 'settings' ? t('navigation.settings') : view === 'about' ? t('navigation.about') : cloudPage === 'management' ? t('cloud.myDrives') : cloudProviderLabel(cloudPage, t);
  const startActions = selectionActions.filter(action => action.command === 'resume' || action.command === 'retry');
  const pauseAction = selectionActions.find(action => action.command === 'pause');
  const removeAction = selectionActions.find(action => action.command === 'delete');
  const categories = ['general', 'transfer', 'network', 'advanced'] as const;
  return (
    <TooltipProvider><main className={`app-shell v009-workspace${nativeWindowsFrame ? ' native-windows-frame' : ''}`} style={{ WebkitUserSelect: 'none', userSelect: 'none' }}>
      <aside className="workspace-sidebar">
        <div className="brand" data-tauri-drag-region={nativeWindowDrag ? undefined : 'deep'}>
          <BrandWordmark />
        </div>
        <nav id="primary-navigation" aria-label={t('navigation.primary')}>
          <button className={view === 'downloads' ? 'nav-active' : ''} aria-current={view === 'downloads' ? 'page' : undefined} onClick={() => setView('downloads')}><Icon name="list" /><span>{t('ui.workspace.tasks')}</span></button>
          <CloudNavigation providers={authorizedCloudProviders} activePage={view === 'cloud' ? cloudPage : null} onSelect={page => { setCloudPage(page); setView('cloud'); }} />
          <div className="nav-group"><div className={`nav-parent${view === 'settings' ? ' nav-active' : ''}`}>
            <button onClick={() => { setView('settings'); setSettingsExpanded(true); }}><Icon name="settings" /><span>{t('navigation.settings')}</span></button>
            <NavDisclosure name={t('navigation.settings')} controls="settings-navigation" expanded={settingsExpanded}
              onToggle={() => setSettingsExpanded(value => !value)} />
          </div><div id="settings-navigation" className="nav-branch" hidden={!settingsExpanded}>{categories.map(category => <button key={category} aria-current={view === 'settings' && category === settingsCategory ? 'page' : undefined} onClick={() => { setSettingsCategory(category); setView('settings'); }}>{t(`ui.workspace.${category}`)}</button>)}</div></div>
        </nav>
        <GettingStarted open={guideOpen} onOpenChange={setGuideOpen} onStart={startGuide} onDismiss={autoGuide ? dismissGuide : undefined} />
        <button type="button" className="nav-about" aria-current={view === 'about' ? 'page' : undefined} onClick={() => setView('about')}><Icon name="info" />{t('navigation.about')}{appUpdate ? <span title={t('navigation.newVersion')}>{t('navigation.updateBadge')}</span> : <span aria-hidden="true">v{version}</span>}</button>
      </aside>
      <div className="workspace-main">
        <header className="workspace-header" data-native-window-drag={nativeWindowDrag || undefined}>
          <div className="app-header-drag-space" data-tauri-drag-region={nativeWindowDrag ? undefined : true} aria-hidden="true" />
          <h1>{pageTitle}</h1>
          <div className="workspace-feedback" ref={setHeaderFeedbackHost} data-window-no-drag>{workspaceFeedback}</div>
          <div ref={searchDropTarget} className="workspace-top-actions" data-window-no-drag>
            <button type="button" className="vd-secondary open-search" aria-label={t('ui.workspace.search')} data-tooltip={t('ui.workspace.search') + ' · ⌘/Ctrl+K'} aria-keyshortcuts="Meta+K Control+K" aria-haspopup="dialog" onClick={() => setHeaderPanel('search')}><Icon name="search" /></button>
            <GlassActionButton type="button" className="open-new" aria-label={t('ui.workspace.new')} data-tooltip={t('ui.workspace.new') + ' · ⌘/Ctrl+N'} aria-keyshortcuts="Meta+N Control+N" aria-haspopup="dialog" onClick={() => setNewDownloadOpen(true)}><Icon name="plus" size={14} />{t('ui.workspace.new')}</GlassActionButton>
          </div>
          <div className="window-controls" aria-label={t('window.controls')}>
            <button aria-label={t('window.minimize')} title={t('window.minimize')} onClick={() => void runWindowAction('minimize')}><Icon name="minus" size={14} /></button>
            <button aria-label={t('window.maximizeRestore')} title={t('window.maximizeRestore')} onClick={() => void runWindowAction('maximize')}><Icon name="maximize" size={14} /></button>
            <button className="window-close" aria-label={t('dialog.close')} title={t('dialog.close')} onClick={() => void runWindowAction('hide')}><Icon name="close" size={14} /></button>
          </div>
        </header>
        <StartupNotice onNotice={message => downloadFeedback.publish(message, 'error')} />
        <div className="workspace-content">
        {view === 'downloads' && <section className="downloads-view">
          <header className="download-tabs">
            <div className="download-tab-list workspace-tab-list" role="tablist" aria-label={t('download.taskList')}>
              <button role="tab" aria-selected={downloadTab === 'all'} onClick={() => selectDownloadTab('all')}>{t('download.tabs.all')} <b>{allTasks.length}</b></button>
              <button role="tab" aria-selected={downloadTab === 'active'} onClick={() => selectDownloadTab('active')}>{t('download.tabs.active')} <b>{activeTasks.length}</b></button>
              <button role="tab" aria-selected={downloadTab === 'completed'} onClick={() => selectDownloadTab('completed')}>{t('download.tabs.doneShort')} <b>{completedTasks.length}</b></button>
              <button role="tab" aria-selected={downloadTab === 'failed'} onClick={() => selectDownloadTab('failed')}>{t('download.tabs.failedShort')} <b>{failedTasks.length}</b></button>
            </div>
          </header>
          <div className="queue-selection" role="group" aria-label={t('ui.workspace.selectionActions')}>
            <div className="queue-batch-actions" role="group" aria-label={t('ui.workspace.selected', { count: selectedTaskIds.length })}>
              <button type="button" className="vd-secondary" disabled={!startActions.length}
                title={startActions.map(action => action.tooltip).join(' · ') || undefined}
                onClick={async () => { for (const action of startActions) await executeDownloadAction(action.request); }}>
                <Icon name="play" size={15} />{t('download.action.startTasks')}
              </button>
              <button type="button" className="vd-secondary" disabled={!pauseAction} title={pauseAction?.tooltip}
                onClick={() => { if (pauseAction) void executeDownloadAction(pauseAction.request); }}>
                <Icon name="pause" size={15} />{t('download.action.pauseTasks')}
              </button>
              {selectedTaskIds.length > 0 && <>
                <span>{t('ui.workspace.selected', { count: selectedTaskIds.length })}</span>
                <button type="button" className="vd-text-button" disabled={!removeAction} onClick={() => { if (removeAction) void executeDownloadAction(removeAction.request); }}>{t('download.action.removeShort')}</button>
                <button type="button" className="vd-text-button" onClick={() => setSelectedTaskIds([])}>{t('ui.workspace.clearSelection')}</button>
              </>}
            </div>
            <div className="speed-summary" aria-label={t('download.currentSpeed')}><Icon name="arrowDown" size={14} /><strong>{currentSpeed}</strong></div>
            <div className="task-privacy-actions">
              {privacyVisibility.enabled && <button type="button" className="task-privacy-lock" aria-pressed={privacyVisibility.unlocked} aria-label={privacyVisibility.unlocked ? t('ui.workspace.hidePrivate') : t('ui.workspace.showPrivate')} title={privacyVisibility.unlocked ? t('ui.workspace.hidePrivate') : t('ui.workspace.showPrivate')} onClick={() => void togglePrivacyVisibility()}><PrivacyLockIcon unlocked={privacyVisibility.unlocked} /></button>}
              <TaskSortControl tab={downloadTab} value={taskSorts[downloadTab]} onChange={(mode) => setTaskOrderPreferences((current) => ({
                sorts: { ...current.sorts, [downloadTab]: mode },
                orders: mode === 'manual' && !current.orders[downloadTab].length
                  ? { ...current.orders, [downloadTab]: visibleTasks.map((task) => task.id) }
                  : current.orders,
              }))} privacyFilter={privacyTaskFilter} onPrivacyFilterChange={setPrivacyTaskFilter} showPrivacyFilter={privacyVisibility.unlocked} />
            </div>
          </div>
          <section className="queue-area">
            <DownloadQueue deletingTaskIds={deletingTaskIds} sortMode={taskSorts[downloadTab]} onColumnSort={sortTaskColumn} tasks={visibleTasks} privacyEnabled={settings.privacyDownloadEnabled === true} manualProxyAvailable={hasManualProxy(settings.proxy)} selectedTaskId={selectedTaskId} selectedTaskIds={selectedTaskIds} onSelect={() => {}} onSelectionChange={(ids) => setSelectedTaskIds([...ids])} onAction={executeDownloadAction} onReorder={(orderedTaskIds) => setTaskOrderPreferences((current) => ({
              sorts: { ...current.sorts, [downloadTab]: 'manual' },
              orders: {
                ...current.orders,
                [downloadTab]: mergeVisibleTaskOrder(
                  current.orders[downloadTab].length ? current.orders[downloadTab] : visibleTasks.map((task) => task.id),
                  visibleTasks.map((task) => task.id),
                  orderedTaskIds,
                ),
              },
            }))} />
          </section>
        </section>}
        <section className="view-panel" hidden={view !== 'cloud'}><CloudWorkspace feedbackHost={view === 'cloud' ? pageFeedbackHost : null} visible={view === 'cloud'} authorizedAccount={authorizedAccount} client={cloudClient} activePage={cloudPage} onPageChange={setCloudPage} onProvidersChange={setAuthorizedCloudProviders}
          onSearchDrivesChange={setSearchDrives} searchLocation={searchLocation} onReturnToSearch={() => setHeaderPanel('search')} onDownloadTask={acceptCloudDownload} onOpenNetworkSettings={() => { setSettingsCategory('network'); setSettingsExpanded(true); setView('settings'); }} privacyDownloadEnabled={settings.privacyDownloadEnabled ?? false} /></section>
        <section hidden={view !== 'settings'} className="view-panel settings-view-panel"><SettingsPanel feedbackHost={view === 'settings' ? pageFeedbackHost : null} category={settingsCategory} onCategoryChange={setSettingsCategory} hideNavigation initial={settings} onChange={saveSettings} directoryOptions={directoryOptions} browseDirectory={browseDownloadDirectory} browseVideoCookieFile={browseVideoCookieFile} saveAiSettings={saveAiConfiguration} loadAiModels={listAiModels} configurePrivacyDownload={savePrivacyConfiguration} configureAgentAccess={saveAgentConfiguration} /></section>
        {view === 'about' && <section className="view-panel about-view-panel" aria-label={t('about.title')}><button type="button" className="replay-guide" onClick={() => setGuideOpen(true)}>{t('ui.workspace.guideReplay')}</button><AboutPanel hideFeedback icon={resolvedTheme === 'dark' ? darkMintIcon : mintWhiteIcon} update={appUpdate} checkStatus={appUpdateStatus} openUpdateFailed={openUpdateFailed} onCheckUpdate={() => { void checkUpdates(); }} onOpenUpdate={(update) => { void openAppUpdate(update); }} /></section>}
        </div>

      </div>
      <TaskSearchDialog open={headerPanel !== null} initialCloud={headerPanel === 'drive-search'} query={searchInput} tasks={taskSearchResults} onQuery={setSearchInput} onSelect={selectSearchResult}
        drives={searchDrives} searchNames={cloudClient.searchCloudNames} returning={!!searchLocation}
        onReveal={revealCloudHit} onManage={() => { setCloudPage('management'); setView('cloud'); }}
        onClose={() => { setHeaderPanel(null); setSearchLocation(null); }} />
      {authorizationDescriptor && <CloudAuthorizationDialog descriptor={authorizationDescriptor} client={cloudClient} onAuthorized={account => closeDraftAuthorization(account)} onClose={() => closeDraftAuthorization()} />}
      {confirmation && <ParseConfirmDialog key={confirmationGeneration.current} result={confirmation} downloadDirectory={effectiveDownloadDirectory(settings)} directoryOptions={directoryOptions} browseDirectory={browseDownloadDirectory} privacyEnabled={settings.privacyDownloadEnabled ?? false} onConfirm={confirm} onSelectionChange={(selectedIds) => setConfirmation((current) => current ? {
        ...current,
        resources: current.resources.map((resource) => ({ ...resource, selected: selectedIds.includes(resource.id) }))
      } : current)} onClose={dismissConfirmation} />}
      <Dialog open={privacyUnlockOpen} title={t('ui.workspace.showPrivate')} onClose={() => { if (!privacyUnlocking) setPrivacyUnlockOpen(false); }} initialFocusRef={privacyUnlockPassword} className="privacy-visibility-dialog">
        <form onSubmit={event => { event.preventDefault(); void unlockPrivateTasks(); }}>
          <label>{t('settings.privacy.password')}<input ref={privacyUnlockPassword} type="password" autoComplete="current-password" aria-label={t('settings.privacy.password')} disabled={privacyUnlocking} /></label>
          <StatusRegion scope="dialog" message={privacyUnlockError ?? undefined} kind="error" />
          <div className="privacy-visibility-actions"><button type="button" className="vd-secondary" onClick={() => setPrivacyUnlockOpen(false)} disabled={privacyUnlocking}>{t('dialog.cancel')}</button><button className="vd-primary" type="submit" disabled={privacyUnlocking}>{privacyUnlocking ? t('privacy.unlocking') : t('ui.workspace.showPrivate')}</button></div>
        </form>
      </Dialog>
      {duplicate && <DuplicateDownloadDialog
        task={duplicate.task}
        busy={resolvingDuplicateId === duplicate.task.id}
        error={duplicateError}
        state={duplicate.state}
        onShowExisting={() => {
          const task = findQueueTask(tasksRef.current, duplicate.task.id) ?? duplicate.task;
          dismissDuplicate(duplicate.task.id);
          revealQueueTask(task.id, taskTabForSearchResult(task));
        }}
        onOpenDirectory={() => void openDuplicateDirectory()}
        onResolve={(action) => void resolveDuplicate(action)}
        onRestartMissing={() => void resolveDuplicate('restart_missing')}
        onClose={() => dismissDuplicate(duplicate.task.id)}
      />}
      <NewDownloadDialog open={newDownloadOpen} showGuide={autoGuide || !!composerGuide} guideTopic={composerGuide} onDismissGuide={dismissGuide} inputRequestId={inputRequestId} onAuthorize={authorizeDraftProvider} placement="modal" initialInput={newDownloadInput} initialVideos={preparedVideos} browserShareSignals={browserShareSignals} onScan={scanDownloadInputs} onParse={(input, accessCode, probeVideo, network) => network ? parseDownload(input, accessCode, true, probeVideo, network) : probeVideo !== undefined ? parseDownload(input, accessCode, true, probeVideo) : parseDownload(input, accessCode, true)} onDiscardPrepared={discardPreparedDownload} onSubmitBatch={submitPreparedBatch} downloadDirectory={effectiveDownloadDirectory(settings)}
        directoryOptions={directoryOptions}
        browseDirectory={browseDownloadDirectory} privacyEnabled={settings.privacyDownloadEnabled ?? false} onClose={() => { setNewDownloadOpen(false); setComposerGuide(undefined); }} />
      {detailsTask && <TaskDetailsDialog key={detailsTask.id} task={detailsTask} disabled={taskIsBeingDeleted(detailsTask.id)} onApplyFileSelection={applyDetailFileSelection} onClose={() => setDetailsTaskId(null)} />}
      {pendingPurgeTasks.length > 0 && <RemoveTaskDialog taskNames={pendingPurgeTasks.map(displayTaskName)} onConfirm={(deleteFiles) => void confirmTaskRemoval(deleteFiles)} onClose={() => setPendingPurgeTaskIds(null)} />}

    </main></TooltipProvider>
  );
}
