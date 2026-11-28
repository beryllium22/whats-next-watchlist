import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { duplicateCandidates } from './duplicate-candidates';
import { initialState, reduceLibrary } from './model';
import { defaultSmartCriteria, matchesSmartFilter } from './organization';
import { continueWatching } from './workflows';
import type { Media } from './types';

const media = (id: string, title: string): Media => ({
  id: `custom:${id}`,
  provider: 'custom',
  providerId: id,
  kind: 'tv',
  title,
  description: '',
  genres: ['Drama'],
});

function withTurkishDefaultLocale<T>(run: () => T): T {
  const original = String.prototype.toLocaleLowerCase;
  String.prototype.toLocaleLowerCase = function (locales?: string | string[]) {
    return original.call(this, locales === undefined ? 'tr' : locales);
  };
  try {
    return run();
  } finally {
    String.prototype.toLocaleLowerCase = original;
  }
}

function saved(title: string) {
  const item = media('ist', title);
  let state = reduceLibrary(initialState(), { type: 'addMedia', media: item });
  state = reduceLibrary(state, {
    type: 'setProgress',
    mediaId: item.id,
    patch: { status: 'watching', episodesWatched: 1 },
  });
  return state;
}

describe('locale-independent title matching', () => {
  it('finds Istanbul in the library when the operating system folds I to a dotless i', () => {
    const state = saved('Istanbul');
    expect(
      withTurkishDefaultLocale(() =>
        matchesSmartFilter(state.media['custom:ist'], state, {
          ...defaultSmartCriteria(),
          query: 'ist',
        }),
      ),
    ).toBe(true);
  });

  it('finds the same title in Continue watching under that locale', () => {
    const state = saved('Istanbul');
    expect(
      withTurkishDefaultLocale(() => continueWatching(state, 'ist').map((item) => item.id)),
    ).toEqual(['custom:ist']);
  });

  it('suggests the same duplicate under that locale', () => {
    const selected = media('keep', 'Istanbul nights');
    const other = media('other', 'Istanbul');
    expect(
      withTurkishDefaultLocale(() =>
        duplicateCandidates([selected, other], selected, 'ist').map((item) => item.id),
      ),
    ).toEqual(['custom:other']);
  });
});

describe('case folding guard', () => {
  it('does not case-fold user text with the runtime locale', () => {
    const root = path.resolve(import.meta.dirname, '..');
    const offenders: string[] = [];
    const visit = (directory: string) => {
      for (const entry of readdirSync(directory)) {
        const full = path.join(directory, entry);
        if (statSync(full).isDirectory()) visit(full);
        else if (/\.(ts|tsx)$/.test(entry) && !entry.endsWith('.test.ts')) {
          const text = readFileSync(full, 'utf8');
          if (text.includes('toLocaleLowerCase(')) offenders.push(path.relative(root, full));
        }
      }
    };
    visit(root);
    expect(offenders).toEqual([]);
  });
});
