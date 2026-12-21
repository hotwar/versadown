import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createWinterScene } from './WinterScene';

afterEach(() => vi.useRealTimers());

it('rotates wishes, replaces the last hop and dismisses the bubble after the latest click', () => {
  vi.useFakeTimers();
  const { container, unmount } = render(<main data-snow-running="">{createWinterScene().sidebar}</main>);
  const sheep = screen.getByRole('button', { name: '小羊送祝福' });
  const bubble = screen.getByRole('status');
  const body = container.querySelector('.vd-sheep-body')!;
  const cancel = vi.fn();
  const animate = vi.fn(() => ({ cancel }));
  Object.assign(body, { animate });
  expect(bubble).toBeEmptyDOMElement();
  fireEvent.click(sheep);
  expect(bubble).toHaveTextContent('咩～喜气洋洋！');
  act(() => vi.advanceTimersByTime(1700));
  fireEvent.click(sheep);
  expect(bubble).toHaveTextContent('羊年大吉！');
  expect(cancel).toHaveBeenCalledOnce();
  expect(animate).toHaveBeenCalledTimes(2);
  act(() => vi.advanceTimersByTime(1000));
  expect(bubble).toHaveTextContent('羊年大吉！');
  act(() => vi.advanceTimersByTime(1400));
  expect(bubble).toBeEmptyDOMElement();
  fireEvent.click(sheep);
  expect(bubble).toHaveTextContent('岁岁平安！');
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});
