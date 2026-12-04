import { useId, useRef } from 'react';
import { Icon, type IconName } from './Icon';
import { OptionPopover, useOptionPopover, type FieldOption } from './OptionPopover';

export interface InputPickerProps {
  label: string; value: string; onChange(value: string): void; onCommit?(value: string): void;
  options?: readonly FieldOption[]; optionsLabel?: string; editable?: boolean; placeholder?: string;
  action?: { label: string; icon?: IconName; onClick(): void; showLabel?: boolean; disabled?: boolean; busy?: boolean };
  disabled?: boolean; error?: string; hint?: string; id?: string; className?: string; controlClassName?: string;
}

/** A field and its dropdown stay connected; the optional action sits alongside. */
export function InputPicker({ label, value, onChange, onCommit, options = [], optionsLabel = label, editable = true, placeholder,
  action, disabled, error, hint, id, className = '', controlClassName = '' }: InputPickerProps) {
  const generatedId = useId(), fieldId = id ?? generatedId, anchorRef = useRef<HTMLDivElement>(null), rowRef = useRef<HTMLDivElement>(null);
  const seen = new Set<string>();
  const choices = options.filter(option => { if (seen.has(option.value)) return false; seen.add(option.value); return true; });
  const controller = useOptionPopover({ value, options: choices, onChange: next => { onChange(next); onCommit?.(next); }, disabled });
  const message = error || hint;
  const selected = choices.find(option => option.value === value);
  const combobox = {
    role: 'combobox' as const, 'aria-expanded': controller.open, 'aria-haspopup': 'listbox' as const,
    'aria-controls': controller.open ? controller.id : undefined,
    'aria-activedescendant': controller.open ? `${controller.id}-${controller.activeIndex}` : undefined,
    onClick: controller.toggle, onKeyDown: controller.onKeyDown,
  };
  return <div className={`vd-input-picker ${className}`} data-invalid={!!error || undefined}>
    <label htmlFor={fieldId}>{label}</label>
    <div className="vd-input-picker-row" ref={rowRef}
      onBlur={event => { if (!rowRef.current?.contains(event.relatedTarget)) onCommit?.(value); }}>
      <div className={`vd-input-picker-control ${controlClassName}`} ref={anchorRef}>
      {editable ? <>
        <input id={fieldId} value={value} disabled={disabled} placeholder={placeholder} spellCheck={false} autoComplete="off"
          aria-invalid={!!error || undefined} aria-describedby={message ? `${fieldId}-description` : undefined}
          onChange={event => onChange(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); onCommit?.(value); } }} />
        {choices.length > 0 && <button {...combobox} ref={controller.triggerRef} type="button" className="vd-icon-button vd-input-picker-options"
          disabled={disabled} aria-label={optionsLabel} data-tooltip={optionsLabel}><Icon name="chevronDown" size={14}/></button>}
      </> : <button {...combobox} id={fieldId} ref={controller.triggerRef} type="button" className="vd-input-picker-select"
        disabled={disabled} aria-label={label} aria-invalid={!!error || undefined} aria-describedby={message ? `${fieldId}-description` : undefined}>
        <span>{selected?.label ?? (value || placeholder)}</span><Icon name="chevronDown" size={14}/>
      </button>}
      </div>
      {action && <button type="button" className={`vd-input-picker-action${action.showLabel ? ' has-label' : ''}`} disabled={disabled || action.disabled || action.busy}
        aria-label={action.label} aria-busy={action.busy || undefined} data-tooltip={action.label} onClick={action.onClick}>
        {(action.busy || action.icon) && <Icon name={action.busy ? 'loading' : action.icon!} size={16}/>} {action.showLabel && <span>{action.label}</span>}
      </button>}
    </div>
    {message && <div className="vd-field-hint" id={`${fieldId}-description`} role={error ? 'alert' : undefined}>{message}</div>}
    <OptionPopover controller={controller} options={choices} value={value} label={optionsLabel} anchorRef={anchorRef}/>
  </div>;
}
