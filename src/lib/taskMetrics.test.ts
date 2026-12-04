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
  it('preserves known zero and rejects invalid numbers', () => {
    expect(taskTransferBytes({ ...base, total_length: NaN, completed_length: 0 })).toEqual({ total: undefined, downloaded: 0 });
  });
});
