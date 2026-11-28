import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { IDBFactory } from 'fake-indexeddb';
import { normalizeSearchUrl, normalizeWatchUrl, watchDestination } from '../../electron/watch-url.mjs';
import { initialState, reduceLibrary } from './model';
import { parseBackup, validateBackup } from './backup';
import { createLibraryStore } from './store';
import { emptyWatchSites, reduceWatchSites, validateWatchSites, WatchSitesConflict } from './watch-sites';
import type { Media } from './types';

const require = createRequire(import.meta.url);
const { createWatchSiteOpener } = require('../../electron/watch-site-opener.cjs');
const media: Media = { id: 'custom:one', provider: 'custom', providerId: 'one', kind: 'tv', title: 'A title & another?', description: '', genres: [] };
const site = { id: 'site:home', name: 'Home cinema', url: 'https://watch.example/' };
const savedSite = () => reduceLibrary(initialState(), { type: 'watchSites', action: { type: 'saveSite', site, preferred: true } });

describe('watch address boundary', () => {
  it.each(['javascript:alert(1)', 'data:text/html,hello', 'file:///etc/passwd', 'ftp://example.com', 'ms-settings:display', 'https:example.com', '//example.com', 'https://user:password@example.com', 'https://example.com\\@other.test', 'https://example.com/\nanything', 'https://example.com/\u202eevil'])('rejects unsafe or ambiguous address %s', (url) => {
    expect(() => normalizeWatchUrl(url)).toThrow();
  });
  it('supports ordinary, bare, private and local HTTP addresses without fetching them', () => {
    expect(normalizeWatchUrl('watch.example')).toBe('https://watch.example/');
    expect(normalizeWatchUrl('http://localhost:8096')).toBe('http://localhost:8096/');
    expect(normalizeWatchUrl('localhost:8096')).toBe('https://localhost:8096/');
    expect(normalizeWatchUrl('http://192.168.1.2:8096/web/')).toBe('http://192.168.1.2:8096/web/');
    expect(normalizeWatchUrl('https://[::1]:8096')).toBe('https://[::1]:8096/');
  });
  it('encodes a title as one search value rather than executable text or extra parameters', () => {
    const searchable = { ...site, searchUrl: 'https://watch.example/search?q={title}' };
    const destination = new URL(watchDestination(searchable, 'A&B? "日本" #next'));
    expect(destination.searchParams.get('q')).toBe('A&B? "日本" #next');
    expect([...destination.searchParams.keys()]).toEqual(['q']);
    expect(destination.hash).toBe('');
    expect(watchDestination(searchable, 'anything', 'https://watch.example/show/42')).toBe('https://watch.example/show/42');
  });
  it.each(['https://{title}.example/search', 'https://elsewhere.example?q={title}', 'https://watch.example/search', 'https://watch.example/{title}?q={title}'])('rejects an invalid search template %s', (value) => {
    expect(() => normalizeSearchUrl(value, site.url)).toThrow();
  });
  it('rejects oversized normalized URLs', () => {
    expect(() => normalizeWatchUrl(`https://watch.example/${'日'.repeat(300)}`)).toThrow();
  });
});

describe('watch sites and atomic playlists', () => {
  it('does not let an old site draft overwrite saved values or recreate a removed site', () => {
    const state = savedSite().watchSites!;
    const newer = { ...site, url: `${site.url}browse` };
    const updated = reduceWatchSites(state, { type: 'saveSite', site: newer });
    const stale = { type: 'saveSite', site: { ...site, name: 'My edit' }, expected: { site } } as const;
    expect(() => reduceWatchSites(updated, stale)).toThrow(WatchSitesConflict);
    const removed = reduceWatchSites(state, { type: 'removeSite', id: site.id });
    expect(() => reduceWatchSites(removed, stale)).toThrow(WatchSitesConflict);
    expect(removed.sites).toEqual([]);
    expect(updated.sites).toEqual([newer]);
  });
  it('guards an explicit preferred-site change but does not block an unrelated site edit', () => {
    const other = { id: 'site:other', name: 'Other', url: 'https://other.example/' };
    const state = reduceWatchSites(savedSite().watchSites, { type: 'saveSite', site: other, preferred: true });
    expect(() => reduceWatchSites(state, { type: 'saveSite', site, preferred: false, expected: { site, preferredSiteId: site.id } })).toThrow(WatchSitesConflict);
    expect(() => reduceWatchSites(state, { type: 'setPreferred', id: null, expectedPreferredSiteId: site.id })).toThrow(WatchSitesConflict);
    const renamed = reduceWatchSites(state, { type: 'saveSite', site: { ...site, name: 'Renamed' }, expected: { site } });
    expect(renamed.preferredSiteId).toBe(other.id);
    expect(renamed.sites[0]?.name).toBe('Renamed');
  });
  it('compares the reviewed removal link set, not just its count or order', () => {
    const link = { mediaId: media.id, siteId: site.id, url: `${site.url}show/one` };
    const second = { ...link, mediaId: 'custom:two' };
    const current = { ...savedSite().watchSites!, links: [link, second] };
    const reviewed = { type: 'removeSite', id: site.id, expected: { site, preferred: true, links: [second, link] } } as const;
    const changed = { ...current, links: [{ ...link, url: `${site.url}show/changed` }, second] };
    expect(() => reduceWatchSites(changed, reviewed)).toThrow(WatchSitesConflict);
    expect(() => reduceWatchSites({ ...current, links: [...current.links, { ...second, mediaId: 'custom:three' }] }, reviewed)).toThrow(WatchSitesConflict);
    expect(reduceWatchSites(current, reviewed)).toEqual(emptyWatchSites());
  });
  it('rejects both overwriting and removing a newly changed title link, including a canonical-ID change', () => {
    const link = { mediaId: media.id, siteId: site.id, url: `${site.url}show/one` };
    const current = { ...savedSite().watchSites!, links: [link] };
    const expected = { mediaId: media.id, site, url: `${site.url}show/older` };
    expect(() => reduceWatchSites(current, { type: 'saveLink', link: { ...link, url: `${site.url}mine` }, expected })).toThrow(WatchSitesConflict);
    expect(() => reduceWatchSites(current, { type: 'removeLink', ...link, expected })).toThrow(WatchSitesConflict);
    expect(() => reduceWatchSites(current, { type: 'saveLink', link, expected: { ...expected, mediaId: 'custom:previous', url: link.url } })).toThrow(WatchSitesConflict);
    expect(reduceWatchSites(current, { type: 'removeLink', ...link, expected: { ...expected, url: link.url } }).links).toEqual([]);
  });
  it('rejects stale removal against the latest store state, then accepts freshly reviewed removal', async () => {
    const indexedDB = new IDBFactory();
    const a = createLibraryStore({ indexedDB, dbName: 'watch-sites-removal-conflict', broadcast: false });
    const b = createLibraryStore({ indexedDB, dbName: 'watch-sites-removal-conflict', broadcast: false });
    try {
      await Promise.all([a.load(), b.load()]);
      await a.dispatch({ type: 'watchSites', action: { type: 'saveSite', site, preferred: true } });
      const review = { site, preferred: true, links: [] };
      const link = { mediaId: media.id, siteId: site.id, url: `${site.url}show/one` };
      await b.dispatch({ type: 'watchSites', media, action: { type: 'saveLink', link } });
      await expect(a.dispatch({ type: 'watchSites', action: { type: 'removeSite', id: site.id, expected: review } })).rejects.toMatchObject({ cause: expect.any(WatchSitesConflict) });
      await a.refresh();
      const refreshed = a.getSnapshot().state;
      expect(refreshed.watchSites?.links).toEqual([link]);
      await a.dispatch({ type: 'watchSites', action: { type: 'removeSite', id: site.id, expected: { ...review, links: [link] } } });
      expect(a.getSnapshot().state.watchSites).toEqual(emptyWatchSites());
      expect(a.getSnapshot().state.history).toEqual(refreshed.history);
    } finally { a.dispose(); b.dispose(); }
  });
  it('creates a playlist and adds its first title in one revision', () => {
    const original = initialState();
    const next = reduceLibrary(original, { type: 'createPlaylist', id: 'list:first', name: 'Weekend', media });
    expect(next.revision).toBe(original.revision + 1);
    expect(next.playlists.at(-1)?.mediaIds).toEqual([media.id]);
    expect(next.history).toHaveLength(1);
    expect(original.media).toEqual({});
    expect(() => reduceLibrary(original, { type: 'createPlaylist', name: ' ', media })).toThrow();
    expect(original.history).toHaveLength(0);
  });
  it('keeps global completed progress when creating another playlist for an existing title', () => {
    let state = reduceLibrary(initialState(), { type: 'addMedia', media });
    state = reduceLibrary(state, { type: 'setProgress', mediaId: media.id, patch: { status: 'completed' } });
    const next = reduceLibrary(state, { type: 'createPlaylist', name: 'Another list', media });
    expect(next.progress[media.id]).toEqual(state.progress[media.id]);
    expect(next.history).toEqual(state.history);
  });
  it('accepts old backups without watch sites and round-trips new sites and links', () => {
    const old = initialState(); delete old.watchSites;
    expect(validateBackup(old).watchSites).toEqual(emptyWatchSites());
    let state = savedSite();
    state = reduceLibrary(state, { type: 'watchSites', media, action: { type: 'saveLink', link: { mediaId: media.id, siteId: site.id, url: 'https://watch.example/show/one' } } });
    expect(parseBackup(JSON.stringify(state))).toEqual(state);
    expect(state.progress[media.id].status).toBe('planned');
    expect(state.history).toHaveLength(1);
  });
  it('requires direct links to match their saved site and an existing or explicitly supplied title', () => {
    const state = savedSite();
    expect(() => reduceLibrary(state, { type: 'watchSites', action: { type: 'saveLink', link: { mediaId: media.id, siteId: site.id, url: 'https://watch.example/show' } } })).toThrow();
    expect(() => reduceLibrary(state, { type: 'watchSites', media, action: { type: 'saveLink', link: { mediaId: media.id, siteId: site.id, url: 'https://different.example/show' } } })).toThrow();
    expect(state.media).toEqual({});
  });
  it('rejects duplicate sites, unsafe imported links, unknown fields and dangling references', () => {
    const state = savedSite();
    expect(() => reduceLibrary(state, { type: 'watchSites', action: { type: 'saveSite', site: { ...site, id: 'site:duplicate' } } })).toThrow(/already saved/);
    expect(() => validateWatchSites({ ...state.watchSites, trustedOrigins: [site.url] })).toThrow();
    expect(() => validateWatchSites({ ...state.watchSites, sites: [{ ...site, url: 'javascript:alert(1)' }] })).toThrow();
    expect(() => validateWatchSites({ ...state.watchSites, preferredSiteId: 'site:missing' })).toThrow();
    expect(() => validateBackup({ ...state, watchSites: { ...state.watchSites, links: [{ mediaId: 'custom:missing', siteId: site.id, url: site.url }] } })).toThrow();
  });
  it('limits site collections and avoids writes for an unchanged site', () => {
    expect(() => validateWatchSites({ sites: Array.from({ length: 101 }, (_, i) => ({ ...site, id: `site:${i}`, url: `https://site${i}.example/` })), preferredSiteId: null, links: [] })).toThrow(/100/);
    const state = savedSite();
    expect(reduceLibrary(state, { type: 'watchSites', action: { type: 'saveSite', site } })).toBe(state);
  });
  it('does not silently redirect saved title links when a site origin changes', () => {
    let state = savedSite();
    state = reduceLibrary(state, { type: 'watchSites', media, action: { type: 'saveLink', link: { mediaId: media.id, siteId: site.id, url: `${site.url}show/one` } } });
    expect(() => reduceLibrary(state, { type: 'watchSites', action: { type: 'saveSite', site: { ...site, url: 'https://other.example' } } })).toThrow(/separate site/);
    const history = state.history;
    state = reduceLibrary(state, { type: 'watchSites', action: { type: 'removeSite', id: site.id } });
    expect(state.watchSites).toEqual(emptyWatchSites());
    expect(state.history).toBe(history);
    expect(state.media[media.id]).toEqual(media);
  });
  it('moves direct links to the canonical title when duplicates merge', () => {
    let state = savedSite();
    const other = { ...media, id: 'custom:two', providerId: 'two' };
    state = reduceLibrary(state, { type: 'addMedia', media });
    state = reduceLibrary(state, { type: 'watchSites', media: other, action: { type: 'saveLink', link: { mediaId: other.id, siteId: site.id, url: `${site.url}show/one` } } });
    state = reduceLibrary(state, { type: 'mergeMedia', keepId: media.id, removeId: other.id });
    expect(state.watchSites?.links).toEqual([{ mediaId: media.id, siteId: site.id, url: `${site.url}show/one` }]);
    expect(parseBackup(JSON.stringify(state))).toEqual(state);
  });
  it('rejects prototype identifiers without blocking normal titles', () => {
    expect(() => reduceWatchSites(undefined, { type: 'saveSite', site: { ...site, id: '__proto__' } })).toThrow();
  });
  it('retains simultaneous site additions and never overwrites the library with a damaged import', async () => {
    const indexedDB = new IDBFactory();
    const a = createLibraryStore({ indexedDB, dbName: 'watch-sites-concurrency', broadcast: false });
    const b = createLibraryStore({ indexedDB, dbName: 'watch-sites-concurrency', broadcast: false });
    try {
      await Promise.all([a.load(), b.load()]);
      await Promise.all([
        a.dispatch({ type: 'watchSites', action: { type: 'saveSite', site } }),
        b.dispatch({ type: 'watchSites', action: { type: 'saveSite', site: { ...site, id: 'site:other', url: 'https://other.example/' } } }),
      ]);
      await Promise.all([a.refresh(), b.refresh()]);
      expect(a.getSnapshot().state.watchSites?.sites).toHaveLength(2);
      expect(b.getSnapshot().state.watchSites?.sites).toHaveLength(2);
      const before = a.exportBackup();
      const broken = JSON.parse(before);
      broken.watchSites.sites[0].url = 'file:///private';
      await expect(a.importBackup(JSON.stringify(broken))).rejects.toThrow();
      expect(a.exportBackup()).toBe(before);
    } finally { a.dispose(); b.dispose(); }
  });
});

function nativeFixture(response = 1, remember = false) {
  const dialog = { showMessageBox: vi.fn().mockResolvedValue({ response, checkboxChecked: remember }), showErrorBox: vi.fn() };
  const shell = { openExternal: vi.fn().mockResolvedValue(undefined) };
  const owner = { isDestroyed: vi.fn(() => false), webContents: { getURL: vi.fn(() => 'whatsnext://app/') } };
  const open = createWatchSiteOpener({ dialog, shell, isAppOrigin: (url: string) => url === 'whatsnext://app/' });
  return { dialog, shell, owner, open };
}

describe('native external-link consent', () => {
  it('validates before prompting, defaults to Cancel, and opens only after approval', async () => {
    const { open, dialog, shell, owner } = nativeFixture();
    await open('javascript:alert(1)', owner);
    await open('file:///tmp/demo', owner);
    await open('https://user:pass@watch.example', owner);
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
    await open(site.url, owner);
    expect(dialog.showMessageBox).toHaveBeenCalledWith(owner, expect.objectContaining({ defaultId: 0, cancelId: 0, checkboxChecked: false }));
    expect(shell.openExternal).toHaveBeenCalledExactlyOnceWith(site.url);
  });
  it('never treats cancellation as approval', async () => {
    const { open, dialog, shell, owner } = nativeFixture(0, true);
    await open(site.url, owner); await open(site.url, owner);
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(2);
    expect(shell.openExternal).not.toHaveBeenCalled();
  });
  it('remembers only the approved exact origin in the current opener session', async () => {
    const { open, dialog, owner } = nativeFixture(1, true);
    await open(site.url, owner); await open(`${site.url}show/one`, owner);
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
    await open('http://watch.example/', owner);
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(2);
    const fresh = nativeFixture(); await fresh.open(site.url, fresh.owner);
    expect(fresh.dialog.showMessageBox).toHaveBeenCalledTimes(1);
  });
  it('ignores requests from a non-app document and stops if the owner closes during confirmation', async () => {
    const fixture = nativeFixture();
    fixture.owner.webContents.getURL.mockReturnValue('https://watch.example/');
    await fixture.open(site.url, fixture.owner);
    expect(fixture.dialog.showMessageBox).not.toHaveBeenCalled();
    fixture.owner.webContents.getURL.mockReturnValue('whatsnext://app/');
    fixture.dialog.showMessageBox.mockImplementation(async () => { fixture.owner.isDestroyed.mockReturnValue(true); return { response: 1, checkboxChecked: true }; });
    await fixture.open(site.url, fixture.owner);
    expect(fixture.shell.openExternal).not.toHaveBeenCalled();
  });
  it('reports browser launch errors rather than failing silently', async () => {
    const fixture = nativeFixture();
    fixture.shell.openExternal.mockRejectedValue(new Error('launch failed'));
    await fixture.open(site.url, fixture.owner);
    expect(fixture.dialog.showErrorBox).toHaveBeenCalledTimes(1);
  });
});
