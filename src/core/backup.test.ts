import { describe, expect, it } from 'vitest';
import { parseBackup, validateBackup } from './backup';
import { initialState, reduceLibrary } from './model';

const sample = () =>
  reduceLibrary(initialState(), {
    type: 'addMedia',
    media: {
      id: 'custom:story',
      provider: 'custom',
      providerId: 'story',
      title: '<script>text only</script>',
      description: 'Notes are not HTML.',
      kind: 'custom',
      genres: [],
    },
  });

describe('backup import validation', () => {
  it('round-trips all user data without interpreting markup', () => {
    const original = sample();
    expect(parseBackup(JSON.stringify(original))).toEqual(original);
  });

  it('rejects incompatible versions and missing references', () => {
    expect(() => validateBackup({ ...sample(), version: 3 })).toThrow(/version/);
    const state = sample();
    state.playlists[0].mediaIds = ['custom:missing'];
    expect(() => validateBackup(state)).toThrow(/existing records/);
  });

  it('rejects dangerous URL schemes and credential-bearing URLs', () => {
    for (const imageUrl of [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/html,<script></script>',
      'https://user:password@example.com/a.png',
    ]) {
      const state = sample();
      state.media['custom:story'].imageUrl = imageUrl;
      expect(() => validateBackup(state)).toThrow(/HTTPS/);
    }
  });

  it('rejects prototype keys, unknown credentials fields and alias cycles', () => {
    const json = JSON.stringify(initialState()).replace('"media":{}', '"media":{"__proto__":{}}');
    expect(() => parseBackup(json)).toThrow(/unsupported field/);
    expect(() => validateBackup({ ...sample(), tmdbToken: 'must-never-import' })).toThrow(
      /unsupported field/,
    );
    const state = sample();
    state.aliases = { 'custom:alias': 'custom:other', 'custom:other': 'custom:alias' };
    expect(() => validateBackup(state)).toThrow(/directly/);
    expect(Object.prototype).not.toHaveProperty('polluted');
  });

  it('rejects missing progress, invalid completion state and non-finite numbers', () => {
    const state = sample();
    expect(() => validateBackup({ ...state, progress: {} })).toThrow(/watch record/);
    state.progress['custom:story'].episodesWatched = Infinity;
    expect(() => validateBackup(state)).toThrow(/number/);
    state.progress['custom:story'].episodesWatched = 0;
    state.progress['custom:story'].status = 'completed';
    expect(() => validateBackup(state)).toThrow(/disagree/);
  });
});
