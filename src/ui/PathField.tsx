import { useTranslation } from '../i18n';
import { InputPicker, type InputPickerProps } from './InputPicker';

export interface PathFieldProps extends Omit<InputPickerProps, 'action' | 'editable' | 'optionsLabel' | 'controlClassName'> {
  onBrowse?(): void;
}
export function PathField({ onBrowse, className = '', ...props }: PathFieldProps) {
  const { t } = useTranslation();
  return <InputPicker {...props} className={`vd-path-field ${className}`} controlClassName="vd-path-control"
    optionsLabel={t('ui.directoryOptions')}
    action={onBrowse ? { label: t('ui.chooseDirectory'), showLabel: true, onClick: onBrowse } : undefined} />;
}
