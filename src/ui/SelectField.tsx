import { useId } from 'react';
import { Icon } from './Icon';
import { OptionPopover, useOptionPopover, type FieldOption } from './OptionPopover';

export interface SelectFieldProps {
  label: string; value: string; options: readonly FieldOption[]; onChange(value: string): void;
  disabled?: boolean; id?: string; className?: string;
}
export function SelectField({ label, value, options, onChange, disabled, id, className = '' }: SelectFieldProps) {
  const generatedId = useId(), fieldId = id ?? generatedId;
  const controller = useOptionPopover({ value, options, onChange, disabled });
  const selected = options.find(option => option.value === value);
  return <div className={`vd-select-field ${className}`}>
    <label id={`${fieldId}-label`} htmlFor={fieldId}>{label}</label>
    <button id={fieldId} ref={controller.triggerRef} type="button" role="combobox" className="vd-select-trigger" disabled={disabled}
      aria-labelledby={`${fieldId}-label`} aria-expanded={controller.open} aria-controls={controller.open ? controller.id : undefined}
      aria-activedescendant={controller.open ? `${controller.id}-${controller.activeIndex}` : undefined} aria-haspopup="listbox"
      onClick={controller.toggle} onKeyDown={controller.onKeyDown}>
      <span>{selected?.label ?? value}</span><Icon name="chevronDown" size={14}/>
    </button>
    <OptionPopover controller={controller} options={options} value={value} label={label}/>
  </div>;
}
