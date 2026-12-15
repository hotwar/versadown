import { act, renderHook } from '@testing-library/react';
import { vi } from 'vitest';
import { defaultSettings } from '../../lib/api';
import type { AppSettings } from '../../lib/types';
import { useSettingsDraft } from './useSettingsDraft';

it('saves only the requested group and preserves other drafts across backend refreshes', async () => {
  const save = vi.fn().mockImplementation(async settings => settings);
  const { result, rerender } = renderHook(({ initial }) => useSettingsDraft(initial, save), { initialProps: { initial: defaultSettings } });
  act(() => {
    result.current.edit('rpc', { aria2: { rpcPort: 16800 } });
    result.current.edit('proxy', { proxy: { ...defaultSettings.proxy, host: 'proxy.test' } });
    result.current.edit('bandwidth', { aria2: { overallDownloadLimit: 1048576 } });
  });
  let saved!: AppSettings;
  await act(async () => { saved = await result.current.save('bandwidth'); });
  expect(save.mock.calls[0][1]).toEqual({ aria2: { overallDownloadLimit: 1048576, p2pUploadLimit: defaultSettings.aria2.p2pUploadLimit }, cloudUploadLimit: defaultSettings.cloudUploadLimit ?? 0 });
  expect(saved.aria2.rpcPort).toBe(defaultSettings.aria2.rpcPort);
  expect(saved.proxy.host).toBe(defaultSettings.proxy.host);
  expect(saved.aria2.overallDownloadLimit).toBe(1048576);
  rerender({ initial: { ...saved, lastDownloadDirectory: '/latest' } });
  expect(result.current.draft.aria2.rpcPort).toBe(16800);
  expect(result.current.draft.proxy.host).toBe('proxy.test');
  expect(result.current.draft.lastDownloadDirectory).toBe('/latest');
  expect(result.current.isDirty('rpc')).toBe(true);
  expect(result.current.isDirty('bandwidth')).toBe(false);
});

it('bases a queued save on the latest confirmed response', async () => {
  let resolve!: (settings: AppSettings) => void;
  const save = vi.fn().mockImplementationOnce(() => new Promise<AppSettings>(done => { resolve = done; })).mockImplementation(async settings => settings);
  const { result } = renderHook(() => useSettingsDraft(defaultSettings, save));
  let first!: Promise<AppSettings>, second!: Promise<AppSettings>;
  act(() => {
    first = result.current.save('concurrency', { aria2: { maxConcurrentDownloads: 3 } });
    second = result.current.save('directory', { downloadDirectory: '/new-default' });
  });
  await act(async () => { await Promise.resolve(); });
  expect(save).toHaveBeenCalledTimes(1);
  await act(async () => { resolve({ ...defaultSettings, lastDownloadDirectory: '/new-last', aria2: { ...defaultSettings.aria2, maxConcurrentDownloads: 3 } }); await first; await second; });
  expect(save.mock.calls[1][0]).toMatchObject({ downloadDirectory: '/new-default', lastDownloadDirectory: '/new-last', aria2: { maxConcurrentDownloads: 3 } });
});

it('keeps edits made during an in-flight save unsaved', async () => {
  let resolve!: (settings: AppSettings) => void;
  const save = vi.fn().mockImplementation(settings => new Promise<AppSettings>(done => { resolve = () => done(settings); }));
  const { result } = renderHook(() => useSettingsDraft(defaultSettings, save));
  let pending!: Promise<AppSettings>;
  act(() => { pending = result.current.save('rpc', { aria2: { rpcToken: 'first' } }); });
  await act(async () => { await Promise.resolve(); });
  act(() => result.current.edit('rpc', { aria2: { rpcToken: 'edited-while-saving' } }));
  await act(async () => { resolve(defaultSettings); await pending; });
  expect(result.current.draft.aria2.rpcToken).toBe('edited-while-saving');
  expect(result.current.isDirty('rpc')).toBe(true);
});

it('preserves a rejected group and does not leak it into the next save', async () => {
  const save = vi.fn().mockRejectedValueOnce(new Error('invalid cookie')).mockImplementation(async settings => settings);
  const { result } = renderHook(() => useSettingsDraft(defaultSettings, save));
  await act(async () => { await expect(result.current.save('cookie', { videoCookieFile: '/invalid' })).rejects.toThrow('invalid cookie'); });
  await act(async () => { await result.current.save('desktop', { launcherVisibility: 'hidden' }); });
  expect(save.mock.calls[1][0].videoCookieFile).toBe(defaultSettings.videoCookieFile);
  expect(result.current.draft.videoCookieFile).toBe('/invalid');
  expect(result.current.isDirty('cookie')).toBe(true);
});
