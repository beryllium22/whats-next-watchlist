import { normalizeSearchUrl, normalizeWatchUrl } from '../../electron/watch-url.mjs';

export interface WatchSite {
  id: string;
  name: string;
  url: string;
  searchUrl?: string;
}
export interface WatchLink {
  mediaId: string;
  siteId: string;
  url: string;
}
export interface WatchSitesState {
  sites: WatchSite[];
  preferredSiteId: string | null;
  links: WatchLink[];
}
export type WatchSitesAction =
  | { type: 'saveSite'; site: WatchSite; preferred?: boolean; expected?: { site: WatchSite | null; preferredSiteId?: string | null } }
  | { type: 'removeSite'; id: string; expected?: { site: WatchSite; preferred: boolean; links: ReadonlyArray<WatchLink> } }
  | { type: 'setPreferred'; id: string | null; expectedPreferredSiteId?: string | null }
  | { type: 'saveLink'; link: WatchLink; expected?: WatchLinkSnapshot }
  | { type: 'removeLink'; mediaId: string; siteId: string; expected?: WatchLinkSnapshot };

export interface WatchLinkSnapshot {
  mediaId: string;
  site: WatchSite;
  url: string | null;
}

export class WatchSitesConflict extends Error {}

function sameSite(a: WatchSite | null | undefined, b: WatchSite | null): boolean {
  return !a || !b ? !a && !b
    : a.id === b.id && a.name === b.name && a.url === b.url && a.searchUrl === b.searchUrl;
}

function sameSiteLinks(current: WatchSitesState, siteId: string, expected: ReadonlyArray<WatchLink>): boolean {
  const links = current.links.filter((link) => link.siteId === siteId);
  if (links.length !== expected.length) return false;
  const urls = new Map(links.map((link) => [link.mediaId, link.url]));
  return expected.every((link) => link.siteId === siteId && urls.get(link.mediaId) === link.url && urls.delete(link.mediaId));
}

function checkLinkSnapshot(state: WatchSitesState, mediaId: string, siteId: string, expected?: WatchLinkSnapshot): void {
  if (!expected) return;
  const saved = state.links.find((link) => link.mediaId === mediaId && link.siteId === siteId);
  if (mediaId !== expected.mediaId || !sameSite(state.sites.find((entry) => entry.id === siteId), expected.site)
    || (saved?.url ?? null) !== expected.url)
    throw new WatchSitesConflict('This title link or watch site changed. Review the saved link before trying again.');
}

export const emptyWatchSites = (): WatchSitesState => ({ sites: [], preferredSiteId: null, links: [] });
const reserved = new Set(['__proto__', 'constructor', 'prototype']);
function record(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
    throw new Error('Watch sites must contain valid records.');
  if (Object.keys(value).some((key) => !keys.includes(key)))
    throw new Error('A watch site contains an unsupported field.');
  return value as Record<string, unknown>;
}
function id(value: unknown): string {
  if (typeof value !== 'string' || value.length > 200 || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(value) || reserved.has(value))
    throw new Error('A watch site or title has an invalid ID.');
  return value;
}
function site(value: unknown): WatchSite {
  const raw = record(value, ['id', 'name', 'url', 'searchUrl']);
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.trim().length > 80)
    throw new Error('Give the site a name of 1–80 characters.');
  const url = normalizeWatchUrl(raw.url);
  const searchUrl = raw.searchUrl === undefined ? undefined : normalizeSearchUrl(raw.searchUrl, url);
  return { id: id(raw.id), name: raw.name.trim(), url, ...(searchUrl ? { searchUrl } : {}) };
}

/** Called on imports and storage loads as well as writes; imported sites never become trusted. */
export function validateWatchSites(value: unknown, mediaIds?: ReadonlySet<string>): WatchSitesState {
  if (value === undefined) return emptyWatchSites();
  const raw = record(value, ['sites', 'preferredSiteId', 'links']);
  if (!Array.isArray(raw.sites) || raw.sites.length > 100)
    throw new Error('You can save up to 100 watch sites.');
  if (!Array.isArray(raw.links) || raw.links.length > 20_000)
    throw new Error('You can save up to 20,000 direct title links.');
  const sites = raw.sites.map(site);
  const ids = new Set(sites.map((entry) => entry.id));
  if (ids.size !== sites.length || new Set(sites.map((entry) => entry.url)).size !== sites.length)
    throw new Error('That website address is already saved. Edit the existing site instead.');
  const preferredSiteId = raw.preferredSiteId === null ? null : id(raw.preferredSiteId);
  if (preferredSiteId !== null && !ids.has(preferredSiteId))
    throw new Error('The preferred watch site could not be found.');
  const sitesById = new Map(sites.map((entry) => [entry.id, entry]));
  const pairs = new Set<string>();
  const links = raw.links.map((value): WatchLink => {
    const link = record(value, ['mediaId', 'siteId', 'url']);
    const mediaId = id(link.mediaId);
    const siteId = id(link.siteId);
    const target = sitesById.get(siteId);
    const pair = JSON.stringify([mediaId, siteId]);
    if (!target || (mediaIds && !mediaIds.has(mediaId)) || pairs.has(pair))
      throw new Error('A title link has a missing title or site, or is duplicated.');
    const url = normalizeWatchUrl(link.url);
    if (new URL(url).origin !== new URL(target.url).origin)
      throw new Error('Use a title link on the same site, or save its domain as another watch site.');
    pairs.add(pair);
    return { mediaId, siteId, url };
  });
  return { sites, preferredSiteId, links };
}

export function reduceWatchSites(current: WatchSitesState | undefined, action: WatchSitesAction): WatchSitesState {
  const state = current ?? emptyWatchSites();
  let next = state;
  switch (action.type) {
    case 'saveSite': {
      const saved = site(action.site);
      // Changing a site's origin must not silently redirect its existing title bookmarks.
      const old = state.sites.find((entry) => entry.id === saved.id);
      if (action.expected && (!sameSite(old, action.expected.site)
        || (action.expected.preferredSiteId !== undefined && state.preferredSiteId !== action.expected.preferredSiteId)))
        throw new WatchSitesConflict('This watch site or preferred choice changed. Your draft has not been saved.');
      if (old && new URL(old.url).origin !== new URL(saved.url).origin && state.links.some((link) => link.siteId === saved.id))
        throw new Error('This site has saved title links. Add the new domain as a separate site.');
      next = {
        ...state,
        sites: old ? state.sites.map((entry) => entry.id === saved.id ? saved : entry) : [...state.sites, saved],
        preferredSiteId: action.preferred === true ? saved.id : action.preferred === false && state.preferredSiteId === saved.id ? null : state.preferredSiteId,
      };
      break;
    }
    case 'removeSite':
      if (action.expected && (!sameSite(state.sites.find((entry) => entry.id === action.id), action.expected.site)
        || (state.preferredSiteId === action.id) !== action.expected.preferred
        || !sameSiteLinks(state, action.id, action.expected.links)))
        throw new WatchSitesConflict('This watch site or its saved title links changed. Open Remove again to review what would be removed.');
      next = { sites: state.sites.filter((entry) => entry.id !== action.id), preferredSiteId: state.preferredSiteId === action.id ? null : state.preferredSiteId, links: state.links.filter((link) => link.siteId !== action.id) };
      break;
    case 'setPreferred':
      if (action.expectedPreferredSiteId !== undefined && state.preferredSiteId !== action.expectedPreferredSiteId)
        throw new WatchSitesConflict('Your preferred watch site changed. Review the current choice before trying again.');
      next = { ...state, preferredSiteId: action.id };
      break;
    case 'saveLink':
      checkLinkSnapshot(state, action.link.mediaId, action.link.siteId, action.expected);
      next = { ...state, links: [...state.links.filter((link) => !(link.mediaId === action.link.mediaId && link.siteId === action.link.siteId)), action.link] };
      break;
    case 'removeLink':
      checkLinkSnapshot(state, action.mediaId, action.siteId, action.expected);
      next = { ...state, links: state.links.filter((link) => !(link.mediaId === action.mediaId && link.siteId === action.siteId)) };
      break;
  }
  const checked = validateWatchSites(next);
  return JSON.stringify(checked) === JSON.stringify(state) ? state : checked;
}

export function mergeWatchLinks(current: WatchSitesState | undefined, keepId: string, removeId: string): WatchSitesState {
  const state = current ?? emptyWatchSites();
  const keptSites = new Set(state.links.filter((link) => link.mediaId === keepId).map((link) => link.siteId));
  return {
    ...state,
    links: state.links.flatMap((link) => link.mediaId !== removeId ? [link] : keptSites.has(link.siteId) ? [] : [{ ...link, mediaId: keepId }]),
  };
}
