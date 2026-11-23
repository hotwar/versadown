import { useEffect, useId, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useTranslation } from '../i18n';
import { isTauriRuntime } from '../lib/api';

const noticeVersion = 1;
const noticeUrl = 'https://www.versadown.com/privacy/desktop-statistics/';

interface UsageStatisticsStatus {
  available: boolean;
  enabled: boolean;
  deletionPending: boolean;
  noticeVersion: number;
  installationId: string | null;
}

export function UsageStatisticsSettings() {
  const { t } = useTranslation();
  const titleId = useId();
  const [status, setStatus] = useState<UsageStatisticsStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'save' | 'notice' | null>(null);
  const deletionPending = status?.deletionPending ?? false;

  useEffect(() => {
    if (!isTauriRuntime() || busy) return;
    let active = true;
    const refresh = async () => {
      try {
        const result = await invoke<UsageStatisticsStatus>('get_usage_statistics_settings');
        if (active) setStatus(result);
      } catch {
        // Opening settings must work even if the native statistics state is unavailable.
      }
    };
    void refresh();
    const interval = deletionPending ? window.setInterval(refresh, 5000) : undefined;
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [busy, deletionPending]);

  if (!status || (!status.available && !status.deletionPending && !status.enabled)) return null;

  async function changeEnabled(enabled: boolean) {
    setError(null);
    setBusy(true);
    try {
      const updated = await invoke<UsageStatisticsStatus>('set_usage_statistics_enabled', { enabled, noticeVersion });
      setStatus(updated);
    } catch {
      setError('save');
    } finally {
      setBusy(false);
    }
  }

  async function openNotice() {
    setError(null);
    try {
      const { openUrl } = await import('@tauri-apps/plugin-opener');
      await openUrl(noticeUrl);
    } catch {
      setError('notice');
    }
  }

  const canEnable = status.available && status.noticeVersion === noticeVersion && !status.deletionPending;
  return <section className="setting-row usage-statistics-settings" aria-labelledby={titleId} aria-busy={busy}>
    <b id={titleId}>{t('usageStats.title')}</b>
    <p>{t('usageStats.purpose')}</p>
    <p>{t('usageStats.data')}</p>
    <p>{t('usageStats.exclusions')}</p>
    <p>{t('usageStats.retention')}</p>
    <a href={noticeUrl} onClick={(event) => { event.preventDefault(); void openNotice(); }}>{t('usageStats.notice')}</a>
    {status.installationId && <p>{t('usageStats.installationId')} <code>{status.installationId}</code></p>}
    {status.deletionPending && <p role="status">{t('usageStats.deletionPending')}</p>}
    {error && <p className="usage-statistics-error" role="alert">{t(error === 'save' ? 'usageStats.saveError' : 'usageStats.noticeError')}</p>}
    <div className="usage-statistics-actions">
      <span>{t(status.enabled ? 'usageStats.enabled' : 'usageStats.disabled')}</span>
      {status.enabled && <button className="secondary" type="button" disabled={busy} onClick={() => void changeEnabled(false)}>{t('usageStats.disable')}</button>}
      {!status.enabled && canEnable && <button className="secondary" type="button" disabled={busy} onClick={() => void changeEnabled(true)}>{t('usageStats.enable')}</button>}
    </div>
  </section>;
}
