import { afterEach, describe, expect, it, vi } from 'vitest';
import { startWinterSnow } from './winterSnow';

function mountScene(reduced = false) {
  const shell = document.createElement('main');
  const land = document.createElement('div');
  const side = document.createElement('canvas');
  const sky = document.createElement('canvas');
  Object.defineProperties(side, { clientWidth: { value: 170 }, clientHeight: { value: 640 } });
  Object.defineProperties(sky, { clientWidth: { value: 790, configurable: true }, clientHeight: { value: 104 } });
  const drawSide = vi.fn();
  const drawSky = vi.fn();
  const clear = vi.fn();
  const noop = () => {};
  const context = {
    setTransform: noop, save: noop, restore: noop, translate: noop, rotate: noop, clearRect: clear,
    beginPath: noop, moveTo: noop, lineTo: noop, stroke: noop, fillRect: noop,
    createRadialGradient: () => ({ addColorStop: noop })
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return { ...context, drawImage: this === side ? drawSide : drawSky } as unknown as CanvasRenderingContext2D;
  });
  vi.stubGlobal('devicePixelRatio', 3);
  const motion = Object.assign(new EventTarget(), { matches: reduced });
  vi.stubGlobal('matchMedia', () => motion);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  let resize: () => void;
  let intersect: (visible: boolean) => void;
  const disconnect = vi.fn();
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback; }
    observe = noop;
    disconnect = disconnect;
  });
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      intersect = (visible) => callback([{ isIntersecting: visible }]);
    }
    observe = noop;
    disconnect = disconnect;
  });
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
  const dispose = startWinterSnow(shell, land, side, sky);
  return { shell, side, sky, drawSide, drawSky, clear, motion, hidden, resize: resize!, intersect: intersect!, disconnect, dispose };
}

describe('winter snow', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.documentElement.classList.remove('window-resizing');
  });

  it('paints the full static scene at bounded pixel density for reduced motion, updating only changed layers', () => {
    const { side, sky, drawSide, drawSky, resize, shell, dispose } = mountScene(true);
    expect([side.width, side.height, sky.width, sky.height]).toEqual([340, 1280, 1580, 208]);
    expect(shell).not.toHaveAttribute('data-snow-running');
    expect(vi.getTimerCount()).toBe(0);
    expect(drawSide).toHaveBeenCalledTimes(Math.ceil(170 * 640 / 345));
    expect(drawSky).toHaveBeenCalledTimes(Math.ceil(790 * 104 / 345));
    drawSide.mockClear();
    drawSky.mockClear();
    Object.defineProperty(sky, 'clientWidth', { value: 930 });
    resize();
    expect(drawSide).not.toHaveBeenCalled();
    expect(drawSky).toHaveBeenCalledTimes(Math.ceil(930 * 104 / 345));
    dispose();
  });

  it('uses one throttled animation loop and stops it when hidden, resizing or unmounted', async () => {
    const { shell, motion, clear, hidden, intersect, disconnect, dispose } = mountScene();
    expect(shell).toHaveAttribute('data-snow-running');
    window.dispatchEvent(new Event('pageshow'));
    expect(vi.getTimerCount()).toBe(1);
    clear.mockClear();
    vi.advanceTimersByTime(160);
    expect(clear).toHaveBeenCalledTimes(10); // Five frames, two canvas layers.
    intersect(false);
    expect(vi.getTimerCount()).toBe(0);
    intersect(true);
    expect(vi.getTimerCount()).toBe(1);
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(vi.getTimerCount()).toBe(0);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(vi.getTimerCount()).toBe(1);
    document.documentElement.classList.add('window-resizing');
    await Promise.resolve();
    expect(vi.getTimerCount()).toBe(0);
    document.documentElement.classList.remove('window-resizing');
    await Promise.resolve();
    expect(vi.getTimerCount()).toBe(1);
    motion.matches = true;
    motion.dispatchEvent(new Event('change'));
    expect(vi.getTimerCount()).toBe(0);
    expect(shell).not.toHaveAttribute('data-snow-running');
    motion.matches = false;
    motion.dispatchEvent(new Event('change'));
    expect(vi.getTimerCount()).toBe(1);
    dispose();
    expect(disconnect).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    expect(shell).not.toHaveAttribute('data-snow-running');
  });
});
