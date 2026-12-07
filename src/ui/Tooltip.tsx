import { cloneElement, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

type TooltipState = { target: HTMLElement; content: string };
/** One channel for both migrated data-tooltip labels and existing title labels. */
export function TooltipProvider({ children }: { children: ReactNode }) {
  const id = useId(), ref = useRef<HTMLDivElement>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null), [position, setPosition] = useState({ top: 0, left: 0 });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const titles = new Map<HTMLElement, string>();
    function hide() { clearTimeout(timer); setTooltip(null); }
    function targetOf(target: EventTarget | null) {
      let element = target instanceof Element ? target : null;
      while (element) {
        if (element instanceof HTMLElement && (element.hasAttribute('data-tooltip') || element.hasAttribute('title') || titles.has(element))) return element;
        element = element.parentElement;
      }
      return null;
    }
    function show(target: HTMLElement, immediate: boolean) {
      clearTimeout(timer);
      const title = target.getAttribute('title');
      if (title !== null) { titles.set(target, title); target.removeAttribute('title'); }
      const content = target.dataset.tooltip ?? title ?? titles.get(target);
      if (!content?.trim()) { hide(); return; }
      if (immediate) setTooltip({ target, content });
      else { setTooltip(null); timer = setTimeout(() => { if (target.isConnected) setTooltip({ target, content }); }, 450); }
    }
    function pointerover(event: PointerEvent) {
      const target = targetOf(event.target);
      if (target && !(event.relatedTarget instanceof Node && target.contains(event.relatedTarget))) show(target, false);
    }
    function pointerout(event: PointerEvent) {
      const target = targetOf(event.target);
      if (target && !(event.relatedTarget instanceof Node && target.contains(event.relatedTarget))) hide();
    }
    function focusin(event: FocusEvent) { const target = targetOf(event.target); if (target) show(target, true); else hide(); }
    function keydown(event: KeyboardEvent) { if (event.key === 'Escape') hide(); }
    document.addEventListener('pointerover', pointerover);
    document.addEventListener('pointerout', pointerout);
    document.addEventListener('focusin', focusin);
    document.addEventListener('focusout', hide);
    document.addEventListener('keydown', keydown);
    document.addEventListener('pointerdown', hide);
    window.addEventListener('resize', hide);
    window.addEventListener('scroll', hide, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('pointerover', pointerover);
      document.removeEventListener('pointerout', pointerout);
      document.removeEventListener('focusin', focusin);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('keydown', keydown);
      document.removeEventListener('pointerdown', hide);
      window.removeEventListener('resize', hide);
      window.removeEventListener('scroll', hide, true);
      titles.forEach((title, target) => { if (!target.hasAttribute('title')) target.setAttribute('title', title); });
    };
  }, []);
  useEffect(() => {
    if (!tooltip) return;
    const observer = new MutationObserver(() => { if (!tooltip.target.isConnected) setTooltip(null); });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [tooltip]);
  useLayoutEffect(() => {
    if (!tooltip || !ref.current) return;
    const { target } = tooltip, bounds = target.getBoundingClientRect(), tip = ref.current.getBoundingClientRect();
    const previous = target.getAttribute('aria-describedby');
    target.setAttribute('aria-describedby', [previous, id].filter(Boolean).join(' '));
    const margin = 8, top = bounds.bottom + tip.height + margin * 2 <= window.innerHeight ? bounds.bottom + margin : Math.max(margin, bounds.top - tip.height - margin);
    setPosition({ top, left: Math.max(margin, Math.min(bounds.left + (bounds.width - tip.width) / 2, window.innerWidth - tip.width - margin)) });
    return () => { if (previous === null) target.removeAttribute('aria-describedby'); else target.setAttribute('aria-describedby', previous); };
  }, [tooltip, id]);
  return <>{children}{tooltip && createPortal(<div ref={ref} id={id} role="tooltip" className="vd-tooltip" style={position}>{tooltip.content}</div>, tooltip.target.closest('dialog[open]') ?? document.body)}</>;
}

export function Tooltip({ content, children }: { content: string; children: ReactNode }) {
  return isValidElement(children) ? cloneElement(children as ReactElement<{ 'data-tooltip'?: string }>, { 'data-tooltip': content }) :
    <span className="vd-tooltip-anchor" data-tooltip={content}>{children}</span>;
}
