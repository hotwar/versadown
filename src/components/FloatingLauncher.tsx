import { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, PointerEvent, useRef, useState, useSyncExternalStore } from 'react';
import darkMintIcon from '../assets/launcher/dark_mint.svg';
import glacierIcon from '../assets/launcher/glacier.svg';
import mintWhiteIcon from '../assets/launcher/mint_white.svg';
import { getResolvedTheme, getResolvedThemeId, subscribeTheme } from '../lib/theme';
import type { ScanDownloadResult } from '../lib/types';
import { t } from '../i18n';

export type LauncherPointerPosition = { x: number; y: number };

interface LauncherDrag {
  id: number;
  origin: LauncherPointerPosition;
  grabOffset: LauncherPointerPosition;
  lastMove?: LauncherPointerPosition;
}

interface FloatingLauncherProps {
  onScan?(input: string): Promise<ScanDownloadResult[]>;
  onActivateTaskList?(): void | Promise<void>;
  onDroppedInput?(input: string): void | Promise<void>;
  onStageDroppedTorrent?(file: File): Promise<string>;
  onDragStart?(pointer: LauncherPointerPosition, grabOffset?: LauncherPointerPosition): void;
  onDragMove?(pointer: LauncherPointerPosition): void;
  onDragEnd?(pointer: LauncherPointerPosition): void;
  onPrimaryClick?(): void;
  onContextMenu?(): void;
}

const dragThreshold = 5;

function screenPointerPosition(event: { screenX: number; screenY: number }): LauncherPointerPosition {
  // clientX/clientY are relative to this WebView. As the launcher window
  // moves, those values change even when the physical cursor is stationary,
  // creating a feedback loop that makes the icon oscillate. Screen-space
  // coordinates remain stable throughout the captured drag.
  return { x: event.screenX, y: event.screenY };
}

function draggedText(dataTransfer: DataTransfer): string {
  return [...new Set(['text/uri-list', 'text/plain']
    .map((type) => dataTransfer.getData(type).trim())
    .filter(Boolean))]
    .join('\n');
}

function isTorrentFile(file: File): boolean {
  return file.name.trim().toLocaleLowerCase().endsWith('.torrent');
}

const launcherIcons = { light: mintWhiteIcon, dark: darkMintIcon, snow: glacierIcon };

function getLauncherVariant(): keyof typeof launcherIcons {
  return getResolvedThemeId() === 'snow' ? 'snow' : getResolvedTheme();
}

function LauncherMark({ variant }: { variant: keyof typeof launcherIcons }) {
  // WebKitGTK composites an external SVG resource correctly in a transparent
  // window, whereas inline SVG with gradients and clip paths can disappear.
  return <span className="launcher-art" aria-hidden="true">
    <img className="launcher-mark" src={launcherIcons[variant]} alt="" width={64} height={64} draggable={false} />
  </span>;
}

export function FloatingLauncher({ onScan, onActivateTaskList, onDroppedInput, onStageDroppedTorrent, onDragStart, onDragMove, onDragEnd, onPrimaryClick, onContextMenu }: FloatingLauncherProps) {
  const drag = useRef<LauncherDrag | null>(null);
  const [moving, setMoving] = useState(false);
  const suppressClick = useRef(false);
  const variant = useSyncExternalStore(subscribeTheme, getLauncherVariant, getLauncherVariant);
  const dropInFlight = useRef(false);
  const [dropTarget, setDropTarget] = useState(false);

  function beginDrag(event: ReactMouseEvent<HTMLDivElement>, id: number) {
    drag.current = { id, origin: screenPointerPosition(event), grabOffset: { x: event.clientX, y: event.clientY } };
    setMoving(false);
    suppressClick.current = false;
  }

  function beginPointer(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    beginDrag(event, event.pointerId);
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* synthetic events have no native pointer */ }
  }

  function moveDrag(event: ReactMouseEvent<HTMLDivElement>, pointerId: number) {
    const active = drag.current;
    if (!active || active.id !== pointerId) return;
    const pointer = screenPointerPosition(event);
    if (!active.lastMove) {
      if (Math.hypot(pointer.x - active.origin.x, pointer.y - active.origin.y) < dragThreshold) return;
      setMoving(true);
      suppressClick.current = true;
      onDragStart?.(active.origin, active.grabOffset);
    }
    active.lastMove = pointer;
    onDragMove?.(pointer);
  }

  function endDrag(event: ReactMouseEvent<HTMLDivElement>, pointerId: number) {
    const active = drag.current;
    if (!active || active.id !== pointerId) return;
    drag.current = null;
    if (active.lastMove) {
      setMoving(false);
      // A lost capture can arrive with zeroed screen coordinates.
      onDragEnd?.(event.type === 'mouseup' || event.type === 'pointerup' ? screenPointerPosition(event) : active.lastMove);
    }
  }

  function endPointer(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id !== event.pointerId) return;
    endDrag(event, event.pointerId);
    try { event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* pointer may already be released */ }
  }

  // WebView2 dispatches Pointer Events before compatibility mouse events, so
  // this fallback remains dormant there once pointer capture is active.  It
  // keeps mouse-only runtimes (including the lightweight DOM test environment)
  // functional without weakening the captured production path.
  function beginMouseFallback(event: ReactMouseEvent<HTMLDivElement>) {
    if (drag.current || event.button !== 0) return;
    beginDrag(event, -1);
  }

  function clearSuppressedClick() {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    onPrimaryClick?.();
  }

  function activateTaskList() {
    if (suppressClick.current) return;
    void onActivateTaskList?.();
  }

  function beginDrop(event: ReactDragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setDropTarget(true);
  }

  function leaveDrop(event: ReactDragEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(false);
  }

  async function acceptDrop(event: ReactDragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    setDropTarget(false);
    if (dropInFlight.current) return;
    dropInFlight.current = true;
    try {
      const inputs: string[] = [];
      const torrents = Array.from(event.dataTransfer.files).filter(isTorrentFile);
      if (torrents.length && onStageDroppedTorrent) {
        inputs.push(...await Promise.all(torrents.map((file) => onStageDroppedTorrent(file))));
      }
      const text = draggedText(event.dataTransfer);
      // A Finder file drag also carries text/uri-list. Once file contents
      // are staged, that URL is another representation of the same input.
      if (!torrents.length && text && onScan) {
        const scanned = await onScan(text);
        inputs.push(...scanned.filter((item) => item.valid).map((item) => item.input));
      }
      const validInputs = [...new Set(inputs.map((input) => input.trim()).filter(Boolean))];
      if (!validInputs.length || !onDroppedInput) return;
      await onDroppedInput(validInputs.join('\n'));
    } finally {
      dropInFlight.current = false;
    }
  }

  return (
    <>
      <div
        className={`launcher-interaction-target${dropTarget ? ' launcher-drop-target' : ''}`}
        data-moving={moving || undefined}
        onPointerDown={beginPointer}
        onPointerMove={(event) => moveDrag(event, event.pointerId)}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onLostPointerCapture={endPointer}
        onMouseDown={beginMouseFallback}
        onMouseMove={(event) => moveDrag(event, -1)}
        onMouseUp={(event) => endDrag(event, -1)}
        onDragEnter={beginDrop}
        onDragOver={beginDrop}
        onDragLeave={leaveDrop}
        onDrop={(event) => { void acceptDrop(event); }}
        onClick={clearSuppressedClick}
        onDoubleClick={activateTaskList}
        onContextMenu={(event) => {
          event.preventDefault();
          onContextMenu?.();
        }}
      >
        <button className="launcher-trigger" data-size="64" data-icon-variant={variant} aria-label={t('launcher.openDownloadInput')}>
          <LauncherMark variant={variant} />
        </button>
      </div>
    </>
  );
}
