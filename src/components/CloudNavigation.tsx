import { useEffect, useId, useState } from 'react';
import type { ProviderDescriptor } from '../lib/cloudTypes';
import type { CloudWorkspacePage } from './CloudWorkspace';
import { useTranslation } from '../i18n';
import { Icon } from '../ui';
import { cloudProviderLabel } from '../i18n/cloudProviderLabel';

interface CloudNavigationProps {
  providers: readonly ProviderDescriptor[];
  activePage: CloudWorkspacePage | null;
  onSelect(page: CloudWorkspacePage): void;
}

export function CloudNavigation({ providers, activePage, onSelect }: CloudNavigationProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(true), id = useId();
  useEffect(() => { if (activePage !== null) setExpanded(true); }, [activePage]);
  return <div className="nav-group">
    <div className={`nav-parent${activePage !== null ? ' nav-active' : ''}`}>
    <button type="button" className={activePage === 'management' ? 'nav-active' : ''} aria-current={activePage === 'management' ? 'page' : undefined} onClick={() => { onSelect('management'); setExpanded(true); }}>
      <span className="nav-icon" aria-hidden="true"><Icon name="cloud" /></span><span>{t('cloud.myDrives')}</span>
    </button>
    {providers.length > 0 && <button type="button" className="nav-disclosure" aria-label={t(expanded ? 'ui.workspace.collapse' : 'ui.workspace.expand', { name: t('cloud.myDrives') })} aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(value => !value)}><Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={12} className="nav-chevron" /></button>}
    </div>
    {providers.length > 0 && <div id={id} className="nav-branch cloud-provider-navigation" role="group" aria-label={t('cloud.authorizedDrives')} hidden={!expanded}>
      {providers.map(provider => <button type="button" key={provider.provider} className={activePage === provider.provider ? 'nav-active' : ''} aria-current={activePage === provider.provider ? 'page' : undefined} onClick={() => onSelect(provider.provider)}>
        <span>{t('cloud.providerDrive', { name: cloudProviderLabel(provider.provider, t) })}</span>
      </button>)}
    </div>}
  </div>;
}
