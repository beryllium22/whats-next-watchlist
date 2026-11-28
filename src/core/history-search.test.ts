import { expect, it } from 'vitest';
import { initialState, reduceLibrary } from './model';
import { filterHistory } from './history-search';
import type { Media } from './types';
const title: Media = { id: 'custom:one', provider: 'custom', providerId: 'one', kind: 'tv', title: 'Istanbul Stories', description: '', genres: [] };
it('searches all history by invariant title with type filters without mutating snapshots', () => {
  let state = reduceLibrary(initialState(), { type: 'addMedia', media: title });
  for (let i = 1; i <= 60; i++) state = reduceLibrary(state, { type: 'setProgress', mediaId: title.id, patch: { episodesWatched: i } });
  const original = JSON.stringify(state);
  expect(filterHistory(state, 'istanbul', 'added')).toEqual([state.history[0]]);
  expect(filterHistory(state, '', 'progress')).toHaveLength(59);
  expect(filterHistory(state, 'missing', 'all')).toEqual([]);
  expect(filterHistory(state, '', 'all')[0]).toEqual(state.history.at(-1));
  expect(JSON.stringify(state)).toBe(original);
});
it('resolves old aliases to the current title and preserves missing-title entries', () => {
  const state = reduceLibrary(initialState(), { type: 'addMedia', media: title });
  state.history[0].mediaId = 'custom:old'; state.aliases['custom:old'] = title.id;
  expect(filterHistory(state, 'istanbul', 'all')).toHaveLength(1);
  state.history[0].mediaId = 'custom:gone';
  expect(filterHistory(state, 'saved title', 'all')).toHaveLength(1);
});
