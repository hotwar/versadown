import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '../i18n';
import { Icon } from '../ui';

export const guideDismissedKey = 'versadown.onboarding.v009.dismissed';

const topics = [
  { id: 'direct', icon: 'download', action: 'new' },
  { id: 'share', icon: 'link', action: 'new' },
  { id: 'video', icon: 'fileVideo', action: 'new' },
  { id: 'manage', icon: 'key', action: 'drives' },
  { id: 'cloud', icon: 'cloud', action: 'drives' },
  { id: 'tasks', icon: 'list', action: 'tasks' },
  { id: 'search', icon: 'search', action: 'search' },
] as const;

export type GuideTopic = typeof topics[number]['id'];
export type DownloadGuide = Extract<GuideTopic, 'direct' | 'share' | 'video'>;

interface GuideProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  onStart(topic: GuideTopic): void;
  onDismiss?(): void;
}

export function GettingStarted({ open, onOpenChange, onStart, onDismiss }: GuideProps) {
  const { t } = useTranslation();
  const [topic, setTopic] = useState<typeof topics[number]>(topics[0]);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!container.current?.contains(event.target as Node)) onOpenChange(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (container.current?.contains(document.activeElement)) trigger.current?.focus();
      onOpenChange(false);
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open, onOpenChange]);

  return <div ref={container} className="workspace-guide">
    <button ref={trigger} type="button" className="nav-guide" aria-expanded={open}
      aria-controls={open ? 'getting-started' : undefined} onClick={() => onOpenChange(!open)}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 4 2.83c-.65.25-1 .67-1 1.67M12 17h.01"/>
      </svg>
      {t('ui.workspace.guideTitle')}
    </button>
    {open && <section id="getting-started" className="getting-started" aria-label={t('ui.workspace.guideTitle')}>
      <div className="guide-topics" role="radiogroup" aria-label={t('ui.workspace.guideTitle')}>
        {topics.map(item => <label key={item.id}>
          <input type="radio" name="guide-topic" checked={topic === item} onChange={() => setTopic(item)} />
          <Icon name={item.icon} />
          {t(`guide.${item.id}.title`)}
        </label>)}
      </div>
      <div className="guide-detail">
        <button type="button" className="vd-icon-button guide-close" aria-label={t('composer.guide.dismiss')}
          onClick={() => { onOpenChange(false); trigger.current?.focus(); }}><Icon name="close" /></button>
        <div aria-live="polite" aria-atomic="true">
          <h2>{t(`guide.${topic.id}.title`)}</h2>
          <ol>{([1, 2, 3] as const).map(step => <li key={step}>
            <span aria-hidden="true">{step}</span>{t(`guide.${topic.id}.${step}`)}
          </li>)}</ol>
        </div>
        <footer>
          {onDismiss && <button type="button" className="vd-text-button" onClick={() => { onDismiss(); trigger.current?.focus(); }}>{t('ui.workspace.guideDismiss')}</button>}
          <button type="button" className="vd-primary" onClick={() => { trigger.current?.focus(); onStart(topic.id); }}>
            {t(`guide.open.${topic.action}`)}<Icon name="chevronRight" />
          </button>
        </footer>
      </div>
    </section>}
  </div>;
}
