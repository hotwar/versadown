import { useEffect, useRef, useState } from 'react';
import { ConfirmResource, ParseResult } from '../lib/types';
import { VideoFormatCard } from './VideoFormatCard';
import { MagnetMetadataHint } from './MagnetMetadataHint';
import { ResourceFileRow, resourceFileCategory } from './ResourceFileRow';
import { t, useTranslation } from '../i18n';
import { GlassActionButton, Icon, PathField, StatusRegion, useDialogFocus, type FieldOption } from '../ui';
import { getCloudProviderCatalog } from '../lib/cloudApi';
import type { UnofficialShareScope } from '../lib/cloudTypes';

interface ParseConfirmDialogProps {
  result: ParseResult;
  placement?: 'modal' | 'header';
  downloadDirectory?: string;
  directoryOptions?: readonly FieldOption[];
  browseDirectory?(currentDirectory: string): Promise<string | null>;
  privacyEnabled?: boolean;
  onConfirm(selectedIds: string[], destinationDirectory?: string, privateDownload?: boolean): void | Promise<void>;
  onSelectionChange(selectedIds: string[]): void;
  onClose(): void;
}

type ResourceFilter = 'all' | 'video' | 'other';

function cloudShareProvider(planSource: string): string | undefined {
  if (!planSource.startsWith('cloud-share://')) return undefined;
  return planSource.slice('cloud-share://'.length).split('/', 1)[0];
}

/** The backend catalog's declaration of how much of this provider's public-share reading is unofficial. */
function useUnofficialShareScope(providerKey: string | undefined): UnofficialShareScope {
  const [scope, setScope] = useState<UnofficialShareScope>('none');
  useEffect(() => {
    setScope('none');
    if (!providerKey) return;
    let cancelled = false;
    void getCloudProviderCatalog().then((catalog) => {
      if (!cancelled) setScope(catalog.find((descriptor) => descriptor.provider === providerKey)?.publicSharesUnofficial ?? 'none');
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [providerKey]);
  return scope;
}

function pathParts(value: string): string[] {
  return value.trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/').split('/').filter(Boolean);
}

function relativePathParts(value: string, downloadDirectory?: string): string[] {
  const parts = pathParts(value);
  const directory = pathParts(downloadDirectory ?? '');
  const sharesDirectory = directory.length > 0 && directory.every((part, index) => parts[index]?.toLocaleLowerCase() === part.toLocaleLowerCase());
  const relative = sharesDirectory ? parts.slice(directory.length) : parts;
  return /^[a-z]:$/i.test(relative[0] ?? '') ? relative.slice(1) : relative;
}

function displayResourceName(resource: ConfirmResource, downloadDirectory?: string): string {
  const parts = relativePathParts(resource.name, downloadDirectory);
  if (!parts.length) return resource.name;
  return parts.join('/');
}

function resourceCategory(resource: ConfirmResource): Exclude<ResourceFilter, 'all'> {
  return resourceFileCategory(resource);
}

function SelectAllCheckbox({ checked, indeterminate, disabled, onChange }: { checked: boolean; indeterminate: boolean; disabled?: boolean; onChange(): void }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (input.current) input.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return <input ref={input} type="checkbox" aria-label={t('batch.selectAllFiles')} checked={checked} disabled={disabled} onChange={onChange} />;
}

export function ParseConfirmDialog({ result, placement = 'modal', downloadDirectory, directoryOptions, browseDirectory, privacyEnabled = false, onConfirm, onSelectionChange, onClose }: ParseConfirmDialogProps) {
  const { t } = useTranslation();
  const resources = result.resources;
  const dialogRef = useRef<HTMLElement>(null);
  const [privateDownload, setPrivateDownload] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const submitInFlight = useRef(false);
  const requestClose = onClose;
  useDialogFocus({ open: placement === 'modal', containerRef: dialogRef, onClose: requestClose });
  const [showPassword, setShowPassword] = useState(false);
  const [showProcessing, setShowProcessing] = useState(false);
  const processing = result.processing.filter(step => step.trim().length > 0);
  const hasPassword = Boolean(result.discoveredPassword?.trim());
  const hasProcessing = processing.length > 0 || hasPassword;
  const [filter, setFilter] = useState<ResourceFilter>('all');
  const [destinationOverride, setDestinationOverride] = useState<string>();
  useEffect(() => { setDestinationOverride(undefined); setPrivateDownload(false); setFeedbackError(undefined); }, [result.taskId]);
  const destination = destinationOverride || downloadDirectory || '';
  const selected = resources.filter((item) => item.selected).map((item) => item.id);
  const canConfirm = resources.length === 0 ? !result.isBitTorrent : selected.length > 0;
  const waitingForMetadata = Boolean(result.isBitTorrent && resources.length === 0);
  const selectedCount = resources.length ? selected.length : result.isBitTorrent ? 0 : 1;
  const visibleResources = filter === 'all' ? resources : resources.filter((resource) => resourceCategory(resource) === filter);
  const allSelected = resources.length > 0 && selected.length === resources.length;
  const providerKey = cloudShareProvider(result.taskId);
  const unofficialScope = useUnofficialShareScope(providerKey);
  const unofficialShare = unofficialScope === 'all' || (unofficialScope === 'folders' && Boolean(result.shareRootDirectory));
  useEffect(() => {
    setShowProcessing(false);
    setShowPassword(false);
  }, [result.taskId]);
  const taskTitle = result.title && !result.title.startsWith('magnet:') ? result.title : (result.isBitTorrent ? t('download.kind.torrentTask') : t('download.content'));
  const changeSelection = (resourceId: string) => {
    onSelectionChange(resources.map((item) => item.id === resourceId ? { ...item, selected: !item.selected } : item).filter((item) => item.selected).map((item) => item.id));
  };
  const toggleAll = () => onSelectionChange(allSelected ? [] : resources.map((resource) => resource.id));
  const chooseDestination = async () => {
    try {
      const selectedDirectory = await browseDirectory?.(destination || downloadDirectory || '');
      if (selectedDirectory) { setDestinationOverride(selectedDirectory === downloadDirectory ? undefined : selectedDirectory); setFeedbackError(undefined); }
    } catch (error) { setFeedbackError(error instanceof Error ? error.message : String(error)); }
  };
  const confirm = async () => {
    if (!canConfirm || submitInFlight.current) return;
    submitInFlight.current = true;
    setSubmitting(true);
    setFeedbackError(undefined);
    try {
      await (privacyEnabled && privateDownload ? onConfirm(selected, destinationOverride, true) : onConfirm(selected, destinationOverride));
    } catch (error) {
      setFeedbackError(error instanceof Error ? error.message : String(error));
    } finally { submitInFlight.current = false; setSubmitting(false); }
  };
  const dialog = <section ref={dialogRef} tabIndex={-1} className={`confirm-dialog v009-confirm-dialog${placement === 'header' ? ' header-confirm-dialog' : ''}`} role="dialog" aria-modal={placement === 'modal' || undefined} aria-label={t('download.confirmContent')}>
    <header><div className="confirm-dialog-title"><span aria-hidden="true"><Icon name="download" size={16} /></span><h2>{t('composer.title')}</h2></div><button aria-label={t('download.closeConfirm')} onClick={requestClose}><Icon name="close" size={16} /></button></header>
    {!providerKey && !result.video && <div className="parse-task-summary"><span className={`parse-task-icon${result.isBitTorrent ? ' torrent' : ''}`} aria-hidden="true"><Icon name={result.isBitTorrent ? 'magnet' : 'download'} size={16} /></span><div><strong title={taskTitle}>{taskTitle}</strong><p>{resources.length ? t('batch.selectedFiles', { selected: selected.length, total: resources.length }) : result.isBitTorrent ? t('download.connectingMetadata') : t('download.singleFile')}</p></div></div>}
    {result.video ? <div className="video-confirm-scroll"><VideoFormatCard video={result.video} selected={true} disabled={submitting} formatIds={selected} onSelectFormat={changeSelection} /></div> : <div className="parse-resource-card">
      {resources.length > 0 && <div className="parse-resource-toolbar">
        <label className="parse-select-all"><SelectAllCheckbox disabled={submitting} checked={allSelected} indeterminate={selected.length > 0 && !allSelected} onChange={toggleAll} /><span>{t('batch.selectAll')}</span></label>
        <b>{t('batch.selectedFiles', { selected: selected.length, total: resources.length })}</b>
        <div className="parse-resource-filters" role="group" aria-label={t('batch.filter.types')}>
          {(['all', 'video', 'other'] as ResourceFilter[]).map((option) => <button key={option} type="button" className={filter === option ? 'active' : ''} onClick={() => setFilter(option)}>{t(`batch.filter.${option}` as Parameters<typeof t>[0])}</button>)}
        </div>
      </div>}
      <div className="resource-list">{resources.length ? visibleResources.map((resource) => <ResourceFileRow key={resource.id} resource={resource} disabled={submitting} displayName={result.isBitTorrent ? resource.name : displayResourceName(resource, downloadDirectory)} onToggle={() => changeSelection(resource.id)} />) : <p className="resource-loading">{t('download.retrievingFileInfo')}</p>}</div>
      {result.isBitTorrent && !resources.length && <MagnetMetadataHint key={result.taskId} />}
      {unofficialShare && <p className="parse-unofficial-notice" role="note">{t('cloud.share.unofficialNotice')}</p>}
    </div>}
    {hasProcessing && <button className="disclosure" onClick={() => setShowProcessing(!showProcessing)}>{showProcessing ? t('common.collapse') : t('common.view')} {t('download.postProcessingAndPassword')} <Icon name={showProcessing ? 'chevronUp' : 'chevronDown'} size={14} /></button>}
    {hasProcessing && showProcessing && <div className="processing-summary"><ul>{processing.map((step) => <li key={step}>{step}</li>)}</ul>{hasPassword && <p>{t('download.archivePassword')}：<code>{showPassword ? result.discoveredPassword : '••••••••'}</code><button onClick={() => setShowPassword(!showPassword)}>{showPassword ? t('common.hide') : t('common.show')}</button></p>}</div>}
    <footer className="confirm-download-footer">
      <PathField disabled={submitting} label={t('composer.destination')} value={destination} options={directoryOptions}
        onChange={value => { setDestinationOverride(value); setFeedbackError(undefined); }} onBrowse={browseDirectory ? () => void chooseDestination() : undefined} />
      {privacyEnabled && <label className="confirm-privacy" data-tooltip={t('composer.privacyHint')}><input type="checkbox" disabled={submitting} checked={privateDownload} onChange={event => setPrivateDownload(event.target.checked)} /><Icon name="eyeOff" size={15} />{t('composer.privacy')}</label>}
      <div className="confirm-submit-bar"><StatusRegion scope="dialog" kind={feedbackError ? 'error' : submitting || waitingForMetadata ? 'working' : 'info'} message={feedbackError ?? (submitting ? t('download.submitting') : canConfirm ? t('composer.confirmReady', { count: selectedCount }) : waitingForMetadata ? t('download.retrievingFileInfo') : t('composer.selectFiles'))} />
        <div className="confirm-submit-actions"><button onClick={requestClose}>{t('common.back')}</button><GlassActionButton disabled={!canConfirm || submitting} onClick={() => void confirm()}>{submitting ? t('download.submitting') : t('download.downloadNow')} <span>{selectedCount}</span></GlassActionButton></div>
      </div>
    </footer>
  </section>;
  return placement === 'header' ? dialog : <div className="modal-backdrop" role="presentation">{dialog}</div>;
}
