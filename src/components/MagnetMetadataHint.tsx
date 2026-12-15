import { useEffect, useState } from 'react';
import { useTranslation } from '../i18n';

export function MagnetMetadataHint() {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 30_000);
    return () => window.clearTimeout(timer);
  }, []);
  return visible ? <p className="magnet-metadata-hint" role="status">{t('download.magnetMetadataDelayed')}</p> : null;
}
