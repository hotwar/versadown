import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ConfirmResource, ParseDownloadResult, ScanDownloadProgress, ScanDownloadResult, VideoFormat, VideoPreview } from '../lib/types';
import { videoConfirmation, preferredVideoFormatIds } from '../lib/webVideo';
import { taskFileResourcePath } from '../lib/taskFileTree';
import { t } from '../i18n';
import { cloudProviderLabel } from '../i18n/cloudProviderLabel';

export type DownloadDraftStatus = 'parsing' | 'ready' | 'access_code_required' | 'authorization_required' | 'failed' | 'browser_share';

export interface DownloadDraftItem {
  id: string;
  input: string;
  kind?: string;
  canProbeVideo?: boolean;
  probeVideo?: boolean;
  status: DownloadDraftStatus;
  selected: boolean;
  result?: ParseDownloadResult;
  error?: string;
  /** Stable key of the last parse failure, when the backend reported one. */
  errorCode?: string;
  /** Neutral hint for a `browser_share` draft; it is not an error. */
  note?: string;
  accessCode: string;
  expanded: boolean;
  submitted: boolean;
  completedVideoSizes?: ReadonlySet<string>;
  videoMediaId?: string;
  generation: number;
}

interface Options {
  scan(input: string, onProgress?: (progress: ScanDownloadProgress) => void): Promise<ScanDownloadResult[]>;
  prepare(input: string, accessCode?: string, probeVideo?: boolean): Promise<ParseDownloadResult>;
  discard(reference: string): Promise<void>;
  concurrency?: number;
  videoConcurrency?: number;
}

export interface DraftSubmissionFailure {
  id: string;
  message: string;
  resourceIds?: string[];
  /** The browser owns the next step; retain the row without presenting an error. */
  pending?: boolean;
}

type WorkItem = { id: string; generation: number; accessCodeRetry?: boolean; superseded?: string; videos?: VideoPreview[] };

function sizeKey(format: VideoFormat): string {
  return `${format.videoId ?? format.videoIndex ?? ''}:${format.width}x${format.height}`;
}

// Extractor format IDs can change when a preview expires. Keep completed
// resolutions out of this draft even if the refreshed list uses different IDs.
function refreshVideoSelection(result: ParseDownloadResult, previous: DownloadDraftItem): ParseDownloadResult {
  const next = result.confirmation;
  const old = previous.result?.confirmation;
  if (!next?.video || (!old?.video && !previous.completedVideoSizes?.size)) return result;
  const formats = next.video.formats.filter(f => !previous.completedVideoSizes?.has(sizeKey(f)));
  if (!formats.length) throw new Error(t('video.error.formatGone'));
  const oldIds = new Set(old?.resources.filter(r => r.selected).map(r => r.id));
  const oldSizes = old?.video && new Set(old.video.formats.filter(f => oldIds.has(f.id)).map(sizeKey));
  const selected = oldSizes ? new Set(formats.filter(f => oldSizes.has(sizeKey(f))).map(f => f.id)) : preferredVideoFormatIds(formats);
  const available = new Set(formats.map(f => f.id));
  const resources = next.resources.filter(r => available.has(r.id)).map(r => ({ ...r, selected: selected.has(r.id) }));
  return { confirmation: { ...next, video: { ...next.video, formats }, resources } };
}

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

function errorCode(reason: unknown): string | undefined {
  return reason instanceof Error && 'code' in reason && typeof reason.code === 'string' ? reason.code : undefined;
}

function isRejectedAccessCode(message: string): boolean {
  return /(?:访问码|分享码).*(?:错误|不正确|缺失)|提取码.*(?:错误|不正确|失败|缺失)/.test(message);
}

function resultReferences(result?: ParseDownloadResult): string[] {
  if (result?.videos) return result.videos.map(video => 'video-page:' + video.previewId);
  const reference = result?.confirmation?.taskId ?? result?.task?.id;
  return reference ? [reference] : [];
}

function hasRelativeDirectoryPath(path: string): boolean {
  if (/^(?:[a-z]:)?[\\/]/i.test(path)) return false;
  return path.split(/[\\/]/).filter(Boolean).length > 1;
}

export function hasExpandableResourceTree(resources: readonly Pick<ConfirmResource, 'name'>[]): boolean {
  return resources.length > 1 || resources.some(resource => hasRelativeDirectoryPath(resource.name));
}

export function canExpandDownloadDraft(result: ParseDownloadResult): boolean {
  if (result.confirmation?.video) return false;
  const task = result.task ?? result.duplicate?.task;
  if (task?.kind === 'folder') return true;
  const resources = result.confirmation?.resources
    ?? task?.files?.map(file => ({ name: taskFileResourcePath(file) }))
    ?? [];
  return hasExpandableResourceTree(resources);
}

export function selectedResourceIds(item: DownloadDraftItem): string[] {
  return item.result?.confirmation?.resources
    .filter(resource => resource.selected)
    .map(resource => resource.id) ?? [];
}

/** A row is actionable only when its actual parse result is ready to submit. */
export function isDraftReady(item: DownloadDraftItem): boolean {
  return !item.submitted && (item.status === 'ready' || item.status === 'browser_share')
    && !(item.result?.confirmation?.isBitTorrent && !item.result.confirmation.resources.length);
}

export function isDraftSubmittable(item: DownloadDraftItem): boolean {
  if (!isDraftReady(item)) return false;
  const resources = item.result?.confirmation?.resources;
  return !resources?.length || resources.some(resource => resource.selected);
}

function withResources(item: DownloadDraftItem, resources: ConfirmResource[], selected: boolean): DownloadDraftItem {
  const confirmation = item.result!.confirmation!;
  return { ...item, selected, result: { confirmation: { ...confirmation, resources } } };
}

// An item with files mirrors its files like a tri-state checkbox: picking any
// file selects the item, and toggling the item selects or clears every file.
function toggledItem(item: DownloadDraftItem): DownloadDraftItem {
  const resources = item.result?.confirmation?.resources ?? [];
  if (item.result?.confirmation?.video) {
    const preferred = preferredVideoFormatIds(item.result.confirmation.video.formats);
    const choices = resources.some(r => r.selected) ? resources : resources.map(r => ({ ...r, selected: preferred.has(r.id) }));
    return withResources(item, choices, !item.selected);
  }
  if (!resources.length) return { ...item, selected: !item.selected };
  const selected = !(item.selected && resources.every(resource => resource.selected));
  return withResources(item, resources.map(resource => ({ ...resource, selected })), selected);
}

export function useDownloadDraftBatch({ scan, prepare, discard, concurrency = 4, videoConcurrency = 8 }: Options) {
  const [items, setItems] = useState<DownloadDraftItem[]>([]);
  const itemsRef = useRef<DownloadDraftItem[]>([]);
  const queueRef = useRef<WorkItem[]>([]);
  const activeRef = useRef({ video: 0, ordinary: 0 });
  const sessionRef = useRef(0);
  const appendSequenceRef = useRef(0);
  const consumedVideosRef = useRef(new WeakSet<VideoPreview[]>());

  const replaceItems = useCallback((update: (current: DownloadDraftItem[]) => DownloadDraftItem[]) => {
    const next = update(itemsRef.current);
    itemsRef.current = next;
    setItems(next);
  }, []);

  const pumpRef = useRef<() => void>(() => {});
  pumpRef.current = () => {
    const limits = { video: Math.max(1, videoConcurrency), ordinary: Math.max(1, concurrency) };
    // Video metadata can use more slots without increasing share/file requests.
    // Keep the entire batch bounded and let either lane pass a full other lane.
    while (activeRef.current.video + activeRef.current.ordinary < Math.max(limits.video, limits.ordinary)) {
      const index = queueRef.current.findIndex(work => {
        const item = itemsRef.current.find(candidate => candidate.id === work.id && candidate.generation === work.generation);
        return !item || activeRef.current[item.probeVideo ? 'video' : 'ordinary'] < limits[item.probeVideo ? 'video' : 'ordinary'];
      });
      if (index < 0) break;
      const [work] = queueRef.current.splice(index, 1);
      const item = itemsRef.current.find(candidate => candidate.id === work.id && candidate.generation === work.generation);
      if (!item) continue;
      const lane = item.probeVideo ? 'video' : 'ordinary';
      activeRef.current[lane] += 1;
      const prepareItem = async () => {
        if (work.videos) return { videos: work.videos };
        if (work.superseded) {
          await discard(work.superseded);
          // A removed or closed draft must not start a second extraction.
          if (!itemsRef.current.some(candidate => candidate.id === work.id && candidate.generation === work.generation)) return;
          replaceItems(current => current.map(candidate => candidate.id === work.id ? { ...candidate, result: undefined } : candidate));
        }
        const accessCode = item.accessCode.trim() || undefined;
        if (item.probeVideo) return prepare(item.input, accessCode, true);
        if (item.canProbeVideo && item.probeVideo === false) return prepare(item.input, accessCode, false);
        return prepare(item.input, accessCode);
      };
      void prepareItem()
        .then(result => {
          if (!result) return;
          const current = itemsRef.current.find(candidate => candidate.id === work.id && candidate.generation === work.generation);
          if (!current) {
            for (const reference of resultReferences(result)) void discard(reference).catch(() => undefined);
            return;
          }
          let prepared: ParseDownloadResult[];
          try {
            if (result.videos) {
              // Refresh only this media item. Siblings already have independent
              // selections and may have been submitted or removed.
              const videos = item.videoMediaId === undefined ? result.videos : result.videos.filter(video => video.mediaId === item.videoMediaId);
              if (!videos.length) throw new Error(t('video.error.formatGone'));
              prepared = videos.map(video => refreshVideoSelection({ confirmation: videoConfirmation(video) }, item));
              for (const video of result.videos) {
                if (!videos.includes(video)) void discard('video-page:' + video.previewId).catch(() => undefined);
              }
            } else {
              prepared = [refreshVideoSelection(result, item)];
            }
          } catch (error) {
            for (const reference of resultReferences(result)) void discard(reference).catch(() => undefined);
            throw error;
          }
          replaceItems(current => current.flatMap(candidate => {
            if (candidate.id !== work.id || candidate.generation !== work.generation) return [candidate];
            return prepared.map((next, index): DownloadDraftItem => {
              if (next.shareAuthorizationRequired) {
                return { ...candidate, result: next, status: 'authorization_required', error: undefined, note: undefined };
              }
              if (next.shareAccessCodeRequired) {
                return { ...candidate, result: next, status: 'access_code_required', error: next.shareAccessCodeRequired.message };
              }
              if (next.browserShare) {
                // Choose destination and privacy before opening the capture window.
                return { ...candidate, result: next, status: 'browser_share', error: undefined, note: t('cloud.browserShare.ready', { provider: cloudProviderLabel(next.browserShare.provider, t) }) };
              }
              return {
                ...candidate,
                id: index === 0 ? candidate.id : `${candidate.id}-video-${index}`,
                videoMediaId: next.confirmation?.video?.mediaId,
                result: next,
                selected: candidate.selected && (!next.confirmation?.video || next.confirmation.resources.some(r => r.selected)),
                status: 'ready',
                error: undefined,
                errorCode: undefined,
                expanded: candidate.expanded || canExpandDownloadDraft(next),
              };
            });
          }));
        })
        .catch(reason => {
          const message = errorMessage(reason);
          replaceItems(current => current.map(candidate => {
            if (candidate.id !== work.id || candidate.generation !== work.generation) return candidate;
            if (work.accessCodeRetry && isRejectedAccessCode(message)) {
              return { ...candidate, status: 'access_code_required', accessCode: '', error: message };
            }
            return { ...candidate, status: 'failed', selected: candidate.probeVideo ? false : candidate.selected, error: message, errorCode: errorCode(reason) };
          }));
        })
        .finally(() => {
          activeRef.current[lane] -= 1;
          pumpRef.current();
        });
    }
  };

  // Detach the drafts synchronously so late scans and parse results cannot
  // re-enter a closed/replaced dialog. In-flight completions release their own references.
  const discardAll = useCallback(async (sessionItem?: string) => {
    if (sessionItem && !sessionItem.startsWith(`${sessionRef.current}-`)) return;
    ++sessionRef.current;
    const abandoned = itemsRef.current.filter(item => !item.submitted);
    itemsRef.current = [];
    setItems([]);
    queueRef.current = [];
    const references = abandoned.flatMap(item => resultReferences(item.result));
    await Promise.allSettled([...new Set(references)].map(reference => discard(reference)));
  }, [discard]);

  const discardAllRef = useRef(discardAll);
  discardAllRef.current = discardAll;
  useEffect(() => () => { void discardAllRef.current(); }, []);

  const start = useCallback(async (input: string, videos?: VideoPreview[], append = false) => {
    if (!append) void discardAll();
    // Prepared previews transfer ownership once. Reopening or replaying an
    // effect must extract fresh IDs after the previous session released them.
    const preparedVideos = videos && !consumedVideosRef.current.has(videos) ? videos : undefined;
    if (preparedVideos) consumedVideosRef.current.add(preparedVideos);
    const session = sessionRef.current;
    const idPrefix = append ? `${session}-append-${++appendSequenceRef.current}` : `${session}`;
    if (!append) setItems([]);
    if (!input.trim()) return;
    const ids = new Map<number, string>();
    const released = new Set<string>();
    let finished = false;
    const receive = ({ entries, pending }: ScanDownloadProgress) => {
      if (finished || session !== sessionRef.current) return;
      const waiting = new Set(pending);
      const next = [...itemsRef.current];
      const work: WorkItem[] = [];
      for (const [position, entry] of entries.entries()) {
        let id = ids.get(position);
        let index = id ? next.findIndex(item => item.id === id) : -1;
        // Scan snapshots retain entry order, including repeated URLs. Keep
        // each row independent and never restore a removed or queued row.
        if (id && (index < 0 || released.has(id))) continue;
        if (!id) {
          id = `${idPrefix}-${position}`;
          ids.set(position, id);
          index = next.length;
          next.push({ id, input: entry.input, status: 'parsing', selected: entry.valid,
            accessCode: '', expanded: false, submitted: false, generation: 0 });
        }
        const item = next[index];
        next[index] = {
          ...item,
          kind: entry.valid ? entry.kind : undefined,
          canProbeVideo: entry.valid && entry.canProbeVideo,
          probeVideo: entry.valid && (entry.kind === 'web_video' || Boolean(entry.canProbeVideo)),
          status: entry.valid ? 'parsing' : 'failed',
          selected: item.selected && entry.valid,
          error: entry.valid ? undefined : entry.message,
        };
        if (!waiting.has(entry.input)) {
          released.add(id);
          if (entry.valid) work.push({ id, generation: item.generation, videos: preparedVideos });
        }
      }
      itemsRef.current = next;
      setItems(next);
      queueRef.current.push(...work);
      pumpRef.current();
    };
    try {
      const entries: ScanDownloadResult[] = preparedVideos ? [{ input, valid: true, kind: 'web_video' }] : await scan(input, receive);
      receive({ entries: entries.length ? entries : [{ input, valid: false, message: t('download.noSupportedLinks') }], pending: [] });
    } catch (error) {
      if (session !== sessionRef.current) return;
      const message = errorMessage(error);
      if (!ids.size) receive({ entries: [{ input, valid: false, message }], pending: [] });
      else replaceItems(current => current.map(item => released.has(item.id) ? item : { ...item, status: 'failed', error: message }));
    } finally {
      finished = true;
    }
  }, [scan, discardAll, replaceItems]);

  const append = useCallback((input: string, videos?: VideoPreview[]) => start(input, videos, true), [start]);

  const restart = useCallback((matches: (item: DownloadDraftItem) => boolean, probeVideo?: boolean, includeParsing = false) => {
    const works: WorkItem[] = [];
    replaceItems(current => current.map(item => {
      if (!matches(item) || (item.status === 'parsing' && !includeParsing) || (probeVideo !== undefined && !item.canProbeVideo)) return item;
      // A newer generation drops the result of a parse still in flight.
      const generation = item.generation + 1;
      const mode = probeVideo ?? item.probeVideo;
      const superseded = item.result?.confirmation?.taskId;
      works.push({ id: item.id, generation, superseded, accessCodeRetry: item.status === 'access_code_required' });
      const selected = item.selected || probeVideo !== undefined || (item.status === 'failed' && mode === true);
      return { ...item, status: 'parsing', selected, probeVideo: mode, error: undefined, errorCode: undefined, result: superseded ? item.result : undefined, generation };
    }));
    if (works.length) {
      queueRef.current.push(...works);
      pumpRef.current();
    }
  }, [replaceItems]);

  const retry = useCallback((id: string, probeVideo?: boolean) => {
    restart(item => item.id === id, probeVideo);
  }, [restart]);

  /** Parse every matching draft again, including parses still in flight. */
  const reparse = useCallback((matches: (item: DownloadDraftItem) => boolean) => {
    restart(matches, undefined, true);
  }, [restart]);

  const remove = useCallback((id: string) => {
    const item = itemsRef.current.find(candidate => candidate.id === id);
    const references = item && !item.submitted ? resultReferences(item.result) : [];
    replaceItems(current => current.filter(candidate => candidate.id !== id));
    for (const reference of references) void discard(reference).catch(() => undefined);
  }, [discard, replaceItems]);

  // The share window took a file over: that draft has done its job. Matching is
  // by the canonical share page the backend reported, never by position.
  const resolveBrowserShare = useCallback((page: string) => {
    const before = itemsRef.current.length;
    replaceItems(current => current.filter(item => item.result?.browserShare?.page !== page));
    return { removed: before - itemsRef.current.length, remaining: itemsRef.current.length, inputs: [...new Set(itemsRef.current.map(item => item.input))] };
  }, [replaceItems]);

  // The window was closed without a capture: keep the draft, point at the action.
  const markBrowserShareClosed = useCallback((page: string) => {
    replaceItems(current => current.map(item => item.result?.browserShare?.page === page
      ? { ...item, submitted: false, note: t('cloud.browserShare.closed', { provider: cloudProviderLabel(item.result.browserShare.provider, t) }) }
      : item));
  }, [replaceItems]);

  const toggleItem = useCallback((id: string) => {
    replaceItems(current => current.map(item => item.id === id ? toggledItem(item) : item));
  }, [replaceItems]);

  const setAccessCode = useCallback((id: string, accessCode: string) => {
    replaceItems(current => current.map(item => item.id === id ? { ...item, accessCode } : item));
  }, [replaceItems]);

  const toggleExpanded = useCallback((id: string) => {
    replaceItems(current => current.map(item => item.id === id ? { ...item, expanded: !item.expanded } : item));
  }, [replaceItems]);

  const toggleResource = useCallback((id: string, resourceId: string) => {
    replaceItems(current => current.map(item => {
      if (item.id !== id || !item.result?.confirmation) return item;
      if (item.result.confirmation.video && !item.selected) {
        return withResources(item, item.result.confirmation.resources.map(r => ({ ...r, selected: r.id === resourceId })), true);
      }
      const resources = item.result.confirmation.resources.map(resource => resource.id === resourceId
        ? { ...resource, selected: !resource.selected }
        : resource);
      return withResources(item, resources, resources.some(resource => resource.selected));
    }));
  }, [replaceItems]);

  const updateResources = useCallback((id: string, resources: readonly ConfirmResource[], title: string) => {
    replaceItems(current => current.map(item => {
      if (item.id !== id || !item.result?.confirmation) return item;
      return {
        ...item,
        expanded: item.expanded || hasExpandableResourceTree(resources),
        result: {
          confirmation: {
            ...item.result.confirmation,
            title,
            fileListPending: false,
            resources: resources.map(resource => ({
              ...resource,
              selected: item.result?.confirmation?.resources.find(existing => existing.index === resource.index || existing.id === resource.id)?.selected ?? resource.selected,
            })),
          },
        },
      };
    }));
  }, [replaceItems]);

  const markSubmitted = useCallback((ids: string[], submitted = true) => {
    const targets = new Set(ids);
    replaceItems(current => current.map(item => targets.has(item.id) ? { ...item, submitted } : item));
  }, [replaceItems]);

  const applySubmissionFailures = useCallback((selected: DownloadDraftItem[], failures: DraftSubmissionFailure[]) => {
    const attempted = new Map(selected.map(item => [item.id, selectedResourceIds(item)]));
    const rejected = new Map(failures.map(failure => [failure.id, failure]));
    replaceItems(current => current.flatMap(item => {
      if (!attempted.has(item.id)) return [item];
      const failure = rejected.get(item.id);
      if (!failure) return [];
      if (failure.pending) return [{ ...item, submitted: true, error: undefined, note: failure.message }];
      const confirmation = item.result?.confirmation;
      if (!confirmation || !failure.resourceIds) return [{ ...item, submitted: false, error: failure.message }];
      const failedIds = new Set(failure.resourceIds);
      const completed = new Set(attempted.get(item.id)?.filter(id => !failedIds.has(id)));
      const resources = confirmation.resources.filter(r => !completed.has(r.id));
      const video = confirmation.video && { ...confirmation.video, formats: confirmation.video.formats.filter(f => !completed.has(f.id)) };
      const completedVideoSizes = new Set(item.completedVideoSizes);
      for (const format of confirmation.video?.formats ?? []) {
        if (completed.has(format.id)) completedVideoSizes.add(sizeKey(format));
      }
      return [{ ...item, completedVideoSizes, submitted: false, error: failure.message, result: { confirmation: { ...confirmation, video, resources } } }];
    }));
    return { remaining: itemsRef.current.length, inputs: [...new Set(itemsRef.current.map(item => item.input))] };
  }, [replaceItems]);

  const selectedReadyItems = useMemo(() => items.filter(item => item.selected && isDraftSubmittable(item)), [items]);
  const canSubmit = selectedReadyItems.length > 0;
  const selectReadyItems = useCallback((selected: boolean) => {
    replaceItems(current => current.map(item => {
      // Keep selections for unresolved rows so a successful retry restores them.
      if (item.submitted || (item.status !== 'ready' && item.status !== 'browser_share')) return item;
      const resources = item.result?.confirmation?.resources;
      if (item.result?.confirmation?.isBitTorrent && !resources?.length) return item;
      if (resources?.length && !item.result?.confirmation?.video) return withResources(item, resources.map(resource => ({ ...resource, selected })), selected);
      if (item.selected === selected) return item;
      return toggledItem(item);
    }));
  }, [replaceItems]);

  return { items, canSubmit, selectedReadyItems, selectReadyItems, start, append, retry, reparse, remove, resolveBrowserShare, markBrowserShareClosed, toggleItem, setAccessCode, toggleExpanded, toggleResource, updateResources, markSubmitted, applySubmissionFailures, discardAll };
}
