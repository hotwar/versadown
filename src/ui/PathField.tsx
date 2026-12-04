import { useId, useRef } from 'react';
import { useTranslation } from '../i18n';
import { Icon } from './Icon';
import { OptionPopover, useOptionPopover, type FieldOption } from './OptionPopover';

export interface PathFieldProps {
  label: string; value: string; onChange(value: string): void; onCommit?(value: string): void;
  onBrowse?(): void; options?: readonly FieldOption[]; disabled?: boolean; error?: string; hint?: string; id?: string; className?: string;
}
export function PathField({ label, value, onChange, onCommit, onBrowse, options = [], disabled, error, hint, id, className = '' }: PathFieldProps) {
  const { t } = useTranslation();
  const generatedId = useId(), fieldId = id ?? generatedId, anchorRef = useRef<HTMLDivElement>(null);
  const controller = useOptionPopover({ value, options, onChange: next => { onChange(next); onCommit?.(next); }, disabled });
  const message = error || hint;
  return <div className={`vd-path-field ${className}`} data-invalid={!!error || undefined}>
    <label htmlFor={fieldId}>{label}</label>
    <div className="vd-path-control" ref={anchorRef} onBlur={event => { if (!anchorRef.current?.contains(event.relatedTarget)) onCommit?.(value); }}>
      <input id={fieldId} value={value} disabled={disabled} spellCheck={false} autoComplete="off" aria-invalid={!!error || undefined}
        aria-describedby={message ? `${fieldId}-description` : undefined} onChange={event => onChange(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); onCommit?.(value); } }}/>
      {options.length > 0 && <button type="button" ref={controller.triggerRef} className="vd-icon-button vd-path-options" disabled={disabled}
        role="combobox" aria-label={t('ui.directoryOptions')} data-tooltip={t('ui.directoryOptions')} aria-haspopup="listbox"
        aria-expanded={controller.open} aria-controls={controller.open ? controller.id : undefined}
        aria-activedescendant={controller.open ? `${controller.id}-${controller.activeIndex}` : undefined}
        onClick={controller.toggle} onKeyDown={controller.onKeyDown}><Icon name="chevronDown" size={14}/></button>}
      {onBrowse && <button type="button" className="vd-icon-button vd-path-browse" disabled={disabled} aria-label={t('ui.chooseDirectory')} data-tooltip={t('ui.chooseDirectory')} onClick={onBrowse}><Icon name="folder" size={16}/></button>}
    </div>
    {message && <div className="vd-field-hint" id={`${fieldId}-description`}>{message}</div>}
    <OptionPopover controller={controller} options={options} value={value} label={t('ui.directoryOptions')} anchorRef={anchorRef}/>
  </div>;
}
