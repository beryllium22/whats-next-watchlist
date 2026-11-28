import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createBackupBudget, BACKUP_BUDGET_ERROR } from './backup-budget';
import { MAX_BACKUP_BYTES, validateBackup } from './backup';
import { archiveLines, createBackupFile, parseBackupFile, MAX_ARCHIVE_BYTES } from './backup-file';
import { assertArchiveAdmission } from './backup-records';
import { getProgress, initialState } from './model';
import { createLibraryStore } from './store';
import type { LibraryState } from './types';

const now = '2026-10-30T12:00:00.000Z';
// This accepted URL grows from 212 to 1,820 UTF-16 units when normalized.
const expandingUrl = 'example.com/' + '猫'.repeat(200);

function titles(count: number, withGenres = false): LibraryState {
  const state = initialState();
  for (let i = 0; i < count; i++) {
    const providerId = withGenres ? i.toString(36) : String(i);
    const id = `custom:${providerId}`;
    state.media[id] = { id, provider: 'custom', providerId, title: 'T', kind: 'custom',
      genres: withGenres ? Array<string>(50).fill('x') : [], description: '' };
    state.progress[id] = { ...getProgress(state, id), updatedAt: now };
  }
  return state;
}

function playlists(state: LibraryState, count: number): void {
  // Shared input arrays avoid allocating the large graph before the real parser does.
  const mediaIds = Object.keys(state.media);
  state.playlists = Array.from({ length: count }, (_, i) => ({ id: `l:${i}`, name: 'L',
    description: '', color: '#aabbcc', mediaIds, createdAt: now, updatedAt: now }));
}

async function rejectsWithoutReplacing(input: Blob | string): Promise<void> {
  const indexedDB = new IDBFactory();
  const options = { indexedDB, dbName: 'normalization-budget', broadcast: false };
  const target = createLibraryStore(options);
  const fresh = createLibraryStore(options);
  try {
    await target.load();
    const before = target.exportBackup();
    await expect(target.importBackup(input)).rejects.toThrow(BACKUP_BUDGET_ERROR);
    expect(target.exportBackup()).toBe(before);
    // A fresh store proves persisted data stayed intact, not only the old snapshot.
    await fresh.load();
    expect(JSON.parse(fresh.exportBackup())).toEqual(JSON.parse(before));
  } finally { target.dispose(); fresh.dispose(); }
}

describe('normalized backup admission', () => {
  it('rejects an archive that fits raw budgets but expands past the retained-data budget', async () => {
    const state = titles(3000);
    playlists(state, 800);
    const ids = Object.keys(state.media);
    state.watchSites = { preferredSiteId: null,
      sites: Array.from({ length: 7 }, (_, i) => ({ id: `site:${i}`, name: `Site${i}`, url: `example.com/?site=${i}` })),
      links: Array.from({ length: 20_000 }, (_, i) => ({ mediaId: ids[i % 3000],
        siteId: `site:${Math.floor(i / 3000)}`, url: expandingUrl })) };
    expect(() => assertArchiveAdmission(state)).not.toThrow();
    expect(() => assertArchiveAdmission(validateBackup(state))).toThrow(BACKUP_BUDGET_ERROR);
    const file = new Blob([...archiveLines(state)]);
    expect(file.size).toBeGreaterThan(MAX_BACKUP_BYTES);
    expect(file.size).toBeLessThan(MAX_ARCHIVE_BYTES);
    await rejectsWithoutReplacing(file);
  }, 30_000);

  it('applies the same normalized budget to a valid JSON file below 32 MiB', async () => {
    const state = titles(20_000, true);
    playlists(state, 64);
    const ids = Object.keys(state.media);
    state.watchSites = { preferredSiteId: null, sites: [{ id: 's', name: 'S', url: 'example.com' }],
      links: Array.from({ length: 10_000 }, (_, i) => ({ mediaId: ids[i], siteId: 's', url: expandingUrl })) };
    expect(() => createBackupBudget().add(state)).not.toThrow();
    expect(() => assertArchiveAdmission(state)).not.toThrow();
    expect(() => assertArchiveAdmission(validateBackup(state))).toThrow(BACKUP_BUDGET_ERROR);
    const json = JSON.stringify(state);
    expect(new TextEncoder().encode(json).byteLength).toBeLessThan(MAX_BACKUP_BYTES);
    await rejectsWithoutReplacing(json);
  }, 30_000);

  it('still round-trips admitted Unicode links after canonical normalization', async () => {
    const state = titles(3);
    const ids = Object.keys(state.media);
    state.watchSites = { preferredSiteId: 's', sites: [{ id: 's', name: ' S ', url: 'example.com' }],
      links: ids.map((mediaId) => ({ mediaId, siteId: 's', url: expandingUrl })) };
    const normalized = validateBackup(state);
    const restored = await parseBackupFile(new Blob([...archiveLines(state)]));
    expect(restored).toEqual(normalized);
    const exported = await createBackupFile(restored);
    expect(exported.extension).toBe('json');
    expect(await parseBackupFile(exported.blob)).toEqual(normalized);
  });
});
