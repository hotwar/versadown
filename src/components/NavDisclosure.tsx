import { useTranslation } from '../i18n';
import { Icon } from '../ui';

interface NavDisclosureProps {
  name: string;
  controls: string;
  expanded: boolean;
  onToggle(): void;
}

export function NavDisclosure({ name, controls, expanded, onToggle }: NavDisclosureProps) {
  const { t } = useTranslation();
  return (
    <button type="button" className="nav-disclosure"
      aria-label={t(expanded ? 'ui.workspace.collapse' : 'ui.workspace.expand', { name })}
      aria-controls={controls} aria-expanded={expanded} onClick={onToggle}>
      <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={12} className="nav-chevron" />
    </button>
  );
}
