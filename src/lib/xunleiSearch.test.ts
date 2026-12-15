import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { expect, it, vi } from 'vitest';

const source = readFileSync('src-tauri/src/cloud/commands/xunlei_search.js', 'utf8');

function website(url = 'https://pan.xunlei.com/') {
  const dom = new JSDOM('<div class="search-input"><input></div>', { url, runScripts: 'outside-only' });
  const user = { userId: 123 };
  const dispatch = vi.fn();
  const store = { dispatch, _actions: { 'drive/searchFiles': [{}] }, state: { users: { curUser: user } } };
  Object.assign(dom.window.document.querySelector('div')!, { __vue__: { $store: store } });
  const args = { owner: '123', keyword: 'a"&中', cursor: 'm+2' };
  const poll = () => dom.window.eval(source + '(' + JSON.stringify(args) + ')');
  return { user, dispatch, poll, close: () => dom.window.close() };
}

it('uses the signed-in search action once per page and only returns personal file metadata', async () => {
  const page = website();
  try {
    page.dispatch.mockResolvedValue({ next_page_token: 'm+3', files: [
      { id: 'a', name: 'n', kind: 'drive#file', parent_id: 'dir', url: 'private' },
      { id: 'b', trashed: true }, { id: 'c', space: 'other' },
    ] });
    expect(page.poll()).toEqual({ pending: true });
    expect(page.poll()).toEqual({ pending: true });
    await vi.waitFor(() => expect(JSON.parse(JSON.stringify(page.poll()))).toEqual({
      next_page_token: 'm+3', files: [{ id: 'a', name: 'n', kind: 'drive#file', parent_id: 'dir' }],
    }));
    expect(page.dispatch).toHaveBeenCalledTimes(1);
    expect(page.dispatch).toHaveBeenCalledWith('drive/searchFiles', {
      keyword: 'a"&中', user_id: 123, space: '*', limit: 20, parent_id: '', page_token: 'm+2',
    });
    page.user.userId = 456;
    expect(page.poll()).toEqual({ mismatch: true });
  } finally { page.close(); }
});

it('never sends the query to another account or origin', () => {
  for (const url of ['https://example.org', 'https://pan.xunlei.com/']) {
    const page = website(url);
    try {
      page.user.userId = 456;
      expect(page.poll()).toEqual(url.includes('xunlei') ? { mismatch: true } : { pending: true });
      expect(page.dispatch).not.toHaveBeenCalled();
    } finally { page.close(); }
  }
});

it('reports a malformed site response as a failure', async () => {
  const page = website();
  try {
    page.dispatch.mockResolvedValue({ code: 9 });
    await vi.waitFor(() => expect(page.poll()).toEqual({ failed: true }));
  } finally { page.close(); }
});
