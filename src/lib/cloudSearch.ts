import { clearDriveIndex, pikpakPage, foldName } from './cloudNameIndex';
import type { CloudFile, CloudProvider, ProviderDescriptor } from './cloudTypes';

export const MY_SHARES_DIRECTORY_ID = '__versa_down_my_shares__';
export type SearchDrive = { descriptor: ProviderDescriptor; accountId: string };
type Path = readonly Pick<CloudFile, 'id' | 'name'>[];
export type CloudHit = { drive: SearchDrive; parents: Path; file: CloudFile };
export type SearchGroup = {
  drive: SearchDrive;
  hits: readonly CloudHit[];
  state: 'searching' | 'failed' | 'unavailable' | 'auth' | 'stopped' | 'partial' | 'done';
  scanned: number;
  indexed: boolean;
};
export type NameSearch = (provider: CloudProvider, expectedAccountId: string, keyword: string, cursor: string) =>
  Promise<{ items: CloudFile[]; paths?: Record<string, string[]>; next?: string | null; partial?: boolean }>;

function cursor(drive: SearchDrive) {
  const indexed = drive.descriptor.provider === 'pikpak';
  const { rootDirectoryId, recycleBinDirectoryId, incomingSharesDirectoryId } = drive.descriptor;
  const group: SearchGroup = { drive, indexed, hits: [], state: drive.descriptor.nameSearch ? 'searching' : 'unavailable', scanned: 0 };
  return {
    group, cancelled: false, next: '', lastPage: undefined as Set<string> | undefined, tokens: new Set<string>(), running: false, firstHit: Infinity,
    seen: new Set([rootDirectoryId, recycleBinDirectoryId, incomingSharesDirectoryId, MY_SHARES_DIRECTORY_ID]),
  };
}

// One sequential page stream per account. Each stream publishes independently.
export function searchDrives(drives: readonly SearchDrive[], query: string,
  update: (groups: readonly SearchGroup[]) => void, native?: NameSearch) {
  const keyword = foldName(query.trim());
  const cursors = drives.map(cursor);
  let stopped = false, paused = false, arrival = 0;
  const publish = () => update([...cursors].sort((a, b) => a.firstHit - b.firstHit).map(item => item.group));

  async function run(item: ReturnType<typeof cursor>) {
    if (item.running || item.group.state !== 'searching' || !keyword || stopped || paused) return;
    const { drive, indexed } = item.group;
    const { provider, rootDirectoryId } = drive.descriptor;
    const { seen } = item;
    item.running = true;
    try {
      while (!stopped && !paused && !item.cancelled) {
        const { hits, scanned } = item.group;
        const found: CloudHit[] = [];
        if (!native) throw new Error('Drive search unavailable');
        const page = indexed
          ? await pikpakPage(native, drive.accountId, query.trim(), item.next)
          : await native(provider, drive.accountId, query.trim(), item.next);
        if (stopped || item.cancelled) return;
        if (page.next && (item.tokens.has(page.next) || item.tokens.size >= 10_000)) {
          throw new Error('Invalid search cursor');
        }
        for (const file of page.items) {
          if (!file.id || seen.has(file.id) || !foldName(file.name).includes(keyword)) continue;
          seen.add(file.id);
          const names = page.paths?.[file.id];
          const parents = names ? names.map(name => ({ id: '', name })) :
            file.parentId === rootDirectoryId ? [] : [{ id: file.parentId, name: '…' }];
          found.push({ drive, file, parents });
        }
        const partial = !!page.partial;
        const done = !page.next || partial;
        if (page.next) {
          if (page.items.length && page.items.every(file => item.lastPage?.has(file.id))) {
            throw new Error('Repeated search page');
          }
          item.lastPage = new Set(page.items.map(file => file.id));
          item.tokens.add(page.next);
          item.next = page.next;
        }
        if (!hits.length && found.length) item.firstHit = arrival++;
        item.group = { ...item.group, hits: found.length ? [...hits, ...found] : hits,
          state: partial ? 'partial' : done ? 'done' : 'searching', scanned: scanned + (indexed ? page.items.length : 1) };
        if (done || found.length || indexed) publish();
        if (done) return;
        // Yield during long runs from the in-memory index so Stop stays responsive.
        if (indexed && item.tokens.size % 8 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
    } catch (error) {
      if (stopped || item.cancelled) return;
      const code = (error as { code?: string } | null)?.code;
      const auth = code === 'account_mismatch' || code === 'not_authorized' || code === 'credentials_expired' || code === 'web_auth_required';
      if (auth) clearDriveIndex(provider);
      item.group = auth ? { ...item.group, hits: [], state: 'auth' } : { ...item.group, state: 'failed' };
      publish();
    } finally {
      item.running = false;
    }
  }

  if (keyword) { publish(); cursors.forEach(run); }
  return {
    stop(show = false) {
      if (!show) { stopped = true; return; }
      if (!stopped) {
        for (const item of cursors) {
          if (item.group.state !== 'searching') continue;
          item.cancelled = true;
          item.group = { ...item.group, state: 'stopped' };
        }
        publish();
      }
    },
    pause(value: boolean) { paused = value; if (!paused) cursors.forEach(run); },
    refresh(provider: CloudProvider) {
      const i = cursors.findIndex(c => c.group.drive.descriptor.provider === provider);
      if (stopped || i < 0 || !cursors[i].group.indexed || cursors[i].running) return;
      const item = cursor(cursors[i].group.drive);
      cursors[i] = item;
      publish();
      clearDriveIndex(provider);
      void run(item);
    },
    retry(provider: CloudProvider) {
      const item = cursors.find(c => c.group.drive.descriptor.provider === provider);
      if (!item || item.group.state !== 'failed') return;
      item.group = { ...item.group, state: 'searching' };
      publish();
      void run(item);
    },
  };
}
