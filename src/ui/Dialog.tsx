import { useId, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from '../i18n';
import { Icon } from './Icon';

const dialogs: HTMLElement[] = [];
const focusableSelector = 'button:not([disabled]), a[href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

export function useDialogFocus({ open, containerRef, initialFocusRef, focusContainerOnOpen = false, onClose }: {
  open: boolean; containerRef: RefObject<HTMLElement>; initialFocusRef?: RefObject<HTMLElement>;
  focusContainerOnOpen?: boolean; onClose(): void;
}) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!open || !container) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogs.push(container);
    const focusable = () => Array.from(container.querySelectorAll<HTMLElement>(focusableSelector)).filter(element => {
      if (element.tabIndex < 0 || element.closest('[hidden], [inert]')) return false;
      const collapsed = element.closest('details:not([open])');
      if (collapsed && !collapsed.querySelector(':scope > summary')?.contains(element)) return false;
      for (let ancestor: HTMLElement | null = element; ancestor && ancestor !== container; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
      }
      return true;
    });
    (initialFocusRef?.current ?? (focusContainerOnOpen ? container : focusable()[0]) ?? container).focus();
    function keydown(event: KeyboardEvent) {
      if (dialogs.at(-1) !== container || event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeRef.current(); return; }
      if (event.key !== 'Tab') return;
      const elements = focusable(), first = elements[0], last = elements.at(-1);
      if (!first) { event.preventDefault(); container!.focus(); return; }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === container)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === container || !container!.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      const wasTop = dialogs.at(-1) === container, index = dialogs.indexOf(container);
      if (index >= 0) dialogs.splice(index, 1);
      if (wasTop && previous?.isConnected) previous.focus();
    };
  }, [open, containerRef, initialFocusRef, focusContainerOnOpen]);
}

export function Dialog({ open, title, onClose, children, footer, className = '', initialFocusRef, focusContainerOnOpen, closeOnBackdrop = false, role = 'dialog', closeLabel, closeDisabled = false }: {
  open: boolean; title: string; onClose(): void; children: ReactNode; footer?: ReactNode;
  className?: string; initialFocusRef?: RefObject<HTMLElement>; focusContainerOnOpen?: boolean; closeOnBackdrop?: boolean; role?: 'dialog' | 'alertdialog'; closeLabel?: string; closeDisabled?: boolean;
}) {
  const { t } = useTranslation();
  const titleId = useId(), ref = useRef<HTMLElement>(null);
  const requestClose = () => { if (!closeDisabled) onClose(); };
  useDialogFocus({ open, containerRef: ref, initialFocusRef, focusContainerOnOpen, onClose: requestClose });
  if (!open) return null;
  return createPortal(<div className="vd-modal-backdrop" role="presentation" onMouseDown={event => {
    if (closeOnBackdrop && event.target === event.currentTarget) requestClose();
  }}><section className={`vd-dialog ${className}`} ref={ref} role={role} aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
    <header className="vd-dialog-header"><h2 id={titleId}>{title}</h2><button type="button" className="vd-icon-button" onClick={requestClose} disabled={closeDisabled} aria-label={closeLabel ?? t('ui.close')} data-tooltip={closeLabel ?? t('ui.close')}><Icon name="close"/></button></header>
    <div className="vd-dialog-body">{children}</div>
    {footer !== undefined && <footer className="vd-dialog-footer">{footer}</footer>}
  </section></div>, document.body);
}
