import { describe, expect, it, vi } from 'vitest';
import { applyAppearance, posterSize, resolveTheme } from './appearance';
import { initialState, reduceLibrary } from './model';
import { validateBackup } from './backup';
import type { Settings } from './types';

describe('appearance preferences', () => {
  it('preserves older libraries and compact cards without a migration', () => {
    const state = initialState();
    expect(validateBackup(state).settings).toEqual(state.settings);
    expect(posterSize(state.settings)).toBe('medium');
    expect(posterSize({ ...state.settings, compactCards: true })).toBe('small');
  });
  it('follows device theme only when requested', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('oled', false)).toBe('oled');
  });
  it('subscribes to device changes and removes its listener on cleanup', () => {
    const dataset: Record<string, string> = {};
    const device = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    vi.stubGlobal('document', { documentElement: { dataset } });
    vi.stubGlobal('window', { matchMedia: () => device });
    try {
      const cleanup = applyAppearance({ ...initialState().settings, theme: 'system', accent: 'blue', reducedMotion: true });
      expect(dataset).toEqual({ theme: 'light', accent: 'blue', reducedMotion: 'true' });
      device.matches = true;
      const listener = device.addEventListener.mock.calls[0][1] as () => void;
      listener();
      expect(dataset.theme).toBe('dark');
      cleanup();
      expect(device.removeEventListener).toHaveBeenCalledWith('change', listener);
    } finally { vi.unstubAllGlobals(); }
  });
  it('round trips appearance preferences through backups', () => {
    const state = reduceLibrary(initialState(), { type: 'updateSettings', patch: {
      theme: 'oled', accent: 'mint', posterSize: 'large', reducedMotion: true,
    } });
    expect(validateBackup(JSON.parse(JSON.stringify(state))).settings).toEqual(state.settings);
    expect(posterSize(state.settings)).toBe('large');
    expect(state.settings.compactCards).toBe(false);
  });
  it('keeps the legacy compact toggle and poster size consistent', () => {
    let state = reduceLibrary(initialState(), { type: 'updateSettings', patch: { posterSize: 'small' } });
    expect(state.settings.compactCards).toBe(true);
    state = reduceLibrary(state, { type: 'updateSettings', patch: { compactCards: false } });
    expect(posterSize(state.settings)).toBe('medium');
  });
  it.each([
    { theme: 'url(javascript:alert(1))' }, { accent: '__proto__' },
    { posterSize: 'huge' }, { reducedMotion: 'false' }, { accent: 1 },
    { posterSize: null }, { reducedMotion: null },
  ])('rejects malformed settings in actions and backups: %j', (patch) => {
    expect(() => reduceLibrary(initialState(), { type: 'updateSettings', patch: patch as Partial<Settings> })).toThrow();
    const state = initialState();
    Object.assign(state.settings, patch);
    expect(() => validateBackup(state)).toThrow();
  });
});
