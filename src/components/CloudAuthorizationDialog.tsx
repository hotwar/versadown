import { CloudManager, type CloudManagerClient } from './CloudManager';
import { Dialog } from '../ui';
import { useTranslation } from '../i18n';
import { cloudProviderLabel } from '../i18n/cloudProviderLabel';
import type { CloudAccount, ProviderDescriptor } from '../lib/cloudTypes';

/** Both drive management and the download composer use the same real login flows. */
export function CloudAuthorizationDialog({ descriptor, client, initialAccount, recoveryAuthorization, onAuthorized, onLoggedOut, onClose }: {
  descriptor: ProviderDescriptor; client: CloudManagerClient;
  initialAccount?: CloudAccount | null; recoveryAuthorization?: 'expired' | 'web'; onLoggedOut?(provider: CloudAccount['provider']): void;
  onAuthorized(account: CloudAccount): void; onClose(): void;
}) {
  const { t } = useTranslation();
  return <Dialog open title={t('cloud.accountAuthorization', { name: cloudProviderLabel(descriptor.provider, t) })} onClose={onClose} className="cloud-authorization-dialog">
    <CloudManager descriptor={descriptor} provider={descriptor.provider} client={client} initialAccount={initialAccount} recoveryAuthorization={recoveryAuthorization} authorizationOnly restoreOnMount={false} onAccountAuthorized={onAuthorized} onAccountLoggedOut={onLoggedOut} />
  </Dialog>;
}
