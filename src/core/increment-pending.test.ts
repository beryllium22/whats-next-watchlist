import { expect, it } from 'vitest';
import { initialState, reduceLibrary } from './model';
import { isIncrementPending } from './increment-pending';

it('guards resolved identities while allowing an unrelated title and resolves newly linked aliases', () => {
  let state = initialState();
  for (const id of ['one', 'two'])
    state = reduceLibrary(state, {
      type: 'addMedia',
      media: {
        id: `custom:${id}`,
        provider: 'custom',
        providerId: id,
        title: id,
        kind: 'tv',
        description: '',
        genres: [],
      },
    });
  state.aliases['custom:alias'] = 'custom:one';
  const pending = new Set(['custom:one']);
  expect(isIncrementPending(state, 'custom:alias', pending)).toBe(true);
  expect(isIncrementPending(state, state.media['custom:one'], pending)).toBe(true);
  expect(isIncrementPending(state, state.media['custom:two'], pending)).toBe(false);
  delete state.media['custom:one'];
  state.aliases['custom:one'] = 'custom:two';
  expect(isIncrementPending(state, 'custom:two', pending)).toBe(true);
  pending.clear();
  expect(isIncrementPending(state, 'custom:two', pending)).toBe(false);
});
