import { t, type TranslationKey } from '../i18n';
import type { ParseResult, VideoFormat, VideoPreview } from './types';

/** Local UI hint only; the backend validates and routes the actual request. */
export function isWechatArticle(input: string): boolean {
  try {
    const url = new URL(input);
    if (!['http:', 'https:'].includes(url.protocol) || url.hostname !== 'mp.weixin.qq.com'
      || url.username || url.password || url.port) return false;
    if (/^\/s\/[A-Za-z0-9_-]{1,128}$/.test(url.pathname)) return true;
    return url.pathname === '/s' && ['__biz', 'mid', 'idx', 'sn'].every(key => url.searchParams.getAll(key).some(Boolean));
  } catch {
    return false;
  }
}

export function videoResolutionLabel(format: VideoFormat): string {
  if (format.width > 0 && format.height > 0) return `${format.width} × ${format.height}`;
  if (format.height > 0) return `${format.height}p`;
  if (format.width > 0) return t('video.widthOnly', { width: format.width });
  return t('video.unknownResolution');
}

export function videoChoiceLabel(format: VideoFormat): string {
  const resolution = videoResolutionLabel(format);
  return format.videoIndex && (format.videoCount ?? 0) > 1
    ? `${t('video.articleVideo', { index: format.videoIndex, count: format.videoCount! })} · ${resolution}`
    : resolution;
}

export function preferredVideoFormatIds(formats: readonly VideoFormat[]): Set<string> {
  const seen = new Set<string>();
  return new Set(formats.filter(format => {
    const video = format.videoId ?? String(format.videoIndex ?? 0);
    if (seen.has(video)) return false;
    seen.add(video);
    return true;
  }).map(format => format.id));
}

export function videoConfirmation(video: VideoPreview): ParseResult {
  const selected = preferredVideoFormatIds(video.formats);
  return {
    video, taskId: 'video-page:' + video.previewId, title: video.title, requiresConfirmation: true, processing: [],
    resources: video.formats.map(format => ({
      id: format.id, name: videoChoiceLabel(format), size: format.bytes ? format.bytes + ' B' : '', selected: selected.has(format.id),
    })),
  };
}

export function videoMessage(reason: unknown): string {
  const message = reason instanceof Error ? reason.message : String(reason);
  return message.startsWith('video.error.') ? t(message as TranslationKey) : message;
}
