import { useCallback, useEffect, useRef, type ButtonHTMLAttributes, type PointerEvent } from 'react';

const lightProperties = ['--vd-pointer-x', '--vd-pointer-y', '--vd-pointer-shift-x', '--vd-pointer-shift-y'] as const;

/** A native button whose local glass reflection follows mouse/pen movement. */
export function GlassActionButton({
  className, type = 'button', disabled, onPointerMove, onPointerLeave, onPointerCancel, ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const frameRef = useRef<number | null>(null);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);

  const resetLight = useCallback((button = buttonRef.current) => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    pointerRef.current = null;
    lightProperties.forEach(property => button?.style.removeProperty(property));
  }, []);

  useEffect(() => {
    const button = buttonRef.current;
    if (disabled) resetLight(button);
    return () => resetLight(button);
  }, [disabled, resetLight]);

  function moveLight(event: PointerEvent<HTMLButtonElement>) {
    onPointerMove?.(event);
    if (disabled || event.defaultPrevented || !['mouse', 'pen'].includes(event.pointerType)) return;
    pointerRef.current = { x: event.clientX, y: event.clientY };
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      const button = buttonRef.current;
      const pointer = pointerRef.current;
      if (!button || button.disabled || !pointer) return;
      const bounds = button.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) return;
      const x = Math.max(0, Math.min(100, (pointer.x - bounds.left) / bounds.width * 100));
      const y = Math.max(0, Math.min(100, (pointer.y - bounds.top) / bounds.height * 100));
      button.style.setProperty('--vd-pointer-x', `${x.toFixed(2)}%`);
      button.style.setProperty('--vd-pointer-y', `${y.toFixed(2)}%`);
      button.style.setProperty('--vd-pointer-shift-x', `${((x - 50) / 25).toFixed(2)}px`);
      button.style.setProperty('--vd-pointer-shift-y', `${((y - 50) / 25).toFixed(2)}px`);
    });
  }

  return <button {...props} ref={buttonRef} type={type} disabled={disabled}
    className={['vd-cta', className].filter(Boolean).join(' ')} onPointerMove={moveLight}
    onPointerLeave={event => { resetLight(); onPointerLeave?.(event); }}
    onPointerCancel={event => { resetLight(); onPointerCancel?.(event); }} />;
}
