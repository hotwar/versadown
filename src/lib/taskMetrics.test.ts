import { describe, expect, it } from 'vitest';
import { taskTransferBytes } from './taskMetrics';
import type { QueueTask } from './types';
const base: QueueTask = { id: 't', name: 't', kind: 'file', status: 'downloading', progress: 0 };
describe('task transfer columns', () => {
  it('uses actual byte values without estimating from percentage', () => {
    expect(taskTransferBytes({ ...base, progress: 50, total_length: 100 })).toEqual({ total: 100, downloaded: undefined });
  });
  it('restores file totals and excludes unselected files', () => {
    expect(taskTransferBytes({ ...base, status: 'completed', files: [{ index: 1, path: 'a', length: 200, completed_length: 2, selected: true }, { index: 2, path: 'b', length: 400, completed_length: 0, selected: false }] })).toEqual({ total: 200, downloaded: 200 });
  });
  it('keeps a partially unknown directory total unknown', () => {
    expect(taskTransferBytes({ ...base, kind: 'folder', children: [{ ...base, total_length: 100, completed_length: 40 }, { ...base, completed_length: 10 }] })).toEqual({ total: undefined, downloaded: 50 });
  });
  it('counts paused BT files in the task scope while excluding unwanted files', () => {
    const files = [
      { index: 1, path: 'ready.bin', length: 100, completed_length: 100, selected: false, intent: 'paused' as const },
      { index: 2, path: 'pending.bin', length: 200, completed_length: 50, selected: true, intent: 'included' as const },
      { index: 3, path: 'skipped.bin', length: 400, completed_length: 0, selected: false, intent: 'excluded' as const },
    ];
    expect(taskTransferBytes({ ...base, kind: 'torrent', files })).toEqual({ total: 300, downloaded: 150 });
    expect(taskTransferBytes({ ...base, kind: 'torrent', files, total_length: 350, completed_length: 175 })).toEqual({ total: 350, downloaded: 175 });
  });
  it('preserves known zero and rejects invalid numbers', () => {
    expect(taskTransferBytes({ ...base, total_length: NaN, completed_length: 0 })).toEqual({ total: undefined, downloaded: 0 });
  });
});
