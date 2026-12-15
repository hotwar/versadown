import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GlassActionButton } from './GlassActionButton';

let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;

beforeEach(() => {
  frames = new Map();
  nextFrame = 0;
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => frames.delete(id)));
});

afterEach(() => { vi.unstubAllGlobals(); });

function move(button: HTMLElement, x: number, y: number, pointerType = 'mouse') {
  const event = new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  fireEvent(button, event);
}

function flushFrame() {
  act(() => {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach(callback => callback(0));
  });
}

function buttonBounds(button: HTMLElement) {
  vi.spyOn(button, 'getBoundingClientRect').mockReturnValue({
    x: 10, y: 20, left: 10, top: 20, right: 110, bottom: 60, width: 100, height: 40, toJSON: () => ({})
  });
}

it('coalesces movement into one frame using the latest local pointer position', () => {
  const onPointerMove = vi.fn();
  const onClick = vi.fn();
  render(<GlassActionButton className="start-action" onPointerMove={onPointerMove} onClick={onClick}>Start now</GlassActionButton>);
  const button = screen.getByRole('button', { name: 'Start now' });
  buttonBounds(button);
  move(button, 20, 25);
  move(button, 85, 50, 'pen');
  expect(requestAnimationFrame).toHaveBeenCalledOnce();
  expect(button.style.getPropertyValue('--vd-pointer-x')).toBe('');
  flushFrame();
  expect(button.style.getPropertyValue('--vd-pointer-x')).toBe('75.00%');
  expect(button.style.getPropertyValue('--vd-pointer-y')).toBe('75.00%');
  expect(button.style.getPropertyValue('--vd-pointer-shift-x')).toBe('1.00px');
  expect(button.style.getPropertyValue('--vd-pointer-shift-y')).toBe('1.00px');
  expect(onPointerMove).toHaveBeenCalledTimes(2);
  expect(button).toHaveClass('vd-cta', 'start-action');
  expect(button).toHaveAttribute('type', 'button');
  fireEvent.click(button);
  expect(onClick).toHaveBeenCalledOnce();
});

it('clamps outlying pointer coordinates and ignores touch or zero-sized buttons', () => {
  render(<GlassActionButton>Start now</GlassActionButton>);
  const button = screen.getByRole('button');
  move(button, 20, 25, 'touch');
  expect(requestAnimationFrame).not.toHaveBeenCalled();
  move(button, 20, 25);
  flushFrame();
  expect(button.style.getPropertyValue('--vd-pointer-x')).toBe('');
  buttonBounds(button);
  move(button, -100, 200);
  flushFrame();
  expect(button.style.getPropertyValue('--vd-pointer-x')).toBe('0.00%');
  expect(button.style.getPropertyValue('--vd-pointer-y')).toBe('100.00%');
  expect(button.style.getPropertyValue('--vd-pointer-shift-x')).toBe('-2.00px');
  expect(button.style.getPropertyValue('--vd-pointer-shift-y')).toBe('2.00px');
});

it.each(['pointerLeave', 'pointerCancel'] as const)('clears reflection and pending work on %s while forwarding the event', eventName => {
  const handler = vi.fn();
  render(<GlassActionButton onPointerLeave={handler} onPointerCancel={handler}>Start now</GlassActionButton>);
  const button = screen.getByRole('button');
  buttonBounds(button);
  move(button, 85, 50);
  flushFrame();
  move(button, 95, 50);
  fireEvent[eventName](button);
  expect(handler).toHaveBeenCalledOnce();
  expect(cancelAnimationFrame).toHaveBeenCalledOnce();
  flushFrame();
  expect(button.style.cssText).toBe('');
});

it('clears reflection on disable and unmount without leaving pending frames', () => {
  const view = render(<GlassActionButton>Start now</GlassActionButton>);
  const button = screen.getByRole('button');
  buttonBounds(button);
  move(button, 85, 50);
  flushFrame();
  move(button, 95, 50);
  view.rerender(<GlassActionButton disabled>Start now</GlassActionButton>);
  expect(button.style.cssText).toBe('');
  expect(frames.size).toBe(0);
  move(button, 50, 30);
  expect(frames.size).toBe(0);
  view.rerender(<GlassActionButton>Start now</GlassActionButton>);
  move(button, 80, 50);
  flushFrame();
  move(button, 90, 50);
  view.unmount();
  expect(frames.size).toBe(0);
  expect(button.style.cssText).toBe('');
});
