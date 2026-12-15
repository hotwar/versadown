import { beforeEach, expect, it, vi } from 'vitest';
import { clearDriveIndex } from './cloudNameIndex';
import { cloudCatalog } from '../test/cloudCatalog';
import { MY_SHARES_DIRECTORY_ID, searchDrives, type SearchDrive, type SearchGroup } from './cloudSearch';
import type { CloudFile, CloudProvider } from './cloudTypes';

beforeEach(() => clearDriveIndex('pikpak'));

const drive = (provider: CloudProvider): SearchDrive => ({
  descriptor: cloudCatalog.find(d => d.provider === provider)!, accountId: provider + '-owner',
});
const folder = (id: string): CloudFile => ({ id, kind: 'folder', name: id, parentId: '0' });
const file = (id: string): CloudFile => ({ id, kind: 'file', name: id, parentId: '0' });

it('matches normalized names once, excluding recycle bin and incoming shares', async () => {
  const mega = drive('mega');
  const { recycleBinDirectoryId, incomingSharesDirectoryId } = mega.descriptor;
  const search = vi.fn().mockResolvedValue({ items: [
    folder('Café'), folder('Café'), folder(recycleBinDirectoryId), folder(incomingSharesDirectoryId!),
    folder(MY_SHARES_DIRECTORY_ID), file('CAFÉ.pdf'), file('CAFÉ.pdf'),
  ] });
  let groups: readonly SearchGroup[] = [];
  searchDrives([mega], '  cafe\u0301  ', value => groups = value, search);
  await vi.waitFor(() => expect(groups[0].state).toBe('done'));
  expect(groups[0].hits.map(hit => hit.file.name)).toEqual(['Café', 'CAFÉ.pdf']);
  expect(search).toHaveBeenCalledTimes(1);
});

it('pauses paging while viewing a result and ignores the last page after stop', async () => {
  let groups: readonly SearchGroup[] = [];
  const search = vi.fn().mockResolvedValueOnce({ items: [file('next')], next: '2' })
    .mockResolvedValueOnce({ items: [file('next-2')] });
  const job = searchDrives([drive('baidu')], 'next', value => groups = value, search);
  job.pause(true);
  await vi.waitFor(() => expect(groups[0].hits).toHaveLength(1));
  expect(search).toHaveBeenCalledTimes(1);
  job.pause(false);
  job.stop(true);
  await Promise.resolve();
  expect(search).toHaveBeenCalledTimes(2);
  expect(groups[0].state).toBe('stopped');
  expect(groups[0].hits).toHaveLength(1);
});

it('clears account hits on an owner change during pagination', async () => {
  const search = vi.fn().mockResolvedValueOnce({ items: [file('a')], next: 'two' })
    .mockRejectedValueOnce({ code: 'account_mismatch' });
  let groups: readonly SearchGroup[] = [];
  searchDrives([drive('uc')], 'a', value => groups = value, search);
  await vi.waitFor(() => expect(groups[0].state).toBe('auth'));
  expect(groups[0].hits).toHaveLength(0);
});

it('pages native search automatically, keeps hits on retry, and rejects non-name hits and duplicates', async () => {
  const baidu = drive('baidu');
  baidu.descriptor = { ...baidu.descriptor, nameSearch: true };
  const search = vi.fn()
    .mockResolvedValueOnce({ items: [file('a.pdf'), file('unrelated')], paths: { 'a.pdf': ['资料'] }, next: '2' })
    .mockRejectedValueOnce({ code: 'network' })
    .mockResolvedValueOnce({ items: [file('a.pdf'), file('b.pdf')] });
  let groups: readonly SearchGroup[] = [];
  const job = searchDrives([baidu], ' PDF ', value => groups = value, search);
  await vi.waitFor(() => expect(groups[0].state).toBe('failed'));
  expect(groups[0].hits.map(h => h.parents[0].name)).toEqual(['资料']);
  job.retry('baidu');
  await vi.waitFor(() => expect(groups[0].state).toBe('done'));
  expect(groups[0].hits.map(h => h.file.name)).toEqual(['a.pdf', 'b.pdf']);
  expect(search.mock.calls.map(call => call[3])).toEqual(['', '2', '2']);
});

it('blocks a repeated page cursor and does not report incomplete results as empty', async () => {
  const target = drive('aliyun');
  target.descriptor = { ...target.descriptor, nameSearch: true };
  const search = vi.fn().mockResolvedValue({ items: [], next: 'same' });
  let groups: readonly SearchGroup[] = [];
  searchDrives([target], 'item', value => groups = value, search);
  await vi.waitFor(() => expect(groups[0].state).toBe('failed'));
  expect(search).toHaveBeenCalledTimes(2);
});

it('keeps fast native results when stopping a slow account and retrying an independent error', async () => {
  const targets = [drive('baidu'), drive('uc'), drive('quark')].map(target => ({
    ...target, descriptor: { ...target.descriptor, nameSearch: true },
  }));
  let release!: (page: { items: CloudFile[] }) => void;
  const slow = new Promise<{ items: CloudFile[] }>(resolve => { release = resolve; });
  const search = vi.fn().mockReturnValueOnce(slow).mockRejectedValueOnce({ code: 'network' })
    .mockResolvedValueOnce({ items: [file('first.pdf')] }).mockResolvedValueOnce({ items: [file('second.pdf')] });
  let groups: readonly SearchGroup[] = [];
  const job = searchDrives(targets, 'pdf', value => groups = value, search);
  await vi.waitFor(() => expect(groups[0].drive.descriptor.provider).toBe('quark'));
  job.stop(true);
  job.retry('uc');
  release({ items: [file('late.pdf')] });
  await vi.waitFor(() => expect(groups.map(g => g.state)).toEqual(['done', 'done', 'stopped']));
  expect(groups.flatMap(g => g.hits.map(hit => hit.file.name))).toEqual(['first.pdf', 'second.pdf']);
  expect(search.mock.calls.map(c => c[0])).toEqual(['baidu', 'uc', 'quark', 'uc']);
});

it('reuses PikPak global pages between queries and isolates accounts and refresh', async () => {
  const target = drive('pikpak');
  const search = vi.fn(async (_provider, _account, _query, token) =>
    token ? { items: [{ ...file('new.pdf'), parentId: 'folder' }] } : { items: [folder('folder')], next: '2' });
  let groups: readonly SearchGroup[] = [];
  const run = async (query: string) => {
    const job = searchDrives([target], query, value => groups = value, search);
    await vi.waitFor(() => expect(groups[0].state).toBe('done'));
    return job;
  };
  await run('new');
  expect(groups[0].hits[0].file.parentId).toBe('folder');
  const job = await run('folder');
  expect(groups[0].hits[0].file.id).toBe('folder');
  expect(search).toHaveBeenCalledTimes(2);
  await job.refresh('pikpak');
  await vi.waitFor(() => expect(groups[0].state).toBe('done'));
  expect(search).toHaveBeenCalledTimes(4);
  target.accountId = 'next-account';
  await run('pdf');
  expect(search).toHaveBeenCalledTimes(6);
});

it('does not turn unsupported search into a directory scan or empty success', async () => {
  const target = drive('uc');
  target.descriptor = { ...target.descriptor, nameSearch: false };
  const search = vi.fn();
  let groups: readonly SearchGroup[] = [];
  searchDrives([target], 'a', value => groups = value, search);
  expect(groups[0].state).toBe('unavailable');
  expect(search).not.toHaveBeenCalled();
});
