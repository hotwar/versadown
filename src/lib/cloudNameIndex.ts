import type { CloudProvider } from './cloudTypes';
import type { NameSearch } from './cloudSearch';

export const foldName = (name: string) => name.normalize('NFC').toLowerCase();

// PikPak Web filters a global node snapshot. Keep only metadata pages in memory
// for the current account. No directory crawl, browser database or credentials.
type Page = Awaited<ReturnType<NameSearch>>;
type Snapshot = { account: string; pages: Map<string, Page>; count: number; expires: number };
let snapshot: Snapshot | undefined;

export function clearDriveIndex(provider: CloudProvider) {
  if (provider === 'pikpak') snapshot = undefined;
}

export async function pikpakPage(search: NameSearch, account: string, keyword: string, cursor: string): Promise<Page> {
  if (!snapshot || snapshot.account !== account || snapshot.expires <= Date.now()) {
    snapshot = { account, pages: new Map(), count: 0, expires: Date.now() + 10 * 60_000 };
  }
  const current = snapshot;
  const cached = current.pages.get(cursor);
  if (cached) return cached;
  // The native driver requests metadata only. Filtering stays on this device.
  const page = await search('pikpak', account, keyword, cursor);
  if (current === snapshot && !current.pages.has(cursor) && current.count + page.items.length <= 50_000) {
    current.count += page.items.length;
    current.pages.set(cursor, page);
  }
  return page;
}
