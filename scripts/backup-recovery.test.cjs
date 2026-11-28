'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createBackupRecovery, assertSender, payload, atomicWrite, MAX_BYTES } = require('../electron/backup-recovery.cjs');
const json = Buffer.from(JSON.stringify({ version: 2, media: {}, progress: {}, playlists: [], history: [] }));
const data = (automatic = true, revision = 1) => ({ bytes: new Uint8Array(json), extension: 'json', revision, automatic });
function fixture(t, extras = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'whats-next-recovery-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return { directory, recovery: createBackupRecovery({ directory, dialog: { showSaveDialog: async () => ({ canceled: true }) }, getWindow: () => null, ...extras }) };
}
test('sender must be trusted main frame, never a remote/subframe', () => {
  const frame = { url: 'whatsnext://app/' };
  assert.doesNotThrow(() => assertSender({ senderFrame: frame, sender: { mainFrame: frame } }));
  assert.throws(() => assertSender({ senderFrame: { ...frame }, sender: { mainFrame: frame } }));
  frame.url = 'https://example.com'; assert.throws(() => assertSender({ senderFrame: frame, sender: { mainFrame: frame } }));
  assert.throws(() => assertSender(null));
});
test('backup payload rejects arbitrary types, paths, future schemas and oversized bytes', () => {
  for (const value of [{ ...data(), path: '../x' }, { ...data(), extension: 'exe' }, { ...data(), bytes: [] }, { ...data(), revision: NaN }, { ...data(), bytes: new Uint8Array(MAX_BYTES + 1) }, { ...data(), bytes: Buffer.from('{"version":999}') }]) assert.throws(() => payload(value));
  assert.throws(() => payload({ ...data(), bytes: new Uint8Array(32 * 1024 ** 2 + 1) }), /archive/);
  assert.throws(() => payload({ ...data(), extension: 'wnbackup', bytes: Buffer.from('{"version":2,"format":"wrong"}\n') }));
  assert.equal(payload({ ...data(), extension: 'wnbackup', bytes: Buffer.from('{"version":2,"format":"whats-next-archive"}\n["end",0]\n') }).extension, 'wnbackup');
});
test('canceled manual dialog writes nothing and creates no success receipt', async t => {
  const f = fixture(t); const result = await f.recovery.save(data(false));
  assert.equal(result.outcome, 'canceled'); assert.equal(result.status.lastSaved, null); assert.deepEqual(fs.readdirSync(f.directory), []);
});
test('manual saved receipt follows actual atomic file write and persists after restart', async t => {
  const f = fixture(t); const destination = path.join(f.directory, 'manual.json');
  const recovery = createBackupRecovery({ directory: f.directory, dialog: { showSaveDialog: async () => ({ canceled: false, filePath: destination }) }, getWindow: () => null });
  assert.equal((await recovery.save(data(false, 5))).outcome, 'saved');
  assert.deepEqual(fs.readFileSync(destination), json);
  const restarted = createBackupRecovery({ directory: f.directory, dialog: {}, getWindow: () => null });
  assert.equal(restarted.status().lastSaved.revision, 5); assert.equal(restarted.status().enabled, false);
});
test('automatic backups are opt-in, real files and bounded to seven including new file after clock rollback', async t => {
  let date = new Date('2030-01-01T00:00:00Z');
  const f = fixture(t, { now: () => date });
  await assert.rejects(f.recovery.save(data()), /not enabled/);
  await f.recovery.configure({ enabled: true });
  for (let i = 0; i < 9; i++) { date = new Date(date.getTime() + 1000); await f.recovery.save(data(true, i)); }
  let files = fs.readdirSync(path.join(f.directory, 'Automatic')); assert.equal(files.length, 7);
  date = new Date('2026-01-01T00:00:00Z'); await f.recovery.save(data(true, 99));
  files = fs.readdirSync(path.join(f.directory, 'Automatic')); assert.equal(files.length, 7); assert.ok(files.some(name => name.startsWith('automatic-2026')));
  for (const file of files) assert.deepEqual(fs.readFileSync(path.join(f.directory, 'Automatic', file)), json);
});
test('rename/full-disk failures preserve old destination and remove temporary files', async t => {
  const f = fixture(t); const target = path.join(f.directory, 'keep.json'); fs.writeFileSync(target, 'old');
  const failing = { ...fs, promises: { ...fs.promises, rename: async () => { throw Object.assign(new Error('Disk full'), { code: 'ENOSPC' }); } } };
  await assert.rejects(atomicWrite(target, json, failing), /Disk full/);
  assert.equal(fs.readFileSync(target, 'utf8'), 'old'); assert.deepEqual(fs.readdirSync(f.directory), ['keep.json']);
});
test('automatic write failure never prunes previous backups or records success', async t => {
  const f = fixture(t); await f.recovery.configure({ enabled: true }); await f.recovery.save(data());
  const before = fs.readdirSync(path.join(f.directory, 'Automatic'));
  const failing = { ...fs, promises: { ...fs.promises, open: async () => { throw Object.assign(new Error('No space'), { code: 'ENOSPC' }); } } };
  const recovery = createBackupRecovery({ directory: f.directory, dialog: {}, getWindow: () => null, io: failing });
  await assert.rejects(recovery.save(data(true, 2)), /No space/);
  assert.deepEqual(fs.readdirSync(path.join(f.directory, 'Automatic')), before); assert.equal(recovery.status().lastSaved.revision, 1);
});
test('linked directories and linked destinations fail closed', async t => {
  const f = fixture(t); const outside = path.join(f.directory, 'outside'); fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(f.directory, 'Automatic'), 'junction');
  await f.recovery.configure({ enabled: true }); await assert.rejects(f.recovery.save(data()), /normal directory/); assert.deepEqual(fs.readdirSync(outside), []);
  const target = path.join(f.directory, 'target.json'); fs.writeFileSync(target, 'old');
  const link = path.join(f.directory, 'linked.json'); fs.symlinkSync(target, link);
  await assert.rejects(atomicWrite(link, json), /normal file/); assert.equal(fs.readFileSync(target, 'utf8'), 'old');
});
test('retention failure reports warning but keeps newly saved backup and prior files', async t => {
  const f = fixture(t); await f.recovery.configure({ enabled: true });
  for (let i = 0; i < 7; i++) await f.recovery.save(data(true, i));
  const failing = { ...fs, promises: { ...fs.promises, unlink: async filename => {
    if (path.basename(filename).startsWith('automatic-')) throw new Error('Permission denied');
    return fs.promises.unlink(filename);
  } } };
  const recovery = createBackupRecovery({ directory: f.directory, dialog: {}, getWindow: () => null, io: failing });
  const result = await recovery.save(data(true, 20)); assert.equal(result.outcome, 'saved'); assert.match(result.status.error, /older copies/);
  assert.equal(fs.readdirSync(path.join(f.directory, 'Automatic')).length, 8);
});

test('preload exposes only fixed backup operations, never raw ipcRenderer or filesystem', async () => {
  const vm = require('node:vm');
  let api; const calls = [];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../electron/preload.cjs'), 'utf8'), {
    require: name => {
      assert.equal(name, 'electron');
      return { contextBridge: { exposeInMainWorld: (name, value) => { assert.equal(name, 'whatsNextBackups'); api = value; } },
        ipcRenderer: { invoke: async (...args) => { calls.push(args); return 'result'; } } };
    },
  });
  assert.deepEqual(Object.keys(api).sort(), ['configure', 'save', 'status']); assert.equal(Object.isFrozen(api), true);
  assert.equal(await api.status(), 'result'); await api.configure(true); await api.save(data());
  assert.deepEqual(calls.map(call => call[0]), ['backups:status', 'backups:configure', 'backups:save']);
  assert.equal(calls[1][1].enabled, true); assert.equal(Object.keys(calls[1][1]).length, 1);
});

test('failed preference write leaves automatic backups off', async t => {
  const f = fixture(t);
  const failing = { ...fs, promises: { ...fs.promises, open: async () => { throw new Error('Read-only folder'); } } };
  const recovery = createBackupRecovery({ directory: f.directory, dialog: {}, getWindow: () => null, io: failing });
  await assert.rejects(recovery.configure({ enabled: true }), /Read-only/);
  assert.equal(recovery.status().enabled, false); assert.equal(fs.existsSync(path.join(f.directory, 'backup-preferences.json')), false);
});
test('concurrent manual saves and preference changes cannot race an open native dialog', async t => {
  let release;
  const f = fixture(t, { dialog: { showSaveDialog: () => new Promise(resolve => { release = resolve; }) } });
  const save = f.recovery.save(data(false));
  await assert.rejects(f.recovery.save(data(false)), /Another backup/);
  await assert.rejects(f.recovery.configure({ enabled: true }), /Another backup/);
  release({ canceled: true }); await save;
  assert.equal(f.recovery.status().enabled, false); assert.equal(f.recovery.status().lastSaved, null);
});

test('native canonical root spelling accepts short-path aliases and persists receipts without relaxing redirection checks', async t => {
  const f = fixture(t);
  const canonical = fs.realpathSync.native(f.directory);
  const supplied = `${f.directory}-SHORT-SPELLING`;
  let redirect = false;
  const different = path.join(f.directory, 'redirected'); fs.mkdirSync(different);
  const map = filename => filename === supplied ? (redirect ? different : canonical) : filename;
  const native = filename => fs.realpathSync.native(map(filename));
  const io = { ...fs, lstatSync: filename => fs.lstatSync(map(filename)), realpathSync: Object.assign(filename => fs.realpathSync(map(filename)), { native }) };
  const options = { directory: supplied, dialog: {}, getWindow: () => null, io };
  const recovery = createBackupRecovery(options);
  await recovery.configure({ enabled: true });
  const saved = await recovery.save(data(true, 42));
  assert.equal(saved.outcome, 'saved');
  assert.equal(fs.readdirSync(path.join(canonical, 'Automatic')).length, 1);
  const restarted = createBackupRecovery(options);
  assert.equal(restarted.status().lastSaved.revision, 42);
  assert.equal(restarted.status().enabled, true);
  redirect = true;
  await assert.rejects(recovery.save(data(true, 43)), /moved or became a link/);
  await assert.rejects(recovery.configure({ enabled: false }), /moved or became a link/);
  assert.deepEqual(fs.readdirSync(different), []);
});

test('pending preference write does not expose uncommitted automatic enablement', async t => {
  const f = fixture(t);
  let release, entered;
  const gate = new Promise(resolve => { release = resolve; });
  const waiting = new Promise(resolve => { entered = resolve; });
  const io = { ...fs, promises: { ...fs.promises, rename: async (from, to) => { entered(); await gate; return fs.promises.rename(from, to); } } };
  const recovery = createBackupRecovery({ directory: f.directory, dialog: {}, getWindow: () => null, io });
  const configuring = recovery.configure({ enabled: true });
  await waiting;
  assert.equal(recovery.status().enabled, false);
  await assert.rejects(recovery.save(data()), /Another backup/);
  release(); await configuring;
  assert.equal(recovery.status().enabled, true);
});

test('lists purpose admits only bounded lists JSON and never automatic/archive/full-backup payloads', () => {
  const bytes = Buffer.from(JSON.stringify({ format: 'whats-next-lists', version: 1, exportedAt: '2026-11-02T00:00:00Z', titles: [], lists: [] }));
  const request = { ...data(false), bytes, purpose: 'lists' };
  assert.equal(payload(request).purpose, 'lists');
  for (const invalid of [{ ...request, automatic: true }, { ...request, extension: 'wnbackup' }, { ...request, bytes: json }, { ...request, purpose: undefined }, { ...request, purpose: 'arbitrary' }]) assert.throws(() => payload(invalid));
});
test('lists native chooser saves exact bytes without changing full-backup receipts or automatic preferences; cancel writes nothing', async t => {
  const f = fixture(t); await f.recovery.configure({ enabled: true }); await f.recovery.save(data(true, 9));
  const before = f.recovery.status(); const destination = path.join(f.directory, 'chosen-lists.json'); let options; let canceled = true;
  const recovery = createBackupRecovery({ directory: f.directory, getWindow: () => null, dialog: { showSaveDialog: async (_window, opts) => { options = opts; return { canceled, filePath: destination }; } } });
  const bytes = Buffer.from(JSON.stringify({ format: 'whats-next-lists', version: 1, exportedAt: '2026-11-02T00:00:00Z', titles: [], lists: [] }));
  const request = { ...data(false), bytes, purpose: 'lists' };
  const files = fs.readdirSync(f.directory);
  assert.equal((await recovery.save(request)).outcome, 'canceled'); assert.deepEqual(fs.readdirSync(f.directory), files);
  canceled = false; assert.equal((await recovery.save(request)).outcome, 'saved');
  assert.deepEqual(fs.readFileSync(destination), bytes); assert.equal(options.title, 'Export your watchlists');
  assert.match(options.defaultPath, /whats-next-lists/); assert.deepEqual(recovery.status(), before);
  const restarted = createBackupRecovery({ directory: f.directory, dialog: {}, getWindow: () => null }); assert.deepEqual(restarted.status(), before);
});
