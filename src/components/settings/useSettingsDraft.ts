import { useEffect, useRef, useState } from 'react';
import type { AppSettings, Aria2Settings } from '../../lib/types';

export type SettingsPatch = Partial<Omit<AppSettings, 'aria2'>> & { aria2?: Partial<Aria2Settings> };
export type SettingsGroupId = 'directory' | 'desktop' | 'integration' | 'cleanup' | 'concurrency' | 'bt' | 'bandwidth' | 'proxy' | 'cookie' | 'rpc' | 'logging' | 'xunlei';
export type SaveSettings = (settings: AppSettings, patch?: SettingsPatch) => void | AppSettings | Promise<void | AppSettings>;

export function mergeSettingsPatch(settings: AppSettings, patch: SettingsPatch): AppSettings {
  return { ...settings, ...patch, aria2: { ...settings.aria2, ...patch.aria2 } };
}

function groupPatch(settings: AppSettings, group: SettingsGroupId): SettingsPatch {
  const { aria2 } = settings;
  switch (group) {
    case 'directory': return { downloadDirectory: settings.downloadDirectory, useLastDownloadDirectory: settings.useLastDownloadDirectory ?? false };
    case 'desktop': return { launcherVisibility: settings.launcherVisibility, downloadStatusNotifications: settings.downloadStatusNotifications ?? true };
    case 'integration': return { associateDownloadLinks: settings.associateDownloadLinks ?? true };
    case 'cleanup': return { deleteTransferredShareFilesAfterDownload: settings.deleteTransferredShareFilesAfterDownload };
    case 'concurrency': return { aria2: { maxConcurrentDownloads: aria2.maxConcurrentDownloads, maxConnectionsPerServer: aria2.maxConnectionsPerServer } };
    case 'bt': return { aria2: { btSeedRatio: aria2.btSeedRatio } };
    case 'bandwidth': return { aria2: { overallDownloadLimit: aria2.overallDownloadLimit, p2pUploadLimit: aria2.p2pUploadLimit }, cloudUploadLimit: settings.cloudUploadLimit ?? 0 };
    case 'proxy': return { proxy: settings.proxy };
    case 'cookie': return { videoCookieFile: settings.videoCookieFile ?? '' };
    case 'rpc': return { aria2: { rpcPort: aria2.rpcPort, rpcToken: aria2.rpcToken } };
    case 'xunlei': return { xunleiNativeEnabled: settings.xunleiNativeEnabled ?? true };
    case 'logging': return { aria2: { debugLogging: aria2.debugLogging } };
  }
}

/** Keep dirty groups across navigation and external saves; serialize only confirmed patches. */
export function useSettingsDraft(initial: AppSettings, onSave: SaveSettings) {
  const [draft, setDraft] = useState(initial);
  const draftRef = useRef(initial);
  const confirmed = useRef(initial);
  const dirty = useRef(new Set<SettingsGroupId>());
  const revisions = useRef(new Map<SettingsGroupId, number>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const [saving, setSaving] = useState<SettingsGroupId | null>(null);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  function replace(next: AppSettings) {
    draftRef.current = next;
    setDraft(next);
  }

  useEffect(() => {
    confirmed.current = initial;
    let next = initial;
    dirty.current.forEach(group => { next = mergeSettingsPatch(next, groupPatch(draftRef.current, group)); });
    replace(next);
  }, [initial]);

  function edit(group: SettingsGroupId, patch: SettingsPatch) {
    dirty.current.add(group);
    revisions.current.set(group, (revisions.current.get(group) ?? 0) + 1);
    replace(mergeSettingsPatch(draftRef.current, patch));
  }

  function save(group: SettingsGroupId, override?: SettingsPatch): Promise<AppSettings> {
    if (override) edit(group, override);
    const patch = groupPatch(draftRef.current, group);
    const revision = revisions.current.get(group);
    const operation = queue.current.catch(() => undefined).then(async () => {
      setSaving(group);
      try {
        const next = mergeSettingsPatch(confirmed.current, patch);
        const returned = await onSaveRef.current(next, patch);
        const saved = returned ?? mergeSettingsPatch(confirmed.current, patch);
        confirmed.current = saved;
        if (revision === revisions.current.get(group)) dirty.current.delete(group);
        let merged = saved;
        dirty.current.forEach(key => { merged = mergeSettingsPatch(merged, groupPatch(draftRef.current, key)); });
        replace(merged);
        return saved;
      } finally { setSaving(null); }
    });
    queue.current = operation;
    return operation;
  }

  return { draft, edit, save, saving, isDirty: (group: SettingsGroupId) => dirty.current.has(group) };
}
