import { describe, expect, it } from 'vitest';
import { initialState, reduceLibrary } from './model';
import { parseListsFile } from './lists-file';
import { applyWatchlistImport, createWatchlistFile, previewWatchlistImport } from './watchlist-sharing';
import { progressVersion, rebaseProgressDraft } from './progress-edit';
import type { Media } from './types';

const now = '2026-11-25T22:00:00.000Z';
const savedTitle: Media = { id: 'tvmaze:1', provider: 'tvmaze', providerId: '1', kind: 'tv',
  title: 'Saved series', description: 'Provider synopsis', genres: [], externalIds: { imdb: 'tt1234567' }, rating: 8 };
const newTitle: Media = { ...savedTitle, id: 'tmdb:tv:2', provider: 'tmdb', providerId: '2', title: 'Imported series' };
function seed() {
  return reduceLibrary(initialState(), { type: 'addMedia', media: savedTitle, playlistId: 'watch-later' }, now);
}

describe('launch data integrity', () => {
  it('preserves ordered title basics without bundling provider synopses or cross-provider assertions', async () => {
    const doc = await parseListsFile(createWatchlistFile(seed(), 'watch-later', now));
    expect(doc.titles[0]).toMatchObject({ id: savedTitle.id, title: savedTitle.title, description: '', rating: 8 });
    expect(doc.titles[0].externalIds).toBeUndefined();
  });

  it('keeps scoped imports on exact local identities, including when importing older files', async () => {
    const state = reduceLibrary(seed(), { type: 'setProgress', mediaId: savedTitle.id, patch: { notes: 'preserve me' } }, now);
    const doc = await parseListsFile(createWatchlistFile(state, 'watch-later', now));
    doc.titles.push(newTitle);
    doc.lists[0].mediaIds.push(newTitle.id);
    const plan = previewWatchlistImport(state, doc, undefined, now, () => 'playlist:new');
    expect(plan.titleNames).toEqual([savedTitle.title, newTitle.title]);
    const result = applyWatchlistImport(state, plan, now).state;
    expect(result.playlists.at(-1)?.mediaIds).toEqual([savedTitle.id, newTitle.id]);
    expect(result.aliases).toEqual(state.aliases);
    expect(result.media[newTitle.id].externalIds).toBeUndefined();
    expect(result.progress[savedTitle.id].notes).toBe('preserve me');
  });

  it('honors an already-established exact local alias without rewriting its target', async () => {
    const state = { ...seed(), aliases: { [newTitle.id]: savedTitle.id } };
    const doc = await parseListsFile(createWatchlistFile(state, 'watch-later', now));
    doc.titles = [newTitle]; doc.lists[0].mediaIds = [newTitle.id];
    const plan = previewWatchlistImport(state, doc, undefined, now, () => 'playlist:new');
    const result = applyWatchlistImport(state, plan, now).state;
    expect(result.media[savedTitle.id]).toEqual(state.media[savedTitle.id]);
    expect(result.playlists.at(-1)?.mediaIds).toEqual([savedTitle.id]);
    expect(result.aliases).toEqual(state.aliases);
  });

  it('preserves a newer note while keeping an edited rating, and keeps an explicitly edited overlapping note', () => {
    const before = progressVersion(seed(), savedTitle).progress;
    const latest = { ...before, notes: 'saved elsewhere', season: 4, episode: 6 };
    expect(rebaseProgressDraft(before, { ...before, userRating: 9 }, latest))
      .toEqual({ ...latest, userRating: 9 });
    expect(rebaseProgressDraft(before, { ...before, notes: 'my edit' }, latest))
      .toEqual({ ...latest, notes: 'my edit' });
  });
});
