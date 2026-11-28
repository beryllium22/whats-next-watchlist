import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { archiveLines, createBackupFile, MAX_ARCHIVE_BYTES, MAX_RECORD_BYTES, parseBackupFile, serializeBackup } from './backup-file';
import { MAX_BACKUP_BYTES, parseBackup, validateBackup } from './backup';
import { getProgress, initialState } from './model';
import { createLibraryStore } from './store';
import type { LibraryState } from './types';

function fixture(count = 3, descriptionLength = 80): LibraryState {
  const state = initialState();
  const now = '2026-10-30T12:00:00.000Z';
  for (let i = 0; i < count; i++) {
    const id = `custom:archive-${i}`;
    const progress = { ...getProgress(state, id), updatedAt: now, notes: `Line 1\n猫 and 🐈: "quotes", \\slashes, {braces}, item ${i}`, status: 'watching' as const, episodesWatched: i + 1, season: 2, episode: 3, positionMinutes: 12.5 };
    state.media[id] = { id, provider: 'custom', providerId: `archive-${i}`, title: `Archive ${i}`, kind: 'custom', genres: ['Course'], description: `${i}:` + 'a'.repeat(descriptionLength - String(i).length - 1) };
    state.progress[id] = progress;
    state.history.push({ id: `event:archive-${i}`, mediaId: id, type: 'progress', timestamp: now, progress: { ...progress } });
    state.playlists[0].mediaIds.push(id);
  }
  state.aliases['custom:old-id'] = 'custom:archive-0';
  state.watchSites = { sites: [{ id: 'site:local', name: 'Local media', url: 'http://localhost:8096/', searchUrl: 'http://localhost:8096/search?q={title}' }],
    preferredSiteId: 'site:local', links: [{ mediaId: 'custom:archive-0', siteId: 'site:local', url: 'http://localhost:8096/watch/0' }] };
  state.achievements['first-episode'] = now;
  return state;
}
const archive = (state = fixture()) => new Blob([...archiveLines(state)]);
const stores: ReturnType<typeof createLibraryStore>[] = [];
function store(factory = new IDBFactory()) { const result = createLibraryStore({ indexedDB: factory, dbName: 'archive-tests', broadcast: false }); stores.push(result); return result; }
afterEach(() => { vi.restoreAllMocks(); for (const s of stores.splice(0)) s.dispose(); });

it('keeps small exports compatible, compact, and fully restorable', async () => {
  const state = fixture();
  const file = await createBackupFile(state);
  expect(file.extension).toBe('json');
  expect(file.blob.size).toBeLessThan(MAX_BACKUP_BYTES);
  expect(parseBackup(await file.blob.text())).toEqual(state);
  expect(await parseBackupFile(file.blob)).toEqual(state);
});

it('round-trips an archive without calling whole-file text()', async () => {
  const state = fixture(); const file = archive(state); const fullRead = vi.spyOn(file, 'text').mockRejectedValue(new Error('Whole-file text read forbidden'));
  expect(await parseBackupFile(file)).toEqual(state);
  expect(fullRead).not.toHaveBeenCalled();
});

it('preserves Unicode and escaped characters across 64 KiB boundaries', async () => {
  const state = fixture();
  state.media['custom:archive-0'].description = '猫🐈"\\\n'.repeat(6000);
  const file = archive(state);
  expect(file.size).toBeGreaterThan(64 * 1024);
  expect(await parseBackupFile(file)).toEqual(state);
  const withBom = new Blob(['\uFEFF', ...archiveLines(state)]);
  expect(await parseBackupFile(withBom)).toEqual(state);
});

it('round-trips a 50 MB library with all metadata, notes, links, aliases and history', async () => {
  const state = fixture(1000, 50_000);
  expect(() => serializeBackup(state)).toThrow(/large-library archive/);
  const started = performance.now();
  const file = await createBackupFile(state);
  const exported = performance.now();
  expect(file.extension).toBe('wnbackup');
  expect(file.blob.size).toBeGreaterThan(MAX_BACKUP_BYTES);
  const textSpy = vi.spyOn(file.blob, 'text').mockRejectedValue(new Error('No monolithic read'));
  const restored = await parseBackupFile(file.blob);
  const finished = performance.now();
  expect(restored).toEqual(state);
  expect(textSpy).not.toHaveBeenCalled();
  const evidence = { titles: 1000, archiveBytes: file.blob.size, exportMs: Math.round(exported - started),
    restoreMs: Math.round(finished - exported), maxRssKiB: process.resourceUsage().maxRSS,
    heapUsedBytes: process.memoryUsage().heapUsed, node: process.version, platform: process.platform };
  await mkdir('reports', { recursive: true });
  await writeFile('reports/backup-performance.json', JSON.stringify(evidence, null, 2));
  console.log('BACKUP_BENCHMARK ' + JSON.stringify(evidence));
  if (process.platform === 'linux') expect(evidence.maxRssKiB).toBeLessThan(1_500_000);
}, 30_000);

describe('archive structural and security boundaries', () => {
  it.each([
    ['missing end marker', (rows: unknown[]) => rows.slice(0, -1)],
    ['wrong end count', (rows: unknown[]) => [...rows.slice(0, -1), ['end', 12345]]],
    ['trailing record', (rows: unknown[]) => [...rows, ['media', 'custom:no', {}]]],
    ['unsupported format version', (rows: unknown[]) => [{ ...(rows[0] as object), version: 999 }, ...rows.slice(1)]],
    ['unexpected credentials', (rows: unknown[]) => [{ ...(rows[0] as object), token: 'not-a-secret-test' }, ...rows.slice(1)]],
    ['too many declared titles', (rows: unknown[]) => [{ ...(rows[0] as object), counts: { ...(rows[0] as { counts: object }).counts, media: 20_001 } }, ...rows.slice(1)]],
    ['out-of-order records', (rows: unknown[]) => [rows[0], rows[4], ...rows.slice(1, 4), ...rows.slice(5)]],
  ])('rejects %s', async (_name, mutate) => {
    const rows = [...archiveLines(fixture())].map((line) => JSON.parse(line) as unknown);
    await expect(parseBackupFile(new Blob(mutate(rows).map((row) => JSON.stringify(row) + '\n')))).rejects.toThrow();
  });
  it('rejects duplicate identities even when declared counts are adjusted', async () => {
    const rows = [...archiveLines(fixture())].map((line) => JSON.parse(line));
    rows[0].counts.media++; rows.at(-1)[1]++; rows.splice(2, 0, rows[1]);
    await expect(parseBackupFile(new Blob(rows.map((row) => JSON.stringify(row) + '\n')))).rejects.toThrow(/duplicate/);
  });
  it('rejects dangling references and executable links before a store write', async () => {
    const state = fixture(); state.watchSites!.links[0].url = 'javascript:alert(1)';
    const target = store(); await target.load(); const before = target.exportBackup();
    await expect(target.importBackup(archive(state))).rejects.toThrow();
    expect(target.exportBackup()).toBe(before);
    state.watchSites!.links = []; state.playlists[0].mediaIds.push('custom:missing');
    await expect(target.importBackup(archive(state))).rejects.toThrow(/existing records/);
    expect(target.exportBackup()).toBe(before);
  });
  it('rejects oversized records, malformed UTF-8 and oversized envelopes', async () => {
    const header = [...archiveLines(fixture())][0];
    await expect(parseBackupFile(new Blob([header, ' '.repeat(MAX_RECORD_BYTES + 1)]))).rejects.toThrow(/record/);
    await expect(parseBackupFile(new Blob([header, new Uint8Array([0xc0, 0xaf, 10])]))).rejects.toThrow();
    const file = archive(); Object.defineProperty(file, 'size', { value: MAX_ARCHIVE_BYTES + 1 });
    await expect(parseBackupFile(file)).rejects.toThrow(/limit/);
  });
  it('explains how to recover an old oversized JSON file without reading it whole', async () => {
    const file = new Blob(['{"version":1,', ' '.repeat(MAX_BACKUP_BYTES)]);
    const spy = vi.spyOn(file, 'text').mockRejectedValue(new Error('Do not allocate a whole legacy file'));
    await expect(parseBackupFile(file)).rejects.toThrow(/convert-legacy-backup/);
    expect(spy).not.toHaveBeenCalled();
  });
});

it('exports the latest persisted state even with a missed broadcast', async () => {
  const factory = new IDBFactory(); const a = store(factory); const b = store(factory);
  await a.load(); await b.load(); await b.dispatch({ type: 'addMedia', media: fixture().media['custom:archive-0'] });
  expect(Object.keys(a.getSnapshot().state.media)).toHaveLength(0);
  const exported = await a.exportBackupFile();
  expect(Object.keys((await parseBackupFile(exported.blob)).media)).toEqual(['custom:archive-0']);
});

it('does not replace a newer write made while an archive is being read', async () => {
  const factory = new IDBFactory(); const a = store(factory); const b = store(factory);
  await a.load(); await b.load();
  let release!: () => void; let began!: () => void;
  const gate = new Promise<void>((r) => { release = r; }); const entered = new Promise<void>((r) => { began = r; });
  const file = archive(); const slice = file.slice.bind(file);
  vi.spyOn(file, 'slice').mockImplementation((start, end, type) => {
    const part = slice(start, end, type);
    if (start === 0 && end === 128) {
      const text = part.text.bind(part);
      part.text = async () => { began(); await gate; return text(); };
    }
    return part;
  });
  const restoring = a.importBackup(file);
  const rejected = expect(restoring).rejects.toThrow(/changed while/);
  await entered;
  await b.dispatch({ type: 'addMedia', media: fixture().media['custom:archive-0'] });
  release(); await rejected;
  expect(Object.keys(a.getSnapshot().state.media)).toEqual(['custom:archive-0']);
  expect(a.getSnapshot().state.history).toHaveLength(1);
});

it('canceling an archive restore leaves persisted state and history unchanged', async () => {
  const target = store(); await target.load(); const before = target.exportBackup();
  const controller = new AbortController(); controller.abort();
  await expect(target.importBackup(archive(), controller.signal)).rejects.toThrow(/canceled/);
  expect(target.exportBackup()).toBe(before);
  await expect(createBackupFile(fixture(), controller.signal)).rejects.toThrow(/canceled/);
});

it('rolls back a quota failure during restore and supports a successful retry', async () => {
  const target = store(); await target.load(); const before = target.exportBackup();
  const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('Injected quota failure', 'QuotaExceededError'); });
  await expect(target.importBackup(archive())).rejects.toThrow(/storage is full/);
  expect(target.exportBackup()).toBe(before);
  put.mockRestore(); await target.importBackup(archive());
  expect(Object.keys(target.getSnapshot().state.media)).toHaveLength(3);
});

it('stream-converts legacy JSON with reordered properties, Unicode and chunk boundaries', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'whats-next-legacy-test-'));
  try {
    const state = fixture(10, 50_000); state.media['custom:archive-1'].description = '猫\\"\n{}'.repeat(5000);
    const reordered = Object.fromEntries(Object.entries(state).reverse());
    const source = path.join(directory, 'old backup.json'); const destination = path.join(directory, 'new backup.wnbackup');
    const json = JSON.stringify(reordered, null, 2); await writeFile(source, json);
    execFileSync(process.execPath, ['scripts/convert-legacy-backup.mjs', source, destination], { timeout: 20_000 });
    expect(await readFile(source, 'utf8')).toBe(json);
    expect(await parseBackupFile(new Blob([new Uint8Array(await readFile(destination))]))).toEqual(validateBackup(state));
    expect(() => execFileSync(process.execPath, ['scripts/convert-legacy-backup.mjs', source, destination], { stdio: 'pipe', timeout: 20_000 })).toThrow();
    expect(await readFile(source, 'utf8')).toBe(json);
  } finally { await rm(directory, { recursive: true, force: true }); }
}, 30_000);

it('converts a 50 MB legacy file in a separate process capped at 96 MiB heap', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'whats-next-large-legacy-'));
  try {
    const state = fixture(1000, 50_000);
    const source = path.join(directory, 'legacy.json'); const dest = path.join(directory, 'restored.wnbackup');
    await writeFile(source, JSON.stringify(state));
    execFileSync(process.execPath, ['--max-old-space-size=96', 'scripts/convert-legacy-backup.mjs', source, dest], { timeout: 30_000 });
    const file = new Blob([new Uint8Array(await readFile(dest))]);
    expect(file.size).toBeGreaterThan(MAX_BACKUP_BYTES);
    const restored = await parseBackupFile(file);
    expect(restored).toEqual(validateBackup(state));
    expect((await readFile(source)).byteLength).toBeGreaterThan(MAX_BACKUP_BYTES);
  } finally { await rm(directory, { recursive: true, force: true }); }
}, 40_000);

it.each(['{"version":1,"version":1}', '{"unknown":0}', '{"version":1,}', '{"version":1} trailing', '{"version":1,"media":{"a":{},"a":{}}}'])(
  'rejects malformed legacy input without producing a usable destination: %s', async (json) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'whats-next-invalid-'));
    try {
      const source = path.join(directory, 'bad.json'); const dest = path.join(directory, 'output.wnbackup');
      await writeFile(source, json);
      expect(() => execFileSync(process.execPath, ['scripts/convert-legacy-backup.mjs', source, dest], { timeout: 5000, stdio: 'pipe' })).toThrow();
      await expect(readFile(dest)).rejects.toThrow();
      expect(await readFile(source, 'utf8')).toBe(json);
    } finally { await rm(directory, { recursive: true, force: true }); }
  },
);

it('cancels after streamed reading starts, before replacing any stored record', async () => {
  const target = store(); await target.load(); const before = target.exportBackup();
  const controller = new AbortController(); const file = archive(fixture(10, 50_000)); const slice = file.slice.bind(file);
  vi.spyOn(file, 'slice').mockImplementation((start, end, type) => {
    if ((start ?? 0) >= 64 * 1024) controller.abort();
    return slice(start, end, type);
  });
  await expect(target.importBackup(file, controller.signal)).rejects.toThrow(/canceled/);
  expect(target.exportBackup()).toBe(before);
});

it('rejects writes that would exceed the shared archive identity budget', async () => {
  const state = fixture(1);
  state.aliases = Object.fromEntries(Array.from({ length: 60_000 }, (_, i) => [`custom:alias-${i}`, 'custom:archive-0']));
  const target = store(); await target.importBackup(JSON.stringify(state));
  await target.dispatch({ type: 'addMedia', media: { id: 'custom:second', providerId: 'second', provider: 'custom', kind: 'custom', title: 'Second', description: '', genres: [] } });
  const before = target.exportBackup();
  await expect(target.dispatch({ type: 'mergeMedia', keepId: 'custom:archive-0', removeId: 'custom:second' })).rejects.toThrow(/60,000.*limit/);
  expect(target.exportBackup()).toBe(before);
});


it('rejects an oversized archive before reading bytes and leaves persisted data intact', async () => {
  const target = store(); await target.load(); const before = target.exportBackup();
  const file = archive(); Object.defineProperty(file, 'size', { value: MAX_ARCHIVE_BYTES + 1 });
  const read = vi.spyOn(file, 'slice').mockImplementation(() => { throw new Error('Must reject before reading'); });
  await expect(target.importBackup(file)).rejects.toThrow(/safe restore memory budget/);
  expect(read).not.toHaveBeenCalled(); expect(target.exportBackup()).toBe(before);
  await target.importBackup(archive());
  expect(Object.keys(target.getSnapshot().state.media)).toHaveLength(3);
});

it('yields to cancellation while processing many small records', async () => {
  const target = store(); await target.load(); const before = target.exportBackup();
  const controller = new AbortController();
  const restoring = target.importBackup(archive(fixture(500)), controller.signal);
  setTimeout(() => controller.abort(), 0);
  await expect(restoring).rejects.toThrow(/canceled/);
  expect(target.exportBackup()).toBe(before);
});
