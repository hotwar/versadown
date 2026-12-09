import { useCallback, useEffect, useRef, useState } from 'react';
import type { LauncherVisibility } from '../lib/types';
import { t, useTranslation } from '../i18n';
import { Icon, type IconName } from '../ui';

export type LauncherMenuAction = 'hide_manager' | 'new_download' | 'start_all' | 'pause_all' | 'quit';

interface LauncherContextMenuProps {
  downloadSpeed: string;
  managerVisible: boolean;
  visibility: LauncherVisibility;
  onAction(action: LauncherMenuAction): void;
  onVisibilityChange(visibility: LauncherVisibility): void;
  onClose(): void;
  onElement(element: HTMLElement | null): void;
}

const visibilityOptions: Array<{ value: LauncherVisibility; label: Parameters<typeof t>[0]; icon: IconName }> = [
  { value: 'always', label: 'launcher.visibility.always', icon: 'eye' },
  { value: 'downloading', label: 'launcher.visibility.downloading', icon: 'download' },
  { value: 'hidden', label: 'launcher.visibility.hidden', icon: 'eyeOff' },
];

export function LauncherContextMenu({ downloadSpeed, managerVisible, visibility, onAction, onVisibilityChange, onClose, onElement }: LauncherContextMenuProps) {
  const { t: translate } = useTranslation();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const captureMenu = useCallback((element: HTMLDivElement | null) => {
    menuRef.current = element;
    onElement(element);
  }, [onElement]);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>('[role^="menuitem"]')?.focus();
    const closeForEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    const closeForBlur = () => onClose();
    window.addEventListener('keydown', closeForEscape);
    window.addEventListener('blur', closeForBlur);
    return () => {
      window.removeEventListener('keydown', closeForEscape);
      window.removeEventListener('blur', closeForBlur);
    };
  }, [onClose, settingsOpen]);

  function moveFocus(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]') ?? []);
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : event.key === 'ArrowDown' ? (current + 1) % items.length : (current - 1 + items.length) % items.length;
    items[next].focus();
  }

  const runAction = (action: LauncherMenuAction) => {
    onClose();
    onAction(action);
  };

  return <div className="launcher-menu-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={captureMenu} className="task-context-menu launcher-context-menu" role="menu" aria-label={settingsOpen ? translate('launcher.visibility.settings') : translate('launcher.menu')} onKeyDown={moveFocus}>
      {settingsOpen ? <>
        <header><b>{translate('launcher.visibility.title')}</b><button type="button" aria-label={translate('launcher.backToMenu')} onClick={() => setSettingsOpen(false)}><Icon name="chevronLeft" size={16} /></button></header>
        {visibilityOptions.map((option) => <div key={option.value}><button role="menuitemradio" aria-checked={visibility === option.value} className={visibility === option.value ? 'selected' : undefined} onClick={() => { onVisibilityChange(option.value); onClose(); }}><Icon name={option.icon} size={16} /><span>{translate(option.label)}</span>{visibility === option.value && <Icon name="check" size={13} />}</button></div>)}
      </> : <>
        <div className="launcher-menu-speed" aria-label={translate('launcher.currentOverallSpeed')}><span>{translate('launcher.currentSpeed')}</span><strong>{downloadSpeed}</strong></div>
        <div><button role="menuitem" onClick={() => runAction('hide_manager')}><Icon name={managerVisible ? 'monitorOff' : 'monitor'} size={16} /><span>{managerVisible ? translate('launcher.hideMainWindow') : translate('launcher.showMainWindow')}</span></button></div>
        <div><button role="menuitem" onClick={() => runAction('new_download')}><Icon name="plus" size={16} /><span>{translate('launcher.newDownload')}</span></button></div>
        <div><button role="menuitem" onClick={() => runAction('start_all')}><Icon name="play" size={16} /><span>{translate('launcher.startAll')}</span></button></div>
        <div><button role="menuitem" onClick={() => runAction('pause_all')}><Icon name="pause" size={16} /><span>{translate('launcher.pauseAll')}</span></button></div>
        <div className="menu-separated"><button role="menuitem" aria-haspopup="menu" onClick={() => setSettingsOpen(true)}><Icon name="settings" size={16} /><span>{translate('launcher.visibility.title')}</span><Icon name="chevronRight" size={13} /></button></div>
        <div className="menu-separated"><button role="menuitem" className="danger" onClick={() => runAction('quit')}><Icon name="power" size={16} /><span>{translate('launcher.quit')}</span></button></div>
      </>}
    </div>
  </div>;
}
