import { useLayoutEffect, useRef, useState, type AriaAttributes, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { useTranslation } from '../i18n';

type ColumnRatios = readonly [name: number, size: number];
type ColumnWidths = [name: number, size: number, trailing: number];
type Divider = 0 | 1;
const defaultRatios: ColumnRatios = [0.40, 0.20];
const minimumWidths: ColumnWidths = [128, 132, 176];

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function fitColumns(width: number, ratios: ColumnRatios): ColumnWidths {
  const [minName, minSize, minTrailing] = minimumWidths;
  const name = clamp(width * ratios[0], minName, width - minSize - minTrailing);
  const size = clamp(width * ratios[1], minSize, width - name - minTrailing);
  return [name, size, width - name - size];
}

function resizeColumns(width: number, widths: ColumnWidths, divider: Divider, delta: number): ColumnRatios {
  const [name, size, trailing] = widths;
  const [minName, minSize, minTrailing] = minimumWidths;
  if (divider === 0) {
    // Once size reaches its minimum, extending the name uses the remaining trailing space.
    const change = clamp(delta, minName - name, size - minSize + trailing - minTrailing);
    return [(name + change) / width, Math.max(minSize, size - change) / width];
  }
  return [name / width, clamp(size + delta, minSize, size + trailing - minTrailing) / width];
}

function loadRatios(storageKey: string): ColumnRatios {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (Array.isArray(value) && value.length === 2 && value.every(part => Number.isFinite(part) && part > 0)
      && value[0] + value[1] < 1) return [value[0], value[1]];
  } catch { /* The table can still be resized when storage is unavailable. */ }
  return defaultRatios;
}

interface WorkspaceColumn {
  id: string;
  label: string;
  content: ReactNode;
  sort?: AriaAttributes['aria-sort'];
}

interface ColumnDrag {
  divider: Divider;
  pointer: number;
  x: number;
  width: number;
  widths: ColumnWidths;
  direction: number;
  original: ColumnRatios;
  current: ColumnRatios;
}

export function WorkspaceTableHeader({ className, storageId, columns, tableRow = false }: {
  className: string;
  storageId: string;
  columns: readonly WorkspaceColumn[];
  tableRow?: boolean;
}) {
  const { t } = useTranslation();
  const storageKey = `versadown.columns.${storageId}`;
  const [ratios, setRatios] = useState(() => loadRatios(storageKey));
  const [width, setWidth] = useState(0);
  const header = useRef<HTMLDivElement>(null);
  const drag = useRef<ColumnDrag>();
  const availableWidth = width >= minimumWidths[0] + minimumWidths[1] + minimumWidths[2] ? width : 0;
  const widths = availableWidth ? fitColumns(availableWidth, ratios) : undefined;
  const nameWidth = widths?.[0];
  const sizeWidth = widths?.[1];

  useLayoutEffect(() => {
    const row = header.current!;
    const measure = () => setWidth(row.clientWidth);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(row);
    return () => observer?.disconnect();
  }, []);

  // Only the header rerenders during a resize. The existing rows read the same grid tracks.
  useLayoutEffect(() => {
    const table = header.current?.parentElement;
    if (!table || nameWidth === undefined || sizeWidth === undefined) return;
    table.style.setProperty('--vd-workspace-table-columns', `${nameWidth}px ${sizeWidth}px minmax(0, 1fr)`);
    return () => { table.style.removeProperty('--vd-workspace-table-columns'); };
  }, [nameWidth, sizeWidth]);

  function save(next: ColumnRatios) {
    setRatios(next);
    try {
      if (next === defaultRatios) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, JSON.stringify(next));
    } catch { /* Keep the live widths. */ }
  }

  function direction() {
    return getComputedStyle(header.current!).direction === 'rtl' ? -1 : 1;
  }

  function start(event: PointerEvent<HTMLElement>, divider: Divider) {
    if (event.button !== 0 || drag.current || !widths) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { divider, pointer: event.pointerId, x: event.clientX, width, widths, direction: direction(), original: ratios, current: ratios };
  }

  function move(event: PointerEvent<HTMLElement>) {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    active.current = resizeColumns(active.width, active.widths, active.divider, (event.clientX - active.x) * active.direction);
    setRatios(active.current);
  }

  function finish(event: PointerEvent<HTMLElement>, cancelled: boolean) {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    drag.current = undefined;
    if (cancelled) setRatios(active.original);
    else save(active.current);
  }

  function resizeByKey(event: KeyboardEvent<HTMLElement>, divider: Divider) {
    if (!widths || drag.current || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    event.preventDefault();
    const delta = event.key === 'ArrowLeft' ? -12 : 12;
    save(resizeColumns(width, widths, divider, delta * direction()));
  }

  const leading = widths ? widths[0] / width : ratios[0];
  const middle = widths ? widths[1] / width : ratios[1];
  const position = [Math.round(100 * leading), Math.round(100 * (leading + middle))];

  return <div ref={header} className={`${className} vd-workspace-table-header vd-resizable-header`} role={tableRow ? 'row' : undefined}>
    {columns.map((column, index) => <span key={column.id} role={tableRow ? 'columnheader' : undefined} aria-sort={column.sort}>
      {column.content}
      {(index === 0 || index === 1) && <span className="vd-column-resize" role="separator" tabIndex={0}
        aria-label={t('ui.workspace.resizeColumn', { name: column.label })} aria-orientation="vertical"
        aria-valuenow={position[index]}
        onPointerDown={event => start(event, index)} onPointerMove={move} onPointerUp={event => finish(event, false)}
        onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => finish(event, true)}
        onKeyDown={event => resizeByKey(event, index)} onDoubleClick={() => save(defaultRatios)} />}
    </span>)}
  </div>;
}
