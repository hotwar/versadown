import { FormEvent, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from '../i18n';
import type { AgentAccessSettings as AccessSettings, AppSettings } from '../lib/types';
import { AgentCloudGrants } from './AgentCloudGrants';
import { AgentConnect } from './AgentConnect';

interface Props {
  initial?: AccessSettings;
  onSave?(settings: AccessSettings): Promise<AppSettings>;
  onNotice?(notice: { kind: 'success' | 'error'; message: string }): void;
}

export function AgentAccessSettings({ initial, onSave, onNotice }: Props) {
  const { t } = useTranslation();
  const titleId = useId();
  const saveScopeId = useId();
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
      <label className="setting-row"><span><b>{t('settings.agent.enabled')}</b><small>{t('settings.agent.scope')}</small></span><input type="checkbox" aria-label={t('settings.agent.enabled')} checked={enabled} disabled={busy} onChange={(event) => { enabledDirty.current = true; setEnabled(event.target.checked); setStatus(null); }} /></label>
      <p className="agent-access-description">{t('settings.agent.description')}</p>
      <fieldset className="agent-access-fields" disabled={busy}>
        {directories.length > 0 && <section aria-label={t('settings.agent.directories')}>
          <b>{t('settings.agent.directories')}</b><p className="agent-access-description">{t('settings.agent.savedDirectoriesHint')}</p>
          {directories.map((path, index) => <div className="setting-row" key={path}><code>{path}</code><button type="button" aria-label={t('settings.agent.removeDownloadDirectory', { number: index + 1 })} onClick={() => { revokedDirectories.current.add(path); setDirectories(current => current.filter((_, position) => position !== index)); setStatus(null); }}>{t('settings.agent.revoke')}</button></div>)}
        </section>}
        {uploadDirectories.length > 0 && <section aria-label={t('settings.agent.uploadDirectories')}>
          <b>{t('settings.agent.uploadDirectories')}</b><p className="agent-access-description">{t('settings.agent.savedDirectoriesHint')}</p>
          {uploadDirectories.map((path, index) => <div className="setting-row" key={path}><code>{path}</code><button type="button" aria-label={t('settings.agent.removeUploadDirectory', { number: index + 1 })} onClick={() => { revokedUploads.current.add(path); setUploadDirectories(current => current.filter((_, position) => position !== index)); setStatus(null); }}>{t('settings.agent.revoke')}</button></div>)}
        </section>}
        <AgentCloudGrants grants={cloudGrants} onChange={(grants) => { cloudGrants.filter(grant => !grants.some(next => grantKey(next) === grantKey(grant))).forEach(grant => revokedGrants.current.add(grantKey(grant))); setCloudGrants(grants); setStatus(null); }} disabled={busy} />
        <div className="agent-access-save">
          <p className="agent-access-description" id={saveScopeId}>{t('settings.agent.saveScope')}</p>
          <button type="submit" className="primary" aria-describedby={saveScopeId}>{busy ? t('common.saving') : t('settings.agent.save')}</button>
        </div>
      </fieldset>
      {status && <div className="settings-actions"><span role="status" className={status.kind}>{status.message}</span></div>}
    </form>
    <AgentConnect onNotice={onNotice} />
  </section>;
}
