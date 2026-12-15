export type TaskStatus = 'draft' | 'parsing' | 'awaiting_user' | 'queued' | 'downloading' | 'processing' | 'completed' | 'failed' | 'cancelled' | 'recycled' | 'paused';
export type TaskKind = 'file' | 'folder' | 'magnet' | 'torrent' | 'ed2k' | 'ftp' | 'hls' | 'dash' | 'cloud' | 'web_video';
export type DuplicateDownloadState = 'existing_active' | 'resume_available' | 'completed_files_present' | 'completed_files_missing' | 'overwrite_required';
export type TaskCommand = 'pause' | 'resume' | 'cancel' | 'retry' | 'retry_direct' | 'retry_proxy' | 'reauthorize' | 'reopen_share' | 'retry_cleanup' | 'open_directory' | 'open_file' | 'play_videos' | 'copy_link' | 'details' | 'delete' | 'move_to_private' | 'move_to_normal';
export type BtFileAction = 'pause' | 'resume' | 'exclude';
export type BtFileIntent = 'included' | 'paused' | 'excluded';

/** A task's own network choice; `follow` uses the proxy settings. */
export type TaskNetwork = 'follow' | 'direct' | 'proxy';

export interface QueueTask {
  id: string;
  name: string;
  kind: TaskKind;
  status: TaskStatus;
  progress: number;
  speed?: string;
  download_speed?: number;
  upload_speed?: number;
  size?: string;
  eta?: string;
  eta_seconds?: number;
  connections?: number;
  discovered_nodes?: number;
  statusMessage?: string;
  source?: string;
  children?: readonly QueueTask[];
  error?: string;
  failure_code?: string;
  reauthorization_required?: boolean;
  cleanup_pending?: boolean;
  aria_gid?: string;
  followed_by_gid?: string;
  metadata_gid?: string;
  total_length?: number;
  completed_length?: number;
  aria_error_code?: string;
  created_at?: number;
  updated_at?: number;
  completed_at?: number;
  p2p_sharing?: boolean;
  is_private?: boolean;
  post_processing_note?: string;
  output_directory?: string;
  network?: TaskNetwork;
  files?: readonly DownloadFile[];
  file_index?: number;
  selected?: boolean;
}

/**
 * Permissive input shape for the task event boundary. Normalized UI state
 * always uses QueueTask and therefore exposes only the current wire names.
 */
export interface QueueTaskInput extends Omit<QueueTask, 'children'> {
  children?: readonly QueueTaskInput[];
  speedBytes?: number;
  completedAt?: number;
  isPrivate?: boolean;
}

export interface DownloadFile {
  index: number;
  path: string;
  /** Backend-resolved path relative to the resource root; never an output-directory path. */
  resource_relative_path?: string;
  /** Persistent user intent; selected describes only the current engine selection. */
  intent?: BtFileIntent;
  length: number;
  completed_length: number;
  selected: boolean;
}

export interface DuplicateDownload {
  task: QueueTask;
  state: DuplicateDownloadState;
}

export interface TaskActionResult {
  task?: QueueTask;
  duplicate?: DuplicateDownload;
  /** Durable cloud-directory actions return their authoritative recursive root here. */
  queueTask?: QueueTask;
}

export interface DeleteTasksOutcome {
  outcomes: Array<{ taskId: string; deleted: boolean; error?: string }>;
}

export interface CloudShareBatchFailure {
  selectedId: string;
  code: string;
  message: string;
}

export interface CloudShareBatchResult {
  outcomes: TaskActionResult[];
  failures: CloudShareBatchFailure[];
}

export interface DownloadGlobalStat {
  download_speed: number;
  upload_speed: number;
  num_active: number;
  num_waiting?: number;
  num_stopped?: number;
  num_stopped_total?: number;
}

export interface XunleiEngineStatus {
  detected: boolean;
  available: boolean;
  version?: string;
  reason?: 'not_installed' | 'unsupported_version' | 'unavailable' | 'unsupported_platform';
}

export interface DownloadEngineState {
  available: boolean;
  retrying: boolean;
  error?: string;
}

export interface ConfirmResource {
  id: string;
  name: string;
  size: string;
  selected: boolean;
  index?: number;
}

export interface VideoFormat {
  id: string;
  videoId?: string;
  videoIndex?: number;
  videoCount?: number;
  width: number;
  height: number;
  ext: string;
  bytes: number | null;
  estimated: boolean;
}

export interface VideoPreview {
  previewId: string;
  mediaId: string;
  pageUrl: string;
  title: string;
  site: string;
  duration: number | null;
  thumbnail: string | null;
  formats: VideoFormat[];
}

export interface ParseResult {
  video?: VideoPreview;
  taskId: string;
  title?: string;
  requiresConfirmation: boolean;
  resources: ConfirmResource[];
  processing: string[];
  discoveredPassword?: string;
  isBitTorrent?: boolean;
  /** True when a cloud share's root is a folder rather than one file. */
  shareRootDirectory?: boolean;
  /** True only until the complete selectable file list is available. */
  fileListPending?: boolean;
}

export type DownloadInputKind = 'direct' | 'web_video' | 'ed2k' | 'ftp' | 'hls' | 'dash' | 'magnet' | 'torrent' | 'thunder' | 'cloud_share' | 'quark_share' | 'pik_pak_share';

export type ScanDownloadResult =
  | { input: string; valid: true; kind: DownloadInputKind; canProbeVideo?: boolean; message?: never }
  | { input: string; valid: false; kind?: never; message: string };

export interface ScanDownloadProgress {
  entries: ScanDownloadResult[];
  pending: string[];
}

export type CloudShareProvider = 'quark' | 'pikpak' | 'baidu' | 'tianyi' | 'aliyun' | 'xunlei' | 'uc' | 'mega' | 'gdrive' | 'onedrive' | 'gofile';

export interface CloudShareAccessCodeRequired {
  provider: CloudShareProvider;
  message: string;
}

/** A resumable share parse; authorization does not create a download. */
export interface CloudShareAuthorizationRequired {
  provider: CloudShareProvider;
  reason: 'not_authorized' | 'credentials_expired' | 'web_auth_required';
}

export interface BrowserShareOpened {
  provider: CloudShareProvider;
  /** The canonical share page the window shows; capture events name the same page. */
  page: string;
}

export type ParseDownloadResult =
  | { task: QueueTask; confirmation?: never; shareAccessCodeRequired?: never; duplicate?: never; videos?: never; browserShare?: never; shareAuthorizationRequired?: never }
  | { confirmation: ParseResult; task?: never; shareAccessCodeRequired?: never; duplicate?: never; videos?: never; browserShare?: never; shareAuthorizationRequired?: never }
  | { shareAccessCodeRequired: CloudShareAccessCodeRequired; task?: never; confirmation?: never; duplicate?: never; videos?: never; browserShare?: never; shareAuthorizationRequired?: never }
  | { duplicate: DuplicateDownload; task?: never; confirmation?: never; shareAccessCodeRequired?: never; videos?: never; browserShare?: never; shareAuthorizationRequired?: never }
  | { videos: VideoPreview[]; task?: never; confirmation?: never; shareAccessCodeRequired?: never; duplicate?: never; browserShare?: never; shareAuthorizationRequired?: never }
  /** A share that needs a browser capture after destination/privacy confirmation. */
  | { browserShare: BrowserShareOpened; task?: never; confirmation?: never; shareAccessCodeRequired?: never; duplicate?: never; videos?: never; shareAuthorizationRequired?: never }
  | { shareAuthorizationRequired: CloudShareAuthorizationRequired; task?: never; confirmation?: never; shareAccessCodeRequired?: never; duplicate?: never; videos?: never; browserShare?: never };

export type ProxyProtocol = 'http' | 'https';
export type LauncherVisibility = 'always' | 'downloading' | 'hidden';

export type ProxyMode = 'system' | 'manual' | 'direct';

export interface ProxySettings {
  /** Manual proxy. Ignored when `direct` is set. */
  enabled: boolean;
  /** Use no proxy at all, not even the system or environment proxy. */
  direct?: boolean;
  protocol: ProxyProtocol;
  host: string;
  port: number;
  username: string;
  password: string;
}

export interface AiSettings {
  enabled: boolean;
  baseUrl: string;
  model: string;
  apiKeyConfigured: boolean;
}

export interface AiSettingsInput {
  enabled: boolean;
  baseUrl: string;
  model: string;
  /** Empty keeps an already saved local secret unchanged. */
  apiKey: string;
}

export interface MagnetMetadataSettings {
  enabled: boolean;
  baseUrl: string;
}

export interface Aria2Settings {
  rpcPort: number;
  rpcToken: string;
  maxConcurrentDownloads: number;
  maxConnectionsPerServer: number;
  btSeedRatio: number;
  debugLogging: boolean;
  overallDownloadLimit: number;
  p2pUploadLimit: number;
}

export interface AgentCloudGrant {
  provider: import('./cloudTypes').CloudProvider;
  accountId: string;
  accountLabel?: string;
}

export interface AgentConnectionInfo {
  executablePath: string;
  executableExists: boolean;
  configJson: string;
  installationPrompt: string;
}

export interface AgentAccessSettings {
  enabled: boolean;
  allowedDirectories: string[];
  uploadDirectories: string[];
  cloudGrants: AgentCloudGrant[];
}

export interface AppSettings {
  xunleiNativeEnabled?: boolean;
  /** Fixed default; creating a task never overwrites this value. */
  downloadDirectory: string;
  lastDownloadDirectory?: string;
  useLastDownloadDirectory?: boolean;
  launcherVisibility: LauncherVisibility;
  proxy: ProxySettings;
  videoCookieFile?: string;
  ai: AiSettings;
  magnetMetadata: MagnetMetadataSettings;
  aria2: Aria2Settings;
  deleteTransferredShareFilesAfterDownload: boolean;
  downloadStatusNotifications?: boolean;
  associateDownloadLinks?: boolean;
  privacyDownloadEnabled?: boolean;
  privacyPasswordConfigured?: boolean;
  agentAccess?: AgentAccessSettings;
  cloudUploadLimit?: number;
}

export interface PrivacyTaskVisibility {
  enabled: boolean;
  unlocked: boolean;
}

export interface AppUpdate {
  version: string;
  notes: string;
  downloadUrl: string;
}
