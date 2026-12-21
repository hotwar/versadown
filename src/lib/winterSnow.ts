import { listen } from '@tauri-apps/api/event';
import { isTauriRuntime } from './api';

// These three small sprites are shared by both canvases for the whole scene.
function makeSprite(kind: 'flake' | 'mist' | 'star') {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 60;
  const ctx = tile.getContext('2d');
  if (!ctx) return tile;
  ctx.translate(30, 30);
  if (kind === 'star') {
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 3.3;
    ctx.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -26);
      ctx.moveTo(-7, -19);
      ctx.lineTo(0, -13);
      ctx.lineTo(7, -19);
      ctx.stroke();
      ctx.rotate(Math.PI / 3);
    }
  } else {
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 30);
    gradient.addColorStop(0, '#fff');
    gradient.addColorStop(kind === 'mist' ? 0.15 : 0.66, '#ffffffef');
    gradient.addColorStop(1, '#ffffff00');
    ctx.fillStyle = gradient;
    ctx.fillRect(-30, -30, 60, 60);
  }
  return tile;
}

function createFlakes(width: number, height: number, seed: number) {
  // Match the V021 scene's deterministic initial positions and depth distribution.
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  return Array.from({ length: Math.ceil(width * height / 345) }, (_, i) => {
    const depth = random() ** 1.8;
    const sprite = i % 29 === 0 ? 2 : i % 7 === 0 ? 1 : 0;
    return {
      x: random() * (width + 30),
      y: random() * (height + 30),
      sprite,
      size: sprite === 2 ? 8 + depth * 9 : sprite === 1 ? 3.5 + depth * 12 : 1.55 + depth * 4.9,
      speed: 13 + depth * 37 + random() * 9,
      phase: random() * Math.PI * 2,
      drift: 4 + random() * 9,
      alpha: sprite === 1 ? 0.52 : 0.5 + random() * 0.49
    };
  });
}

function createLayer(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, seed: number) {
  let width = 0;
  let height = 0;
  let scale = 0;
  let flakes: ReturnType<typeof createFlakes> = [];

  function resize(w: number, h: number, dpr: number) {
    if (w === width && h === height && dpr === scale) return false;
    if (w !== width || h !== height) flakes = createFlakes(w, h, seed);
    width = w;
    height = h;
    scale = dpr;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return true;
  }

  function paint(time: number, sprites: HTMLCanvasElement[], faceCenter?: number) {
    const gust = Math.sin(time * 0.48) * 5;
    ctx.clearRect(0, 0, width, height);
    for (const f of flakes) {
      const wind = Math.sin(time * 0.85 + f.phase) * f.drift + gust;
      const x = (f.x + time * f.speed * 0.26 + wind + width + 30) % (width + 30) - 15;
      const y = (f.y + time * f.speed) % (height + 30) - 15;
      const r = f.size / 2;
      // Keep the sheep's expression visible through the foreground snow.
      ctx.globalAlpha = faceCenter === undefined ? f.alpha
        : f.alpha * Math.max(0.14, Math.min(1, (Math.abs(x - width / 2) + Math.abs(y - faceCenter) - 31) / 18));
      if (f.sprite === 2) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(time * 0.55 + f.phase);
        ctx.drawImage(sprites[2], -r, -r, f.size, f.size);
        ctx.restore();
      } else {
        ctx.drawImage(sprites[f.sprite], x - r, y - r, f.size, f.size);
      }
    }
  }
  return { resize, paint };
}

export function startWinterSnow(
  shell: HTMLElement,
  land: HTMLElement,
  side: HTMLCanvasElement,
  sky: HTMLCanvasElement
): () => void {
  const sideCtx = side.getContext('2d');
  const skyCtx = sky.getContext('2d');
  if (!sideCtx || !skyCtx) return () => {};

  const sidebar = createLayer(side, sideCtx, 703);
  const header = createLayer(sky, skyCtx, 274);
  const sprites = [makeSprite('flake'), makeSprite('mist'), makeSprite('star')];
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let faceCenter = 0;
  let time = 0;
  let previous = 0;
  let frame: number | undefined;
  let intersecting = true;
  let windowVisible = true;
  let disposed = false;

  function resize() {
    // Read all layout metrics before touching the canvas backing stores.
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const sideWidth = side.clientWidth;
    const sideHeight = side.clientHeight;
    const skyWidth = sky.clientWidth;
    const skyHeight = sky.clientHeight;
    const h = land.offsetHeight;
    const center = land.offsetTop + h - Math.min(148, h * 0.94) * 0.62;
    if (sidebar.resize(sideWidth, sideHeight, scale) || center !== faceCenter) {
      faceCenter = center;
      sidebar.paint(time, sprites, faceCenter);
    }
    if (header.resize(skyWidth, skyHeight, scale)) header.paint(time, sprites);
  }

  function tick(now: number) {
    frame = requestAnimationFrame(tick);
    if (now - previous < 1000 / 32) return;
    if (previous) time += Math.min(now - previous, 80) / 1000;
    previous = now;
    sidebar.paint(time, sprites, faceCenter);
    header.paint(time, sprites);
  }

  function stop() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    previous = 0;
    shell.removeAttribute('data-snow-running');
  }

  function sync() {
    if (disposed) return;
    const active = windowVisible && intersecting && !shell.hidden && !document.hidden &&
      !document.documentElement.classList.contains('window-resizing');
    if (active) resize();
    if (!active || motion.matches) return stop();
    if (frame === undefined) {
      shell.setAttribute('data-snow-running', '');
      frame = requestAnimationFrame(tick);
    }
  }

  const sizes = new ResizeObserver(sync);
  sizes.observe(side);
  sizes.observe(sky);
  sizes.observe(land);
  const intersection = new IntersectionObserver(([entry]) => {
    intersecting = entry.isIntersecting;
    sync();
  });
  intersection.observe(shell);
  const attributes = new MutationObserver(sync);
  attributes.observe(document.documentElement, { attributeFilter: ['class'] });
  attributes.observe(shell, { attributeFilter: ['hidden'] });
  // Tauri can hide the window to the tray without sending visibilitychange.
  const nativeVisibility = isTauriRuntime() ? listen<boolean>('main-window-visibility', ({ payload }) => {
    windowVisible = payload;
    sync();
  }).catch(() => undefined) : undefined;
  motion.addEventListener('change', sync);
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('pageshow', sync);
  sync();

  return () => {
    disposed = true;
    stop();
    sizes.disconnect();
    intersection.disconnect();
    attributes.disconnect();
    void nativeVisibility?.then(unlisten => unlisten?.());
    motion.removeEventListener('change', sync);
    document.removeEventListener('visibilitychange', sync);
    window.removeEventListener('pageshow', sync);
  };
}
