import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from '../i18n';
import { Icon, useDialogFocus } from '../ui';
import { NewDownloadDialog } from './NewDownloadDialog';
import { TaskSearchDialog } from './TaskSearchDialog';

export const guideDismissedKey = 'versadown.onboarding.v009.dismissed';

const steps = [
  { id: 'new', target: '.open-new' },
  { id: 'paste', target: '#batch-download-input' },
  { id: 'start', target: '[data-guide-anchor="start"]' },
  { id: 'authorize', target: '[data-guide-anchor="authorize"]:enabled' },
  { id: 'search', target: '.open-search' },
  { id: 'scope', target: '.search-scope' },
] as const;

interface GuideProps {
  downloadDirectory?: string;
  onShowDrives(visible: boolean): void;
  onDismiss(): void;
}

export function GettingStarted({ downloadDirectory, onShowDrives, onDismiss }: GuideProps) {
  const [index, setIndex] = useState(0);
  const step = steps[index].id;

  function move(next: number) {
    const destination = steps[next]?.id;
    if (destination === 'authorize' || step === 'authorize') onShowDrives(destination === 'authorize');
    if (destination) setIndex(next);
    else onDismiss();
  }

  // Keep the user's suspended download draft and search session out of the tour.
  return <>
    {(step === 'paste' || step === 'start') && <NewDownloadDialog open preview
      downloadDirectory={downloadDirectory} onClose={onDismiss} />}
    {step === 'scope' && <TaskSearchDialog open returning={false} query="" tasks={[]} drives={[]}
      onQuery={() => {}} onSelect={() => {}} onReveal={() => {}} onManage={() => {}} onClose={onDismiss} />}
    <GuideTip key={step} index={index} onMove={move} />
  </>;
}

function GuideTip({ index, onMove }: { index: number; onMove(index: number): void }) {
  const { t } = useTranslation();
  const step = steps[index];
  const last = index === steps.length - 1;
  const title = useId(), description = useId();
  const card = useRef<HTMLElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const close = () => onMove(steps.length);
  useDialogFocus({ open: true, containerRef: card, initialFocusRef: next, onClose: close });

  useLayoutEffect(() => {
    const tip = card.current!, highlight = ring.current!;
    let anchor: HTMLElement | null = null;
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(position);

    function position() {
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const { width, height } = tip.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2, centerY = rect.top + rect.height / 2;
      const gap = 17, edge = 14;
      const beside = step.id === 'paste';
      const above = rect.bottom + gap + height > window.innerHeight - edge;
      const left = beside ? rect.right + gap : Math.max(edge, Math.min(centerX - width / 2, window.innerWidth - width - edge));
      const top = beside ? centerY - height / 2 : above ? rect.top - gap - height : rect.bottom + gap;
      Object.assign(highlight.style, {
        left: `${rect.left - 4}px`, top: `${rect.top - 4}px`,
        width: `${rect.width + 8}px`, height: `${rect.height + 8}px`,
      });
      tip.dataset.side = beside ? 'right' : above ? 'above' : 'below';
      tip.style.left = `${left}px`;
      tip.style.top = `${top}px`;
      tip.style.setProperty('--arrow-x', `${centerX - left}px`);
    }

    function locate() {
      // The provider list can still be loading, or every drive may be connected.
      const target = document.querySelector<HTMLElement>(step.target)
        ?? document.querySelector('#primary-navigation .nav-icon')?.closest('button') ?? null;
      if (target !== anchor) {
        if (anchor) {
          resize?.unobserve(anchor);
          anchor.removeAttribute('data-guide-active');
        }
        anchor = target;
        if (anchor) {
          anchor.setAttribute('data-guide-active', '');
          anchor.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
          resize?.observe(anchor);
        }
      }
      position();
    }

    locate();
    resize?.observe(tip);
    const providers = step.id === 'authorize' && document.querySelector('.cloud-provider-auths');
    const observer = new MutationObserver(locate);
    if (providers) observer.observe(providers, { childList: true, subtree: true, attributeFilter: ['disabled'] });
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      anchor?.removeAttribute('data-guide-active');
      observer.disconnect();
      resize?.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [step]);

  return createPortal(<div className="guide-overlay" data-window-no-drag>
    <div className="guide-highlight" ref={ring} aria-hidden="true" />
    <section ref={card} className="guide-tip" role="dialog" aria-modal="true"
      aria-labelledby={title} aria-describedby={description}>
      <div className="guide-heading" id={title}>
        <h2>{t(`guide.${step.id}.title`)}</h2>
        <span>{t('guide.progress', { step: index + 1, total: steps.length })}</span>
      </div>
      <p id={description}>{t(`guide.${step.id}.body`)}</p>
      <footer>
        {!last && <button type="button" className="vd-text-button guide-skip" onClick={close}>{t('guide.skip')}</button>}
        {index > 0 && <button type="button" className="vd-text-button" onClick={() => onMove(index - 1)}>{t('guide.back')}</button>}
        <button ref={next} type="button" className="vd-primary" onClick={() => onMove(index + 1)}>
          {t(last ? 'guide.finish' : 'guide.next')}<Icon name={last ? 'check' : 'chevronRight'} size={14} />
        </button>
      </footer>
    </section>
  </div>, document.body);
}
