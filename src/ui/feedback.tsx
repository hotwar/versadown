import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from '../i18n';
import { copyText } from '../lib/clipboard';
import { Dialog } from './Dialog';
import { Icon, type IconName } from './Icon';

export type FeedbackKind = 'info' | 'working' | 'success' | 'warning' | 'error';
export interface FeedbackAction { label: string; onClick(): void; disabled?: boolean }
export interface Feedback { id: number; message: string; kind: FeedbackKind; details?: string; action?: FeedbackAction }
export function useFeedback() {
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const sequence = useRef(0);
  const publish = useCallback((message: string, kind: FeedbackKind = 'info', options: { details?: string; action?: FeedbackAction; replace?: boolean } = {}) => {
    const id = ++sequence.current;
    setFeedback(current => {
      const priority = { info: 0, success: 0, working: 1, warning: 2, error: 3 };
      if (!options.replace && current && priority[current.kind] >= 2 && priority[kind] < priority[current.kind]) return current;
      return { id, message, kind, details: options.details, action: options.action };
    });
    return id;
  }, []);
  const clear = useCallback((id?: number) => setFeedback(current => id === undefined || current?.id === id ? null : current), []);
  useEffect(() => {
    if (feedback?.kind !== 'success') return;
    const timer = window.setTimeout(() => clear(feedback.id), 3000);
    return () => window.clearTimeout(timer);
  }, [feedback, clear]);
  return { feedback, publish, clear };
}

const icons: Record<FeedbackKind, IconName> = { info: 'info', working: 'loading', success: 'check', warning: 'warning', error: 'error' };

function FeedbackDetailsDialog({ text, onClose }: { text: string; onClose(): void }) {
  const { t } = useTranslation();
  const [copyState, setCopyState] = useState<'idle' | 'copying' | 'copied' | 'error'>('idle');
  const copying = useRef(false);
  const copyMessage = copyState === 'copying' ? t('ui.copyingDetails') : copyState === 'copied' ? t('ui.detailsCopied') : copyState === 'error' ? t('ui.copyDetailsFailed') : null;
  const copyKind = copyState === 'copying' ? 'working' : copyState === 'copied' ? 'success' : copyState === 'error' ? 'error' : 'info';

  async function copyDetails() {
    if (copying.current) return;
    copying.current = true;
    setCopyState('copying');
    try {
      await copyText(text);
      setCopyState('copied');
    } catch {
      setCopyState('error');
    } finally {
      copying.current = false;
    }
  }

  return <Dialog open title={t('ui.feedbackDetails')} onClose={onClose} className="vd-feedback-dialog" footer={<>
    <div className="vd-status-region vd-status-dialog" data-kind={copyKind}>
      <div className="vd-status-message" role={copyState === 'error' ? 'alert' : 'status'} aria-atomic="true">
        {copyMessage && <><Icon name={icons[copyKind]}/><span>{copyMessage}</span></>}
      </div>
    </div>
    <button type="button" className="vd-secondary" disabled={copyState === 'copying'} onClick={() => void copyDetails()}>{t('ui.copyDetails')}</button>
  </>}><p className="vd-feedback-details">{text}</p></Dialog>;
}

export function StatusRegion({ message, kind = 'info', action, details, className = '', scope = 'page', onDismiss }: {
  message?: string; kind?: FeedbackKind; action?: FeedbackAction; details?: string; className?: string;
  scope?: 'page' | 'dialog'; onDismiss?(): void;
}) {
  const { t } = useTranslation();
  const [detailText, setDetailText] = useState<string | null>(null);
  return <>
    <div className={`vd-status-region vd-status-${scope} ${className}`} data-kind={kind} data-empty={!message || undefined}>
      <div className="vd-status-message" role={message ? kind === 'error' ? 'alert' : 'status' : undefined} aria-atomic={message ? true : undefined}>
        {message && <><Icon name={icons[kind]}/><span>{message}</span></>}
      </div>
      {message && action && <button type="button" className="vd-text-button" disabled={action.disabled} onClick={action.onClick}>{action.label}</button>}
      {message && <button type="button" className="vd-status-details vd-icon-button" aria-label={t('ui.details')} data-tooltip={t('ui.details')} onClick={() => setDetailText(details || message)}><Icon name="info"/></button>}
      {message && onDismiss && <button type="button" className="vd-icon-button" aria-label={t('ui.dismiss')} data-tooltip={t('ui.dismiss')} onClick={onDismiss}><Icon name="close"/></button>}
    </div>
    {detailText !== null && <FeedbackDetailsDialog text={detailText} onClose={() => setDetailText(null)}/>}
  </>;
}
