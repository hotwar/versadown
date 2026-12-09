import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import type { AiSettings, AiSettingsInput, AppSettings, Aria2Settings, LauncherVisibility, ProxyMode, AgentAccessSettings as AgentConfiguration } from '../lib/types';
import { videoMessage } from '../lib/webVideo';
import { proxyMode, withProxyMode } from '../lib/proxyMode';
import { effectiveDownloadDirectory } from '../lib/downloadDirectory';
import { getThemeMode, setThemeMode, subscribeTheme, themeOptions, ThemeMode } from '../lib/theme';
import { localeMetadata, useTranslation } from '../i18n';
import { XunleiEngineDetection } from './XunleiEngineDetection';
import { AgentAccessSettings } from './AgentAccessSettings';
import { SelectField, PathField, InputPicker, PageFeedback, RadioOption, Tooltip, useFeedback } from '../ui';
import { SettingGroup, SettingsForm, SettingsField, SettingsSaveButton } from './settings/SettingGroup';
import { useSettingsDraft, type SaveSettings, type SettingsGroupId, type SettingsPatch } from './settings/useSettingsDraft';

export type SettingsCategory = 'general' | 'transfer' | 'network' | 'advanced';
export const settingsCategories: readonly SettingsCategory[] = ['general', 'transfer', 'network', 'advanced'];
type Notice = { kind: 'success' | 'error' | 'working' | 'info'; message: string; details?: string };
interface SettingsPanelProps {
  initial: AppSettings;
  onChange: SaveSettings;
  category?: SettingsCategory;
  onCategoryChange?(category: SettingsCategory): void;
  hideNavigation?: boolean;
  browseDirectory?(currentDirectory: string): Promise<string | null>;
  browseVideoCookieFile?(currentFile: string): Promise<string | null>;
  saveAiSettings?(settings: AiSettingsInput): Promise<AiSettings>;
  loadAiModels?(settings: AiSettingsInput): Promise<string[]>;
  onNotice?(notice: Notice): void;
  feedbackHost?: HTMLElement | null;
  configurePrivacyDownload?(enabled: boolean, currentPassword?: string, newPassword?: string): Promise<AppSettings>;
  configureAgentAccess?(settings: AgentConfiguration): Promise<AppSettings>;
}
const MB = 1024 * 1024;
const reasonText = videoMessage;
const rateText = (bytes?: number) => ((bytes ?? 0) / MB).toFixed(1);

function Eye({ visible }: { visible: boolean }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12s3-7 9-7 9 7 9 7-3 7-9 7-9-7-9-7Z" /><circle cx="12" cy="12" r="3" />{visible && <path d="m3 3 18 18" />}</svg>;
}

export function SettingsPanel({ initial, onChange, category, onCategoryChange, hideNavigation, browseDirectory, browseVideoCookieFile, saveAiSettings, loadAiModels, onNotice, feedbackHost, configurePrivacyDownload, configureAgentAccess }: SettingsPanelProps) {
  const { t, localePreference, setLocalePreference } = useTranslation();
  const { draft, edit, save, saving, isDirty } = useSettingsDraft(initial, onChange);
  const [localCategory, setLocalCategory] = useState<SettingsCategory>('general');
  const active = category ?? localCategory;
  const general = useFeedback(), transfer = useFeedback(), network = useFeedback(), advanced = useFeedback();
  const { feedback: notice, publish: publishLocal, clear: clearNotice } = { general, transfer, network, advanced }[active];
  const themeMode = useSyncExternalStore(subscribeTheme, getThemeMode, getThemeMode);
  const previousManualTheme = useRef<ThemeMode>(themeMode === 'auto' ? 'silver' : themeMode);
  const [xunleiAvailable, setXunleiAvailable] = useState(false);
  const [showRpcToken, setShowRpcToken] = useState(false);
  const [rateInputs, setRateInputs] = useState({ overallDownloadLimit: rateText(initial.aria2.overallDownloadLimit), p2pUploadLimit: rateText(initial.aria2.p2pUploadLimit), cloudUploadLimit: rateText(initial.cloudUploadLimit) });
  const [ai, setAi] = useState(initial.ai);
  const [aiKey, setAiKey] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiSaving, setAiSaving] = useState(false);
  const aiBusy = aiLoading || aiSaving;
  const [aiError, setAiError] = useState<{ key?: string; model?: string }>({});
  const aiDirty = useRef(false);
  const modelRequest = useRef(0);
  const [privacyEnabled, setPrivacyEnabled] = useState(initial.privacyDownloadEnabled ?? false);
  const [passwordConfigured, setPasswordConfigured] = useState(initial.privacyPasswordConfigured ?? false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const privacyDirty = useRef(false);
  const [privacyError, setPrivacyError] = useState<string | null>(null);
  const [directoryError, setDirectoryError] = useState<string>();
  const proxyModeLabelId = useId();
  const themeModeName = useId(), launcherVisibilityName = useId(), proxyModeName = useId();
  const cookiePathId = useId();
  const privacyHintId = useId(), cleanupHintId = useId(), loggingHintId = useId();

  useEffect(() => {
    if (!isDirty('bandwidth')) setRateInputs({ overallDownloadLimit: rateText(initial.aria2.overallDownloadLimit), p2pUploadLimit: rateText(initial.aria2.p2pUploadLimit), cloudUploadLimit: rateText(initial.cloudUploadLimit) });
    if (!aiDirty.current) setAi(initial.ai);
    if (!privacyDirty.current) setPrivacyEnabled(initial.privacyDownloadEnabled ?? false);
    setPasswordConfigured(initial.privacyPasswordConfigured ?? false);
  }, [initial]);

  function publish(message: string, kind: Notice['kind'] = 'info', details?: string) {
    if (onNotice) onNotice(details ? { message, kind, details } : { message, kind });
    else publishLocal(message, kind, { details, replace: kind === 'working' });
  }
  function title(group: SettingsGroupId) {
    if (group === 'xunlei') return t('settings.xunlei.title');
    const names = { directory: 'location', desktop: 'desktop', integration: 'integration', cleanup: 'cloud', concurrency: 'concurrency', bt: 'bt', bandwidth: 'bandwidth', proxy: 'proxy', cookie: 'video', rpc: 'rpc', logging: 'diagnostics' } as const;
    return t(`ui.settings.${names[group]}`);
  }
  async function saveGroup(group: SettingsGroupId, patch?: SettingsPatch) {
    if (group === 'xunlei' && !xunleiAvailable) return false;
    const groupTitle = title(group);
    publish(t('ui.settings.savingGroup', { group: groupTitle }), 'working');
    try { await save(group, patch); publish(t('ui.settings.savedGroup', { group: groupTitle }), 'success'); return true; }
    catch (error) { publish(t('ui.settings.failedGroup', { group: groupTitle, reason: reasonText(error) }), 'error'); if (group === 'directory') setDirectoryError(reasonText(error)); return false; }
  }
  function actions(group: SettingsGroupId) {
    return <div className="vd-setting-actions"><SettingsSaveButton disabled={saving !== null || (group === 'xunlei' && !xunleiAvailable)}>{saving === group ? t('common.saving') : t('ui.settings.saveGroup', { group: title(group) })}</SettingsSaveButton>{isDirty(group) && <span className="vd-setting-draft-status">{t('ui.settings.unsaved')}</span>}</div>;
  }
  const invalidForm = (details?: readonly string[]) => publish(t('ui.settings.checkFields'), 'error', details?.join('\n'));
  const field = (label: string, value: string | number, change: (value: string) => void, props: Record<string, unknown> = {}) => <SettingsField label={label} value={value} onChange={event => change(event.target.value)} {...props} />;
  const ariaField = (key: keyof Aria2Settings, group: SettingsGroupId, label: string, props: Record<string, unknown>) => field(label, draft.aria2[key] as number, value => edit(group, { aria2: { [key]: Number(value) } }), { type: 'number', required: true, ...props });
  async function commitDirectory(value: string) {
    setDirectoryError(undefined);
    if (!value.trim()) {
      const message = t('ui.settings.requiredField');
      setDirectoryError(message);
      invalidForm([`${t('settings.directory.label')}: ${message}`]);
      return;
    }
    await saveGroup('directory', { downloadDirectory: value.trim() });
  }
  async function chooseDirectory() {
    try { const selected = await browseDirectory?.(draft.downloadDirectory); if (selected) await commitDirectory(selected); }
    catch (error) { publish(reasonText(error), 'error'); }
  }
  async function chooseCookie() {
    try { const selected = await browseVideoCookieFile?.(draft.videoCookieFile ?? ''); if (selected) edit('cookie', { videoCookieFile: selected }); }
    catch (error) { publish(reasonText(error), 'error'); }
  }
  function selectTheme(mode: ThemeMode) { if (mode !== 'auto') previousManualTheme.current = mode; setThemeMode(mode); }
  function rateChange(key: keyof typeof rateInputs, value: string) {
    if (!/^\d*(?:\.\d?)?$/.test(value)) return;
    setRateInputs(current => ({ ...current, [key]: value }));
    const bytes = Math.round(Number(value) * MB);
    edit('bandwidth', key === 'cloudUploadLimit' ? { cloudUploadLimit: bytes } : { aria2: { [key]: bytes } });
  }
  const aiInput = (): AiSettingsInput => ({ enabled: ai.enabled, baseUrl: ai.baseUrl.trim(), model: ai.model.trim(), apiKey: aiKey.trim() });
  function changeAi(patch: Partial<AiSettings>) {
    setAiError({}); aiDirty.current = true; modelRequest.current += 1;
    const serviceChanged = patch.baseUrl !== undefined && patch.baseUrl !== ai.baseUrl;
    if (serviceChanged) setModels([]);
    setAi(current => ({ ...current, ...patch, ...(serviceChanged ? { model: '' } : {}) }));
  }
  function changeAiKey(value: string) {
    setAiKey(value); setModels([]);
    changeAi({ model: '' });
  }
  async function fetchModels() {
    if (aiBusy) return;
    if (!ai.baseUrl.trim()) { publish(t('settings.ai.addressRequired'), 'error'); return; }
    if (!aiKey.trim() && !ai.apiKeyConfigured) { publish(t('settings.ai.keyRequired'), 'error'); return; }
    const request = ++modelRequest.current;
    setAiLoading(true);
    try {
      const next = await loadAiModels?.(aiInput()) ?? [];
      if (request !== modelRequest.current) return;
      if (!next.length) throw new Error(t('settings.ai.noModels'));
      setModels(next);
      publish(t('ui.settings.modelsLoaded', { count: next.length }), 'success');
    } catch (error) { if (request === modelRequest.current) publish(t('settings.ai.fetchModelsFailed', { detail: reasonText(error) }), 'error'); }
    finally { setAiLoading(false); }
  }
  async function saveAi() {
    if (!saveAiSettings || aiBusy) return;
    const errors = ai.enabled ? { key: !aiKey.trim() && !ai.apiKeyConfigured ? t('ui.settings.aiKeyRequired') : undefined, model: !ai.model.trim() ? t('ui.settings.aiModelRequired') : undefined } : {};
    setAiError(errors);
    if (errors.key || errors.model) { invalidForm([errors.key, errors.model].filter(message => message !== undefined)); return; }
    setAiSaving(true);
    try { const saved = await saveAiSettings(aiInput()); aiDirty.current = false; setAi(saved); setAiKey(''); publish(t('settings.ai.saved'), 'success'); }
    catch (error) { publish(t('settings.ai.saveFailed', { detail: reasonText(error) }), 'error'); }
    finally { setAiSaving(false); }
  }
  async function togglePrivacy(enabled: boolean) {
    privacyDirty.current = true; setPrivacyEnabled(enabled); setPrivacyError(null);
    if (!passwordConfigured) return;
    setPrivacyBusy(true);
    try { const saved = await configurePrivacyDownload?.(enabled); if (saved) { privacyDirty.current = false; setPrivacyEnabled(saved.privacyDownloadEnabled ?? false); setPasswordConfigured(saved.privacyPasswordConfigured ?? false); } }
    catch (error) { setPrivacyEnabled(!enabled); publish(reasonText(error), 'error'); }
    finally { setPrivacyBusy(false); }
  }
  async function savePrivacy() {
    setPrivacyError(null);
    const validation = !passwordConfigured && !newPassword ? t('settings.privacy.passwordMissing')
      : newPassword !== confirmPassword ? t('settings.privacy.passwordMismatch')
      : passwordConfigured && !currentPassword ? t('settings.privacy.currentPasswordMissing') : null;
    if (validation) {
      if (feedbackHost !== undefined) publish(validation, 'error');
      else setPrivacyError(validation);
      return;
    }
    setPrivacyBusy(true);
    try {
      const saved = await configurePrivacyDownload?.(privacyEnabled, passwordConfigured ? currentPassword : undefined, newPassword || undefined);
      if (saved) { privacyDirty.current = false; setPasswordConfigured(saved.privacyPasswordConfigured ?? false); setPrivacyEnabled(saved.privacyDownloadEnabled ?? false); }
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword(''); publish(t('settings.savedApplied'), 'success');
    } catch (error) { publish(reasonText(error), 'error'); }
    finally { setPrivacyBusy(false); }
  }

  return <section className="settings-panel vd-settings" aria-label={t('settings.title')} data-feedback-hosted={feedbackHost !== undefined || undefined}>
    {!hideNavigation && <div className="settings-tabs" role="tablist" aria-label={t('settings.categories')}>{settingsCategories.map(key => <button key={key} role="tab" aria-selected={active === key} onClick={() => { setLocalCategory(key); onCategoryChange?.(key); }}>{t(`ui.settings.${key}`)}</button>)}</div>}
    {!onNotice && <PageFeedback key={active} host={feedbackHost} message={notice?.message} details={notice?.details} kind={notice?.kind} onDismiss={() => clearNotice()} />}
    <div className="settings-content vd-settings-content">
      <h2>{t(`ui.settings.${active}`)}</h2>
      <div hidden={active !== 'general'}>
        <SettingGroup title={t('ui.settings.appearance')}>
          <div className="vd-setting-row"><SelectField label={t('settings.language.label')} value={localePreference} options={[{ value: 'auto', label: t('common.automatic') }, ...localeMetadata.map(locale => ({ value: locale.id, label: locale.label }))]} onChange={value => void setLocalePreference(value as typeof localePreference).catch(error => publish(t('ui.settings.chooseLanguageFailed', { reason: reasonText(error) }), 'error'))} /></div>
          <div className="vd-setting-row"><span>{t('ui.settings.themeMode')}</span><div className="vd-setting-options" role="radiogroup" aria-label={t('ui.settings.themeMode')}><RadioOption name={themeModeName} value="auto" checked={themeMode === 'auto'} onChange={() => selectTheme('auto')}>{t('settings.theme.followSystem')}</RadioOption><RadioOption name={themeModeName} value="manual" checked={themeMode !== 'auto'} onChange={() => selectTheme(previousManualTheme.current)}>{t('ui.settings.manualTheme')}</RadioOption></div></div>
          <div className="vd-setting-row"><span>{t('ui.settings.palette')}</span><div className="vd-color-control"><div className="vd-theme-swatches" role="radiogroup" aria-label={t('settings.appearance')}>{themeOptions.map((theme, index) => <Tooltip key={theme.id} content={t(theme.labelKey)}><button type="button" role="radio" aria-label={t(theme.labelKey)} aria-checked={themeMode === theme.id} tabIndex={themeMode === theme.id || (themeMode === 'auto' && index === 0) ? 0 : -1} onClick={() => selectTheme(theme.id)} onKeyDown={event => { if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return; event.preventDefault(); const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? themeOptions.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + themeOptions.length) % themeOptions.length; selectTheme(themeOptions[nextIndex].id); const buttons = event.currentTarget.closest('[role="radiogroup"]')?.querySelectorAll<HTMLButtonElement>('[role="radio"]'); buttons?.[nextIndex]?.focus(); }} data-theme-value={theme.id} style={{ '--swatch': theme.preview[2] } as React.CSSProperties}><span />{themeMode === theme.id && <i aria-hidden="true">✓</i>}</button></Tooltip>)}</div><small className="vd-palette-name">{themeMode === 'auto' ? t('settings.theme.followSystem') : t(themeOptions.find(theme => theme.id === themeMode)!.labelKey)}</small></div></div>
        </SettingGroup>
        <SettingGroup title={t('ui.settings.desktop')}><SettingsForm onSubmit={() => void saveGroup('desktop')} onInvalid={invalidForm}>
          <div className="vd-setting-row"><span>{t('settings.launcher.visibility')}</span><div className="vd-setting-options" role="radiogroup" aria-label={t('settings.launcher.visibility')}>{(['always', 'downloading', 'hidden'] as LauncherVisibility[]).map(value => <RadioOption key={value} name={launcherVisibilityName} value={value} checked={draft.launcherVisibility === value} onChange={() => edit('desktop', { launcherVisibility: value })}>{t(`settings.launcher.${value}`)}</RadioOption>)}</div></div>
          <label className="vd-setting-toggle"><input type="checkbox" checked={draft.downloadStatusNotifications ?? true} onChange={event => edit('desktop', { downloadStatusNotifications: event.target.checked })} />{t('settings.downloadNotifications')}</label>{actions('desktop')}
        </SettingsForm></SettingGroup>
        <SettingGroup title={t('ui.settings.integration')} disclosure><SettingsForm onSubmit={() => void saveGroup('integration')}><label className="vd-setting-toggle"><input type="checkbox" checked={draft.associateDownloadLinks ?? true} onChange={event => edit('integration', { associateDownloadLinks: event.target.checked })} />{t('settings.associateDownloadLinks')}</label>{actions('integration')}</SettingsForm></SettingGroup>
      </div>
      <div hidden={active !== 'transfer'}>
        <SettingGroup title={t('ui.settings.location')}>
          <PathField label={t('settings.directory.label')} value={draft.useLastDownloadDirectory ? effectiveDownloadDirectory(draft) : draft.downloadDirectory} disabled={draft.useLastDownloadDirectory || saving === 'directory'} onChange={value => { setDirectoryError(undefined); edit('directory', { downloadDirectory: value }); }} onCommit={value => { if (isDirty('directory')) void commitDirectory(value); }} error={directoryError} onBrowse={browseDirectory ? chooseDirectory : undefined} options={[{ label: t('ui.settings.defaultDirectory'), value: initial.downloadDirectory }, ...(initial.lastDownloadDirectory ? [{ label: t('ui.settings.lastDirectory'), value: initial.lastDownloadDirectory }] : [])]} />
          <label className="vd-setting-toggle"><input type="checkbox" checked={draft.useLastDownloadDirectory ?? false} onChange={event => void saveGroup('directory', { useLastDownloadDirectory: event.target.checked })} />{t('ui.settings.useLast')}</label>
          <p className="vd-setting-hint">{t(draft.useLastDownloadDirectory ? 'ui.settings.lastHint' : 'ui.settings.fixedHint')}</p>
        </SettingGroup>
        <SettingGroup title={t('ui.settings.concurrency')}><p className="vd-setting-hint">{t('ui.settings.concurrencyHint')}</p><SettingsForm onSubmit={() => void saveGroup('concurrency')} onInvalid={invalidForm}><div className="vd-setting-fields vd-concurrency-fields">{ariaField('maxConcurrentDownloads', 'concurrency', t('settings.aria2.maxTasks'), { min: 1, max: 64 })}{ariaField('maxConnectionsPerServer', 'concurrency', t('settings.aria2.maxConnections'), { min: 1, max: 16 })}</div>{actions('concurrency')}</SettingsForm></SettingGroup>
        <SettingGroup title={t('ui.settings.bt')} disclosure><SettingsForm className="vd-setting-inline" onSubmit={() => void saveGroup('bt')} onInvalid={invalidForm}>{ariaField('btSeedRatio', 'bt', t('settings.aria2.seedRatio'), { min: 0.1, max: 1000, step: 0.1 })}{actions('bt')}</SettingsForm></SettingGroup>
        <SettingGroup title={t('ui.settings.cloud')} disclosure><SettingsForm onSubmit={() => void saveGroup('cleanup')}><label className="vd-setting-toggle"><input type="checkbox" aria-label={t('settings.transferredCleanup')} aria-describedby={cleanupHintId} checked={draft.deleteTransferredShareFilesAfterDownload} onChange={event => edit('cleanup', { deleteTransferredShareFilesAfterDownload: event.target.checked })} /><span>{t('settings.transferredCleanup')}<small id={cleanupHintId}>{t('ui.settings.cleanupHint')}</small></span></label>{actions('cleanup')}</SettingsForm></SettingGroup>
      </div>
      <div hidden={active !== 'network'}>
        <SettingGroup title={t('ui.settings.bandwidth')}><p className="vd-setting-hint">{t('settings.unlimitedHint')}</p><SettingsForm onSubmit={() => void saveGroup('bandwidth')} onInvalid={invalidForm}><div className="vd-setting-fields vd-bandwidth-fields">{(['overallDownloadLimit', 'p2pUploadLimit', 'cloudUploadLimit'] as const).map(key => <SettingsField key={key} label={t(`settings.${key}`)} type="number" min="0" step="0.1" required value={rateInputs[key]} onChange={event => rateChange(key, event.target.value)} onBlur={() => setRateInputs(current => ({ ...current, [key]: Number(current[key] || 0).toFixed(1) }))} />)}</div>{actions('bandwidth')}</SettingsForm></SettingGroup>
        <SettingGroup title={t('ui.settings.proxy')}><SettingsForm onSubmit={() => void saveGroup('proxy', { proxy: { ...draft.proxy, host: draft.proxy.host.trim(), username: draft.proxy.username.trim() } })} onInvalid={invalidForm}>
          <div className="vd-setting-choice vd-setting-row"><span id={proxyModeLabelId}>{t('ui.settings.connectionMode')}</span><div className="vd-setting-options" role="radiogroup" aria-labelledby={proxyModeLabelId}>{(['system', 'manual', 'direct'] as ProxyMode[]).map(mode => <RadioOption key={mode} name={proxyModeName} value={mode} checked={proxyMode(draft.proxy) === mode} onChange={() => edit('proxy', { proxy: withProxyMode(draft.proxy, mode) })}>{t(`settings.proxy.mode.${mode}`)}</RadioOption>)}</div></div>
          <fieldset className="vd-setting-fields" disabled={proxyMode(draft.proxy) !== 'manual'} hidden={proxyMode(draft.proxy) !== 'manual'}>
            <div className="vd-setting-field"><span>{t('settings.proxy.protocol')}</span>
              <div className="vd-setting-options" role="radiogroup" aria-label={t('settings.proxy.protocol')}>
                {(['http', 'https'] as const).map(protocol => <RadioOption key={protocol} name="proxy-protocol" value={protocol}
                  checked={draft.proxy.protocol === protocol} onChange={() => edit('proxy', { proxy: { ...draft.proxy, protocol } })}>{protocol.toUpperCase()}</RadioOption>)}
              </div>
            </div>
            {field(t('settings.proxy.server'), draft.proxy.host, value => edit('proxy', { proxy: { ...draft.proxy, host: value } }), { required: true, placeholder: '127.0.0.1' })}
            {field(t('settings.proxy.port'), draft.proxy.port, value => edit('proxy', { proxy: { ...draft.proxy, port: Number(value) } }), { type: 'number', min: 1, max: 65535, required: true })}
            {field(t('settings.proxy.usernameOptional'), draft.proxy.username, value => edit('proxy', { proxy: { ...draft.proxy, username: value } }), { autoComplete: 'off' })}
            {field(t('settings.proxy.passwordOptional'), draft.proxy.password, value => edit('proxy', { proxy: { ...draft.proxy, password: value } }), { type: 'password', autoComplete: 'new-password' })}
          </fieldset>{actions('proxy')}
        </SettingsForm></SettingGroup>
      </div>
      <div hidden={active !== 'advanced'}>
        <SettingGroup title={t('settings.xunlei.title')} disclosure><XunleiEngineDetection onAvailabilityChange={setXunleiAvailable} /><SettingsForm onSubmit={() => void saveGroup('xunlei')}><label className="vd-setting-toggle"><input type="checkbox" checked={draft.xunleiNativeEnabled ?? true} disabled={!xunleiAvailable} onChange={event => edit('xunlei', { xunleiNativeEnabled: event.target.checked })} />{t('settings.xunlei.enabled')}</label><p className="vd-setting-hint">{t('settings.xunlei.description')}</p>{actions('xunlei')}</SettingsForm></SettingGroup>
        <SettingGroup title={t('settings.agent.title')} disclosure><AgentAccessSettings initial={initial.agentAccess} onSave={configureAgentAccess} onNotice={value => publish(value.message, value.kind)} /></SettingGroup>
        <SettingGroup title={t('ui.settings.privacy')} disclosure><SettingsForm onSubmit={() => void savePrivacy()}><label className="vd-setting-toggle"><input type="checkbox" aria-label={t('settings.privacy.enabled')} aria-describedby={privacyHintId} checked={privacyEnabled} disabled={privacyBusy} onChange={event => void togglePrivacy(event.target.checked)} /><span>{t('settings.privacy.enabled')}<small id={privacyHintId}>{t('settings.privacy.description')}</small></span></label><fieldset className="vd-privacy-fields" hidden={!privacyEnabled} disabled={!privacyEnabled || privacyBusy}><div className="vd-setting-fields">
          {passwordConfigured && field(t('settings.privacy.currentPassword'), currentPassword, setCurrentPassword, { type: 'password', autoComplete: 'current-password' })}
          {field(t('settings.privacy.newPassword'), newPassword, setNewPassword, { type: 'password', autoComplete: 'new-password', placeholder: passwordConfigured ? t('settings.privacy.keepPassword') : t('settings.privacy.passwordPlaceholder') })}
          {field(t('settings.privacy.confirmPassword'), confirmPassword, setConfirmPassword, { type: 'password', autoComplete: 'new-password' })}
        </div>{privacyError && <p className="vd-field-error" role="alert">{privacyError}</p>}<div className="vd-setting-actions"><SettingsSaveButton disabled={!privacyEnabled || privacyBusy || !configurePrivacyDownload}>{t('settings.privacy.savePassword')}</SettingsSaveButton></div></fieldset></SettingsForm></SettingGroup>
        <SettingGroup title={t('ui.settings.video')} disclosure><SettingsForm onSubmit={() => void saveGroup('cookie', { videoCookieFile: draft.videoCookieFile?.trim() ?? '' })}><label htmlFor={cookiePathId}>{t('settings.videoCookies.path')}</label><p className="vd-setting-hint">{t('settings.videoCookies.description')}</p><div className="vd-settings-path"><input id={cookiePathId} value={draft.videoCookieFile ?? ''} onChange={event => edit('cookie', { videoCookieFile: event.target.value })} placeholder={t('settings.videoCookies.placeholder')} /><button className="vd-secondary" type="button" disabled={!browseVideoCookieFile} onClick={() => void chooseCookie()}>{t('settings.videoCookies.choose')}</button><button type="button" className="vd-secondary" disabled={!draft.videoCookieFile} onClick={() => edit('cookie', { videoCookieFile: '' })}>{t('settings.videoCookies.clear')}</button></div>{actions('cookie')}</SettingsForm></SettingGroup>
        <SettingGroup title={t('ui.settings.ai')} disclosure><SettingsForm onSubmit={() => void saveAi()} onInvalid={invalidForm}><label className="vd-setting-toggle"><input type="checkbox" checked={ai.enabled} disabled={aiBusy} onChange={event => changeAi({ enabled: event.target.checked })} />{t('settings.ai.enabled')}</label><p className="vd-setting-hint">{t('ui.settings.aiDisclosure')}</p><fieldset className="vd-setting-fields" hidden={!ai.enabled} disabled={!ai.enabled || aiBusy}>
          {field(t('settings.ai.serviceAddress'), ai.baseUrl, value => changeAi({ baseUrl: value }), { required: true, type: 'url', placeholder: 'https://api.example.com/v1' })}
          {field(t('settings.ai.apiKey'), aiKey, changeAiKey, { error: aiError.key, hint: ai.apiKeyConfigured ? t('ui.settings.aiKeyHint') : undefined, type: 'password', autoComplete: 'new-password', placeholder: ai.apiKeyConfigured ? t('settings.ai.apiKeyConfigured') : t('settings.ai.apiKeyPlaceholder') })}
          <InputPicker className="vd-model-picker" label={t('settings.ai.model')} value={ai.model} editable={false}
            options={[{ value: '', label: t('settings.ai.selectModel') }, ...Array.from(new Set([...(ai.model ? [ai.model] : []), ...models])).map(value => ({ value, label: value }))]}
            onChange={value => changeAi({ model: value })} error={aiError.model} disabled={!ai.enabled || aiBusy}
            action={{ label: t('ui.settings.loadModels'), icon: 'refresh', showLabel: true, busy: aiLoading, disabled: !loadAiModels, onClick: () => void fetchModels() }} />
        </fieldset><div className="vd-setting-actions"><SettingsSaveButton disabled={aiBusy || !saveAiSettings}>{aiSaving ? t('common.saving') : t('ui.settings.saveGroup', { group: t('ui.settings.ai') })}</SettingsSaveButton></div></SettingsForm></SettingGroup>
        <SettingGroup title={t('ui.settings.rpc')} disclosure><p className="vd-setting-hint">{t('settings.aria2.rpcHelp')}</p><SettingsForm onSubmit={() => void saveGroup('rpc', { aria2: { rpcToken: draft.aria2.rpcToken.trim() } })} onInvalid={invalidForm}><div className="vd-setting-fields">{ariaField('rpcPort', 'rpc', t('settings.aria2.rpcPort'), { min: 1024, max: 65535 })}<label><span>{t('settings.aria2.rpcTokenOptional')}</span><span className="vd-secret-control"><input aria-label={t('settings.aria2.rpcToken')} type={showRpcToken ? 'text' : 'password'} autoComplete="new-password" value={draft.aria2.rpcToken} onChange={event => edit('rpc', { aria2: { rpcToken: event.target.value } })} /><Tooltip content={showRpcToken ? t('settings.aria2.hideToken') : t('settings.aria2.showToken')}><button type="button" aria-label={showRpcToken ? t('settings.aria2.hideToken') : t('settings.aria2.showToken')} onClick={() => setShowRpcToken(value => !value)}><Eye visible={showRpcToken} /></button></Tooltip></span></label></div>{actions('rpc')}</SettingsForm></SettingGroup>
        <SettingGroup title={t('ui.settings.diagnostics')} disclosure><SettingsForm onSubmit={() => void saveGroup('logging')}><label className="vd-setting-toggle"><input type="checkbox" aria-label={t('settings.debugLogging')} aria-describedby={loggingHintId} checked={draft.aria2.debugLogging} onChange={event => edit('logging', { aria2: { debugLogging: event.target.checked } })} /><span>{t('settings.debugLogging')}<small id={loggingHintId}>{t('settings.debugLogging.description')}</small></span></label>{actions('logging')}</SettingsForm></SettingGroup>
      </div>
    </div>
  </section>;
}
