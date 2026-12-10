import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

export interface FieldOption { value: string; label: string; disabled?: boolean }

/** Keep focus on the field: a listbox also works inside a focus-trapped dialog. */
export function useOptionPopover({ options, value, onChange, disabled }: {
  options: readonly FieldOption[]; value: string; onChange(value: string): void; disabled?: boolean;
}) {
  const id = useId(), triggerRef = useRef<HTMLButtonElement>(null), menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [activeValue, setActiveValue] = useState<string>();
  const activeIndex = options.findIndex(option => option.value === activeValue && !option.disabled);
  const setActiveIndex = (index: number) => setActiveValue(options[index]?.value);
  const enabled = options.map((option, index) => option.disabled ? -1 : index).filter(index => index >= 0);
  function show(last = false) {
    if (disabled || !enabled.length) return;
    const selected = options.findIndex(option => option.value === value && !option.disabled);
    setActiveIndex(selected >= 0 ? selected : (last ? enabled.at(-1)! : enabled[0]));
    setOpen(true);
  }
  function close() { setOpen(false); }
  function choose(index: number) {
    const option = options[index];
    if (!option || option.disabled) return;
    onChange(option.value);
    close();
    triggerRef.current?.focus();
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.key === 'Tab') { close(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    if (!open) { show(event.key === 'ArrowUp' || event.key === 'End'); return; }
    if (event.key === 'Enter' || event.key === ' ') { choose(activeIndex); return; }
    const current = enabled.indexOf(activeIndex);
    const next = event.key === 'Home' ? enabled[0] : event.key === 'End' || (current < 0 && event.key === 'ArrowUp') ? enabled.at(-1) :
      enabled[(current + (event.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length];
    if (next !== undefined) setActiveIndex(next);
  }
  useEffect(() => {
    if (!open) return;
    if (disabled) { setOpen(false); return; }
    function outside(event: Event) {
      if (event.target instanceof Node && !triggerRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('focusin', outside); };
  }, [open, disabled]);
  return { id, triggerRef, menuRef, open, activeIndex, setActiveIndex, choose, close, onKeyDown,
    toggle: () => open ? close() : show() };
}

export function OptionPopover({ controller, options, value, label, anchorRef, actionMenu = false }: {
  controller: ReturnType<typeof useOptionPopover>; options: readonly FieldOption[]; value: string; label: string;
  anchorRef?: RefObject<HTMLElement>;
  actionMenu?: boolean;
}) {
  const { open, id, triggerRef, menuRef, activeIndex, setActiveIndex, choose } = controller;
  const [position, setPosition] = useState({ top: 0, left: 0, width: 192, maxHeight: 280 });
  useLayoutEffect(() => {
    if (!open) return;
    function update() {
      const element = anchorRef?.current ?? triggerRef.current;
      if (!element) return;
      const rect = element.getBoundingClientRect(), gap = 5, margin = 8;
      const width = Math.min(Math.max(rect.width, 160), window.innerWidth - margin * 2);
      const below = window.innerHeight - rect.bottom - gap - margin, above = rect.top - gap - margin;
      const needed = Math.min(options.length * 34 + 8, 280);
      const placeAbove = below < needed && above > below;
      const maxHeight = Math.max(34, Math.min(280, placeAbove ? above : below));
      setPosition({ left: Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin)),
        top: placeAbove ? Math.max(margin, rect.top - Math.min(needed, maxHeight) - gap) : rect.bottom + gap, width, maxHeight });
    }
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => { window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true); };
  }, [open, options.length, triggerRef, anchorRef]);
  useEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLElement>(`[data-option-index="${activeIndex}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [open, activeIndex, menuRef]);
  if (!open) return null;
  return createPortal(<div id={id} ref={menuRef} role={actionMenu ? 'menu' : 'listbox'} aria-label={label} className="vd-option-popover" style={position}>
    {options.map((option, index) => <div id={`${id}-${index}`} key={option.value} role={actionMenu ? 'menuitem' : 'option'} aria-selected={actionMenu ? undefined : option.value === value} aria-disabled={option.disabled || undefined}
      data-option-index={index} data-active={index === activeIndex || undefined} className="vd-option"
      onMouseDown={event => event.preventDefault()} onPointerMove={() => { if (!option.disabled) setActiveIndex(index); }} onClick={() => choose(index)}>
      <span>{option.label}</span>{option.value === value && <Icon name="check" size={14}/>}</div>)}
  </div>, triggerRef.current?.closest('dialog[open]') ?? document.body);
}
