import { useEffect, useState } from 'react';
import { getXunleiEngineStatus } from '../lib/api';
import type { XunleiEngineStatus } from '../lib/types';
import { useTranslation } from '../i18n';

export function XunleiEngineDetection({ loadStatus = getXunleiEngineStatus, onAvailabilityChange }: { loadStatus?: () => Promise<XunleiEngineStatus>; onAvailabilityChange?: (available: boolean) => void }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<XunleiEngineStatus>();
  const [checking, setChecking] = useState(true);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let disposed = false;
    setChecking(true);
    setFailed(false);
    onAvailabilityChange?.(false);
    void loadStatus().then(result => { if (!disposed) { setStatus(result); onAvailabilityChange?.(result.available); } })
      .catch(() => { if (!disposed) { setStatus(undefined); setFailed(true); } })
      .finally(() => { if (!disposed) setChecking(false); });
    return () => { disposed = true; };
  }, [loadStatus, onAvailabilityChange, revision]);
  const message = checking ? t('settings.xunlei.checking') : failed ? t('settings.xunlei.checkFailed')
    : status?.available ? t('settings.xunlei.detected')
      : status?.reason === 'unsupported_version' ? t('settings.xunlei.unsupportedVersion')
        : status?.reason === 'unsupported_platform' ? t('settings.xunlei.unsupportedPlatform')
          : status?.detected ? t('settings.xunlei.unavailable') : t('settings.xunlei.notInstalled');
  return <div className="vd-setting-actions">
    <span role="status">{message}{!checking && status?.version && ` · ${status.version}`}</span>
    <button className="vd-secondary" type="button" disabled={checking} onClick={() => { onAvailabilityChange?.(false); setRevision(value => value + 1); }}>{t('settings.xunlei.refresh')}</button>
  </div>;
}
