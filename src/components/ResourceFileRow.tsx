import { formatBytes } from '../lib/downloadEvents';
import { ConfirmResource } from '../lib/types';
import { t } from '../i18n';
import { Icon } from '../ui';

const videoExtension = /\.(?:3gp|avi|flv|m4v|mkv|mov|mp4|mpeg|mpg|rmvb|ts|webm|wmv)$/i;

export function resourceFileCategory(resource: ConfirmResource): 'video' | 'other' {
  return videoExtension.test(resource.name) ? 'video' : 'other';
}

export function displayResourceSize(value: string): string {
  const matches = [...value.matchAll(/(\d+)\s*B\b/gi)];
  const bytes = Number(matches.at(-1)?.[1]);
  return Number.isSafeInteger(bytes) ? formatBytes(bytes) : value;
}

function resourceExtension(name: string): string {
  const leaf = name.replaceAll('\\', '/').split('/').at(-1) ?? name;
  const dot = leaf.lastIndexOf('.');
  return dot > 0 && dot < leaf.length - 1 ? leaf.slice(dot + 1).toLowerCase() : '—';
}

function ResourceFileIcon({ resource }: { resource: ConfirmResource }) {
  const category = resourceFileCategory(resource);
  return <span className={`parse-file-icon ${category}`} aria-hidden="true"><Icon name={category === 'video' ? 'fileVideo' : 'file'} size={15} /></span>;
}

export function ResourceFileRow({ resource, displayName = resource.name, disabled = false, showExtension = false, compact = false, onToggle }: {
  resource: ConfirmResource;
  displayName?: string;
  disabled?: boolean;
  showExtension?: boolean;
  compact?: boolean;
  onToggle(): void;
}) {
  return <label className={`resource${resource.selected ? ' selected' : ''}${compact ? ' batch-resource-row' : ''}`}>
    <input type="checkbox" aria-label={t('batch.selectNamed', { name: displayName })} checked={resource.selected} disabled={disabled} onChange={onToggle} />
    <ResourceFileIcon resource={resource} />
    <span title={resource.name}>{displayName}</span>
    {showExtension && <small className="resource-extension">{resourceExtension(displayName)}</small>}
    <small className="resource-size">{displayResourceSize(resource.size)}</small>
  </label>;
}
