import { t } from '../i18n';
import { Icon } from '../ui';
import type { DownloadActionRequest, ResolvedRowActions } from '../lib/taskActions';

export function DownloadRowActions({ actions, name, child = false, disabled = false, onAction, onMore }: {
  actions: ResolvedRowActions;
  name: string;
  child?: boolean;
  disabled?: boolean;
  onAction(request: DownloadActionRequest): void;
  onMore(anchor: DOMRect): void;
}) {
  const primary = actions.primary;
  const ariaLabel = primary?.command === 'open_directory'
    ? t('download.quick.directory.aria', { name }) : `${primary?.label ?? ''} ${name}`;
  return <span className={child ? 'child-actions' : 'task-actions'} role="cell">
    {primary && <button type="button" className="task-quick-action" disabled={disabled || !primary.enabled}
      aria-label={ariaLabel} title={primary.tooltip} onClick={event => { event.stopPropagation(); onAction(primary.request); }}>
      <Icon name={primary.icon} size={15} />
    </button>}
    {actions.menu.length > 0 && <button type="button" className="task-more-button" disabled={disabled || actions.menu.every(item => !item.enabled)}
      aria-haspopup="menu"
      aria-label={`${t('download.moreActions')} ${name}`} title={actions.notice || t('download.moreActions')}
      onClick={event => { event.stopPropagation(); onMore(event.currentTarget.getBoundingClientRect()); }}>
      <Icon name="more" size={15} />
    </button>}
    {!primary && actions.menu.length === 0 && actions.notice && <span className="queue-action-notice" role="img" aria-label={actions.notice} title={actions.notice}><Icon name="info" size={15} /></span>}
  </span>;
}
