import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, vi } from 'vitest';
import { setThemeMode } from '../lib/theme';
import { FloatingLauncher } from './FloatingLauncher';

beforeEach(() => setThemeMode('silver'));

it('keeps a single left click compact and does not render a new-task dialog', () => {
  const onActivateTaskList = vi.fn();
  render(<FloatingLauncher onActivateTaskList={onActivateTaskList} />);

  const trigger = screen.getByRole('button', { name: '打开下载输入' });
  expect(trigger).toHaveAttribute('data-size', '64');
  expect(trigger.querySelector('img.launcher-mark')).toHaveAttribute('src', expect.stringContaining('mint_white.svg'));
  fireEvent.click(trigger);

  expect(onActivateTaskList).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog', { name: '新建下载' })).not.toBeInTheDocument();
});

it('activates the task list only after a left double click', () => {
  const onActivateTaskList = vi.fn();
  render(<FloatingLauncher onActivateTaskList={onActivateTaskList} />);

  fireEvent.doubleClick(screen.getByRole('button', { name: '打开下载输入' }));

  expect(onActivateTaskList).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog', { name: '新建下载' })).not.toBeInTheDocument();
});

it('opens a normal new task only from a valid link embedded in dropped text', async () => {
  const onScan = vi.fn().mockResolvedValue([
    { input: 'not a link', valid: false, message: '不支持的下载内容' },
    { input: 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567', valid: true, kind: 'magnet' },
  ]);
  const onDroppedInput = vi.fn().mockResolvedValue(undefined);
  render(<FloatingLauncher onScan={onScan} onDroppedInput={onDroppedInput} />);

  const trigger = screen.getByRole('button', { name: '打开下载输入' });
  fireEvent.drop(trigger, {
    dataTransfer: {
      files: [],
      getData: (type: string) => type === 'text/plain'
        ? '复制内容：magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567'
        : '',
    },
  });

  expect(onScan).toHaveBeenCalledWith('复制内容：magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567');
  await waitFor(() => expect(onDroppedInput).toHaveBeenCalledWith('magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567'));
});

it('stages a dropped torrent before opening the normal new-task dialog', async () => {
  const onStageDroppedTorrent = vi.fn().mockResolvedValue('C:\\AppData\\dropped-torrents\\fixture.torrent');
  const onDroppedInput = vi.fn().mockResolvedValue(undefined);
  render(<FloatingLauncher onDroppedInput={onDroppedInput} onStageDroppedTorrent={onStageDroppedTorrent} />);

  fireEvent.drop(screen.getByRole('button', { name: '打开下载输入' }), {
    dataTransfer: { files: [{ name: 'fixture.torrent' }], getData: () => '' },
  });

  await waitFor(() => expect(onStageDroppedTorrent).toHaveBeenCalledWith(expect.objectContaining({ name: 'fixture.torrent' })));
  expect(onDroppedInput).toHaveBeenCalledWith('C:\\AppData\\dropped-torrents\\fixture.torrent');
});

it('uses the staged torrent once when Finder also supplies its file URL', async () => {
  const onStageDroppedTorrent = vi.fn().mockResolvedValue('/App Data/dropped-torrents/fixture.torrent');
  const onScan = vi.fn().mockResolvedValue([{ input: 'file:///Users/test/My%20file.torrent', valid: true, kind: 'torrent' }]);
  const onDroppedInput = vi.fn().mockResolvedValue(undefined);
  render(<FloatingLauncher onScan={onScan} onDroppedInput={onDroppedInput} onStageDroppedTorrent={onStageDroppedTorrent} />);
  fireEvent.drop(screen.getByRole('button', { name: '打开下载输入' }), {
    dataTransfer: { files: [{ name: 'My file.torrent' }], getData: () => 'file:///Users/test/My%20file.torrent' },
  });
  await waitFor(() => expect(onDroppedInput).toHaveBeenCalledWith('/App Data/dropped-torrents/fixture.torrent'));
  expect(onDroppedInput).toHaveBeenCalledTimes(1);
});

it('starts dragging after pointer movement without activating the task list', () => {
  setThemeMode('snow');
  const onDragStart = vi.fn();
  const onDragMove = vi.fn();
  const onDragEnd = vi.fn();
  const onActivateTaskList = vi.fn();
  render(<FloatingLauncher onActivateTaskList={onActivateTaskList} onDragStart={onDragStart} onDragMove={onDragMove} onDragEnd={onDragEnd} />);
  const trigger = screen.getByRole('button', { name: '打开下载输入' });
  const target = trigger.closest('.launcher-interaction-target');

  fireEvent.mouseDown(trigger, { button: 0, clientX: 10, clientY: 10, screenX: 100, screenY: 200 });
  fireEvent.mouseMove(trigger, { buttons: 1, screenX: 103, screenY: 200 });
  expect(target).not.toHaveAttribute('data-moving');
  fireEvent.mouseMove(trigger, { buttons: 1, clientX: 2, clientY: 6, screenX: 108, screenY: 206 });
  expect(target).toHaveAttribute('data-moving');
  fireEvent.mouseUp(trigger, { button: 0, screenX: 109, screenY: 207 });
  expect(target).not.toHaveAttribute('data-moving');
  fireEvent.click(trigger);

  expect(onDragStart).toHaveBeenCalledWith({ x: 100, y: 200 }, { x: 10, y: 10 });
  expect(onDragMove).toHaveBeenCalledWith({ x: 108, y: 206 });
  expect(onDragEnd).toHaveBeenCalledWith({ x: 109, y: 207 });
  expect(onActivateTaskList).not.toHaveBeenCalled();
});

it('opens the launcher context menu on right click without a new-task dialog', () => {
  const onContextMenu = vi.fn();
  render(<FloatingLauncher onContextMenu={onContextMenu} />);

  fireEvent.contextMenu(screen.getByRole('button', { name: '打开下载输入' }));

  expect(onContextMenu).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog', { name: '新建下载' })).not.toBeInTheDocument();
});

it('clears the raised icon on lost pointer capture and finishes at the last known position', () => {
  setThemeMode('snow');
  const onDragEnd = vi.fn();
  render(<FloatingLauncher onDragEnd={onDragEnd} />);
  const trigger = screen.getByRole('button', { name: '打开下载输入' });
  const target = trigger.closest('.launcher-interaction-target');
  const pointer = (type: string, screenX: number, screenY: number) =>
    fireEvent(trigger, Object.assign(new MouseEvent(type, { bubbles: true, screenX, screenY }), { pointerId: 3 }));

  pointer('pointerdown', 100, 200);
  pointer('pointermove', 110, 210);
  expect(target).toHaveAttribute('data-moving');
  pointer('lostpointercapture', 0, 0);
  pointer('pointerup', 0, 0);
  expect(target).not.toHaveAttribute('data-moving');
  expect(onDragEnd).toHaveBeenCalledOnce();
  expect(onDragEnd).toHaveBeenCalledWith({ x: 110, y: 210 });
});

it('uses the packaged dark artwork in dark theme', () => {
  setThemeMode('black');
  render(<FloatingLauncher />);

  const trigger = screen.getByRole('button', { name: '打开下载输入' });
  expect(trigger).toHaveAttribute('data-icon-variant', 'dark');
  expect(trigger.querySelector('img.launcher-mark')).toHaveAttribute('src', expect.stringContaining('dark_mint.svg'));
});

it('switches the launcher graphic when the theme changes', () => {
  render(<FloatingLauncher />);

  const trigger = screen.getByRole('button', { name: '打开下载输入' });
  expect(trigger).toHaveAttribute('data-icon-variant', 'light');
  act(() => setThemeMode('forest'));
  expect(trigger).toHaveAttribute('data-icon-variant', 'dark');
  expect(trigger.querySelector('img.launcher-mark')).toHaveAttribute('src', expect.stringContaining('dark_mint.svg'));
});

it('switches between light palettes across windows without replacing the 64px launcher', () => {
  render(<FloatingLauncher />);
  const trigger = screen.getByRole('button', { name: '打开下载输入' });
  const mark = trigger.querySelector('img.launcher-mark');
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'theme-mode', newValue: 'snow' })); });
  expect(trigger).toHaveAttribute('data-icon-variant', 'snow');
  expect(mark).toHaveAttribute('src', expect.stringContaining('glacier.svg'));
  expect(mark).toHaveAttribute('width', '64');
  expect(mark).toHaveAttribute('height', '64');
  expect(mark).toHaveAttribute('draggable', 'false');

  act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'theme-mode', newValue: 'mint' })); });
  expect(trigger).toHaveAttribute('data-icon-variant', 'light');
  expect(mark).toHaveAttribute('src', expect.stringContaining('mint_white.svg'));
});

it('renders packaged artwork instead of an inline SVG for the light launcher', () => {
  render(<FloatingLauncher />);

  const trigger = screen.getByRole('button', { name: '打开下载输入' });
  expect(trigger.querySelector('img.launcher-mark')).toHaveAttribute('src', expect.stringContaining('mint_white.svg'));
  expect(trigger.querySelector('svg.launcher-mark')).not.toBeInTheDocument();
});

it('keeps the 64px packaged light artwork inside the launcher target', () => {
  render(<FloatingLauncher />);

  const trigger = screen.getByRole('button', { name: '打开下载输入' });
  expect(trigger.querySelector('img.launcher-mark')).toHaveAttribute('width', '64');
  expect(trigger.querySelector('img.launcher-mark')).toHaveAttribute('height', '64');
});
