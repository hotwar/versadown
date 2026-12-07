import { FormEvent, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from '../i18n';
import type { AgentAccessSettings as AccessSettings, AppSettings } from '../lib/types';
import { AgentCloudGrants, AgentGrantRow } from './AgentCloudGrants';
import { AgentConnect } from './AgentConnect';
import { SettingsSaveButton } from './settings/SettingGroup';

interface Props {
  initial?: AccessSettings;
  onSave?(settings: AccessSettings): Promise<AppSettings>;
  onNotice?(notice: { kind: 'success' | 'error'; message: string }): void;
}

export function AgentAccessSettings({ initial, onSave, onNotice }: Props) {
  const { t } = useTranslation();
  const titleId = useId();
  const accessScopeId = useId();
  const grantsTitleId = useId();
  const enabledDirty = useRef(false);
  const revokedDirectories = useRef(new Set<string>());
  const revokedUploads = useRef(new Set<string>());
  const revokedGrants = useRef(new Set<string>());
  const grantKey = (grant: AccessSettings['cloudGrants'][number]) => `${grant.provider}:${grant.accountId}`;
  const [enabled, setEnabled] = useState(initial?.enabled ?? false);
  const [directories, setDirectories] = useState(initial?.allowedDirectories ?? []);
  const [uploadDirectories, setUploadDirectories] = useState(initial?.uploadDirectories ?? []);
  const [cloudGrants, setCloudGrants] = useState(initial?.cloudGrants ?? []);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const hasGrants = directories.length + uploadDirectories.length + cloudGrants.length > 0;
  const hasGrantChanges = revokedDirectories.current.size + revokedUploads.current.size + revokedGrants.current.size > 0;

  useEffect(() => {
    if (!enabledDirty.current) setEnabled(initial?.enabled ?? false);
    setDirectories((initial?.allowedDirectories ?? []).filter(path => !revokedDirectories.current.has(path)));
    setUploadDirectories((initial?.uploadDirectories ?? []).filter(path => !revokedUploads.current.has(path)));
    setCloudGrants((initial?.cloudGrants ?? []).filter(grant => !revokedGrants.current.has(grantKey(grant))));
  }, [initial]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setStatus(null);
    try {
      if (!onSave) throw new Error(t('settings.agent.error.desktopRequired'));
      const saved = await onSave({ enabled, allowedDirectories: directories, uploadDirectories, cloudGrants });
      enabledDirty.current = false;
      revokedDirectories.current.clear(); revokedUploads.current.clear(); revokedGrants.current.clear();
      setEnabled(saved.agentAccess?.enabled ?? false);
      setDirectories(saved.agentAccess?.allowedDirectories ?? []);
      setUploadDirectories(saved.agentAccess?.uploadDirectories ?? []);
      setCloudGrants(saved.agentAccess?.cloudGrants ?? []);
      const notice = { kind: 'success' as const, message: t('settings.agent.saved') };
      if (onNotice) onNotice(notice); else setStatus(notice);
    } catch (error) {
      const notice = { kind: 'error' as const, message: error instanceof Error ? error.message : t('settings.agent.error.save') };
      if (onNotice) onNotice(notice); else setStatus(notice);
    } finally {
      setBusy(false);
    }
  }

  return <section className="agent-access" aria-labelledby={titleId}>
    <h3 id={titleId}>{t('settings.agent.title')}</h3>
    <form className="agent-access-settings" onSubmit={(event) => void save(event)} aria-busy={busy}>
      <label className="vd-setting-toggle agent-access-toggle"><input type="checkbox" aria-describedby={accessScopeId} data-tooltip={t('settings.agent.description')} checked={enabled} disabled={busy} onChange={(event) => { enabledDirty.current = true; setEnabled(event.target.checked); setStatus(null); }} /><span>{t('settings.agent.enabled')}</span></label>
      <p className="agent-access-description" id={accessScopeId}>{t('settings.agent.scope')}</p>
      <fieldset className="agent-access-fields" disabled={busy}>
        <section className="agent-access-grants" aria-labelledby={grantsTitleId}>
          <h4 id={grantsTitleId}>{t('ui.agent.existingGrants')}</h4>
          <p className="agent-access-description">{t(hasGrants || hasGrantChanges ? 'ui.agent.grantsHint' : 'ui.agent.noGrants')}</p>
          {hasGrants && <>
            <dl>
              {directories.length > 0 && <AgentGrantRow label={t('settings.agent.directories')}>
                {directories.map((path, index) => <div className="agent-access-grant-value" key={path}><code>{path}</code><button type="button" className="vd-text-button" aria-label={t('settings.agent.removeDownloadDirectory', { number: index + 1 })} onClick={() => { revokedDirectories.current.add(path); setDirectories(current => current.filter((_, position) => position !== index)); setStatus(null); }}>{t('settings.agent.revoke')}</button></div>)}
              </AgentGrantRow>}
              {uploadDirectories.length > 0 && <AgentGrantRow label={t('settings.agent.uploadDirectories')}>
                {uploadDirectories.map((path, index) => <div className="agent-access-grant-value" key={path}><code>{path}</code><button type="button" className="vd-text-button" aria-label={t('settings.agent.removeUploadDirectory', { number: index + 1 })} onClick={() => { revokedUploads.current.add(path); setUploadDirectories(current => current.filter((_, position) => position !== index)); setStatus(null); }}>{t('settings.agent.revoke')}</button></div>)}
              </AgentGrantRow>}
            </dl>
            {cloudGrants.length > 0 && <AgentCloudGrants grants={cloudGrants} onChange={(grants) => { cloudGrants.filter(grant => !grants.some(next => grantKey(next) === grantKey(grant))).forEach(grant => revokedGrants.current.add(grantKey(grant))); setCloudGrants(grants); setStatus(null); }} disabled={busy} />}
          </>}
        </section>
        <div className="agent-access-save">
          <SettingsSaveButton aria-description={t('settings.agent.saveScope')} data-tooltip={t('settings.agent.saveScope')}>{busy ? t('common.saving') : t('settings.agent.save')}</SettingsSaveButton>
        </div>
      </fieldset>
      {status && <div className="settings-actions"><span role="status" className={status.kind}>{status.message}</span></div>}
    </form>
    <AgentConnect onNotice={onNotice} />
  </section>;
}
