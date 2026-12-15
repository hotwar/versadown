import { useTranslation } from '../i18n';
export const guideDismissedKey = 'versadown.onboarding.v009.dismissed';
export function GettingStarted({ onDismiss }: { onDismiss(): void }) {
  const { t } = useTranslation();
  return <aside className="getting-started" aria-labelledby="getting-started-title">
    <span className="guide-eyebrow">{t('ui.workspace.guideEyebrow')}</span>
    <h2 id="getting-started-title">{t('ui.workspace.guideTitle')}</h2>
    <p>{t('ui.workspace.guideBody')}</p>
    <footer><span>{t('ui.workspace.guideReplayHint')}</span><button type="button" onClick={onDismiss}>{t('ui.workspace.guideDismiss')}</button></footer>
  </aside>;
}
