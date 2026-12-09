import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from '../i18n';
import { xunleiFallbackMessage } from '../i18n/xunleiDownloadMessage';
import { QueueTask } from '../lib/types';
import './XunleiTaskInfo.css';

export function hasXunleiTaskInfo(task: QueueTask): boolean {
  return task.kind !== 'folder'
    && /^cloud(?:-share|-directory-item)?:\/\/xunlei\//i.test(task.source ?? '')
    && ['queued', 'downloading', 'paused', 'processing', 'failed', 'completed'].includes(task.status);
}

export function isXunleiChannelMessage(message?: string): boolean {
  return message === 'download.xunlei.native' || message === 'download.xunlei.accelerating';
}

export function XunleiTaskInfo({ task, name }: { task: QueueTask; name: string }) {
  const { t } = useTranslation();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ left: 12, top: 12 });
  const visible = hasXunleiTaskInfo(task);

  useLayoutEffect(() => {
    if (!open || !visible || !trigger.current || !popup.current) return;
    const anchor = trigger.current.getBoundingClientRect();
    const bounds = popup.current.getBoundingClientRect();
    const left = Math.max(12, Math.min(anchor.left, window.innerWidth - bounds.width - 12));
    const below = anchor.bottom + 8;
    const top = below + bounds.height <= window.innerHeight - 12
      ? below : Math.max(12, anchor.top - bounds.height - 8);
    setPosition({ left, top });
  }, [open, visible, task.status, task.statusMessage]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open]);

  if (!visible) return null;
  // The assigned task handle is authoritative; account membership and the
  // preference to use Xunlei do not establish which engine owns this task.
  const native = /^xunlei-native:[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}:[1-9]\d*$/i.test(task.aria_gid ?? '');
  const aria2 = /^[\da-f]{16}$/i.test(task.aria_gid ?? '');
  const engine = t(native ? 'download.engineInfo.native' : aria2 ? 'download.engineInfo.aria2' : 'download.engineInfo.pending');
  const status = t(task.status === 'downloading' ? 'download.status.active'
    : task.status === 'completed' ? 'download.status.completed'
      : task.status === 'failed' ? 'download.status.failed'
        : task.status === 'paused' ? 'download.status.paused'
          : task.status === 'queued' ? 'download.status.queued' : 'download.status.processing');
  const channel = t(task.status !== 'downloading' ? 'download.engineInfo.inactive'
    : native ? (task.statusMessage === 'download.xunlei.accelerating' ? 'download.engineInfo.accelerating' : 'download.engineInfo.unconfirmed')
      : aria2 ? 'download.engineInfo.ordinary' : 'download.engineInfo.pending');
  const fallback = xunleiFallbackMessage(task.statusMessage);

  return <>
    <button ref={trigger} type="button" className="xunlei-task-info" aria-label={t('download.engineInfo.label', { name })}
      aria-describedby={open ? id : undefined}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => { if (document.activeElement !== trigger.current) setOpen(false); }}
      onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
      onClick={(event) => { event.stopPropagation(); setOpen(true); }}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); } }}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.5" /><path d="M10 9v5M10 6v.2" /></svg>
    </button>
    {open && createPortal(<div ref={popup} id={id} role="tooltip" className="vd-tooltip xunlei-task-tooltip" style={position}>
      <dl>
        <dt>{t('download.engineInfo.title')}</dt><dd>{engine}</dd>
        <dt>{t('download.engineInfo.status')}</dt><dd>{status}</dd>
        <dt>{t('download.engineInfo.channel')}</dt><dd>{channel}</dd>
      </dl>
      {fallback && <p>{fallback}</p>}
    </div>, document.body)}
  </>;
}
