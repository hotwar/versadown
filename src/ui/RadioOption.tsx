import type { InputHTMLAttributes, ReactNode } from 'react';

type RadioOptionProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'children' | 'name' | 'value'> & {
  name: string;
  value: string;
  children: ReactNode;
};

/** The control and its wrapping text occupy separate grid columns. */
export function RadioOption({ children, ...inputProps }: RadioOptionProps) {
  return <label className="vd-radio-option">
    <input {...inputProps} type="radio" />
    <span className="vd-radio-label">{children}</span>
  </label>;
}
