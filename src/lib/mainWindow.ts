import { PhysicalSize } from '@tauri-apps/api/window';

export const mainWindowViewport = { width: 960, height: 640 } as const;

/** Keep the shared window outline square when the native window fills the screen. */
export function installMainWindowFrame(mainWindow: {
  isMaximized(): Promise<boolean>;
  isFullscreen(): Promise<boolean>;
}): () => void {
  let disposed = false;
  let revision = 0;
  let timer: number | undefined;
  const root = document.documentElement;
  const synchronize = async () => {
    const current = ++revision;
    try {
      const [maximized, fullscreen] = await Promise.all([
        mainWindow.isMaximized(), mainWindow.isFullscreen(),
      ]);
      if (!disposed && current === revision) {
        root.toggleAttribute('data-window-expanded', maximized || fullscreen);
      }
    } catch { /* Keep the current outline if the native window is being closed. */ }
  };
  const onResize = () => {
    ++revision;
    window.clearTimeout(timer);
    // Avoid native IPC on every pixel of a continuous resize.
    timer = window.setTimeout(() => { void synchronize(); }, 80);
  };
  window.addEventListener('resize', onResize);
  void synchronize();
  return () => {
    disposed = true;
    window.clearTimeout(timer);
    window.removeEventListener('resize', onResize);
    root.removeAttribute('data-window-expanded');
  };
}

type MainWindowSizer = {
  setMinSize(size: PhysicalSize): Promise<void>;
  setSize(size: PhysicalSize): Promise<void>;
};

function webViewScaleFactor() {
  return typeof window !== 'undefined'
    && Number.isFinite(window.devicePixelRatio)
    && window.devicePixelRatio > 0
    ? window.devicePixelRatio
    : 1;
}

export async function applyMainWindowDpiSizing(
  mainWindow: MainWindowSizer,
  nativeScaleFactor = 1,
) {
  // On fractional-scale X11 desktops Tao can report an unscaled monitor
  // factor while WebKitGTK renders CSS using devicePixelRatio. Keeping the
  // larger valid value preserves the 960x640 CSS viewport on every platform.
  const scaleFactor = Math.max(nativeScaleFactor, webViewScaleFactor(), 1);
  const physicalSize = new PhysicalSize(
    Math.round(mainWindowViewport.width * scaleFactor),
    Math.round(mainWindowViewport.height * scaleFactor),
  );
  await mainWindow.setMinSize(physicalSize);
  await mainWindow.setSize(physicalSize);
}
