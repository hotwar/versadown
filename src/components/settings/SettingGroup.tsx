import { createContext, useContext, useId, useState, type ButtonHTMLAttributes, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import { useTranslation } from '../../i18n';
import { Icon } from '../../ui';

export function SettingGroup({ title, disclosure, children }: { title: string; disclosure?: boolean; children: ReactNode }) {
  const id = useId();
  const [hasOpened, setHasOpened] = useState(false);
  return disclosure
    ? <details className="vd-setting-group vd-setting-disclosure" onToggle={event => { if (event.currentTarget.open) setHasOpened(true); }}><summary>{title}<Icon name="chevronDown" size={13} /></summary>{hasOpened && children}</details>
    : <section className="vd-setting-group" aria-labelledby={id}><h3 id={id}>{title}</h3>{children}</section>;
}

/** Keep every explicit settings save on the shared themed primary treatment. */
export function SettingsSaveButton(props: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'className'>) {
  return <button {...props} type="submit" className="vd-primary vd-settings-save-button" />;
}

const ValidationContext = createContext<Record<string, string>>({});
export function SettingsField({ label, error, hint, adornment, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; hint?: string; adornment?: ReactNode }) {
  const generatedId = useId(), id = props.id ?? generatedId;
  const errors = useContext(ValidationContext), message = error || errors[id];
  return <div className="vd-setting-field">
    <label htmlFor={id}>{label}</label>
    <div className={adornment ? 'vd-secret-control' : undefined}>
      <input {...props} id={id} aria-label={label} aria-invalid={!!message || undefined} aria-describedby={message ? `${id}-error` : hint ? `${id}-hint` : props['aria-describedby']} />{adornment}
    </div>
    {message && <p id={`${id}-error`} className="vd-field-error" role="alert">{message}</p>}
    {hint && <small id={`${id}-hint`} className="vd-setting-field-hint">{hint}</small>}
  </div>;
}

/** Validate once on submit and place errors directly beneath their own fields. */
export function SettingsForm({ children, onSubmit, onInvalid, className }: { children: ReactNode; onSubmit(): void; onInvalid?(details: readonly string[]): void; className?: string }) {
  const { t } = useTranslation();
  const [errors, setErrors] = useState<Record<string, string>>({});
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const controls = Array.from(event.currentTarget.elements).filter((element): element is HTMLInputElement => element instanceof HTMLInputElement && element.willValidate);
    const invalid = controls.filter(control => !control.validity.valid);
    const next: Record<string, string> = {};
    invalid.forEach(control => {
      next[control.id] = control.validity.valueMissing ? t('ui.settings.requiredField')
        : control.validity.rangeUnderflow ? t('ui.settings.minimumValue', { value: control.min })
        : control.validity.rangeOverflow ? t('ui.settings.maximumValue', { value: control.max })
        : t('ui.settings.invalidField');
    });
    setErrors(next);
    if (invalid.length) {
      invalid[0].focus();
      onInvalid?.(invalid.map(control => {
        const label = control.getAttribute('aria-label') || control.labels?.[0]?.textContent;
        return label ? `${label}: ${next[control.id]}` : next[control.id];
      }));
      return;
    }
    onSubmit();
  }
  return <ValidationContext.Provider value={errors}><form className={className} noValidate onSubmit={submit} onChange={event => {
    if (!(event.target instanceof HTMLInputElement)) return;
    const id = event.target.id;
    setErrors(current => { if (!(id in current)) return current; const next = { ...current }; delete next[id]; return next; });
  }}>{children}</form></ValidationContext.Provider>;
}
