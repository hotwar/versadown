import { useTranslation } from '../i18n';
import type { ReactNode } from 'react';
import type { AgentCloudGrant } from '../lib/types';

interface Props {
  grants: AgentCloudGrant[];
  onChange(grants: AgentCloudGrant[]): void;
  disabled?: boolean;
}

export function AgentGrantRow({ label, children }: { label: string; children: ReactNode }) {
  return <div className="agent-access-grant-row"><dt>{label}</dt><dd>{children}</dd></div>;
}

export function AgentCloudGrants({ grants, onChange, disabled }: Props) {
  const { t } = useTranslation();
  return <section className="agent-cloud-grants" aria-label={t('settings.agent.cloudGrants')}>
    <dl><AgentGrantRow label={t('settings.agent.cloudGrants')}>
      {grants.length === 0 && <p className="agent-access-description">{t('settings.agent.noCloudGrants')}</p>}
      {grants.map((grant, index) => <div className="agent-access-grant-value" key={`${grant.provider}:${grant.accountId}`}>
        <span>{t(`cloud.provider.${grant.provider}`)} · {grant.accountLabel || t('settings.agent.savedAccount')}</span>
        <button type="button" className="vd-text-button" disabled={disabled} onClick={() => onChange(grants.filter((_, position) => position !== index))} aria-label={t('settings.agent.removeCloudGrant', { number: index + 1 })}>{t('settings.agent.revoke')}</button>
      </div>)}
    </AgentGrantRow></dl>
    <p className="agent-access-description">{t('settings.agent.cloudHint')}</p>
  </section>;
}
