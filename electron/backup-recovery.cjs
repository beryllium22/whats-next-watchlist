'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { isAppOrigin } = require('./security.cjs');
const MAX_BYTES = 128 * 1024 ** 2;
const MAX_JSON_BYTES = 32 * 1024 ** 2;
const MAX_HEADER_BYTES = 8 * 1024 ** 2;
const KEEP = 7;
const AUTO = /^automatic-\d{4}-\d{2}-\d{2}T[\d-]+Z-[a-f0-9-]+\.(json|wnbackup)$/;

function assertSender(event) {
  if (!event?.senderFrame || event.senderFrame !== event.sender?.mainFrame || !isAppOrigin(event.senderFrame.url))
    throw new Error('Backup access is available only to the app main window.');
}
function payload(value) {
  if (!value || typeof value !== 'object' || Object.keys(value).some(k => !['bytes', 'extension', 'revision', 'automatic', 'purpose'].includes(k)) ||
      !['json', 'wnbackup'].includes(value.extension) || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
      typeof value.automatic !== 'boolean' || !(value.bytes instanceof Uint8Array) || !value.bytes.length || value.bytes.length > MAX_BYTES)
    throw new Error('Invalid or oversized backup request.');
  if (value.purpose !== undefined && value.purpose !== 'lists') throw new Error('Unsupported export purpose.');
  if (value.purpose === 'lists' && (value.automatic || value.extension !== 'json')) throw new Error('List files must be manually saved as JSON.');
  const bytes = Buffer.from(value.bytes.buffer, value.bytes.byteOffset, value.bytes.byteLength);
  if (value.extension === 'json' && bytes.length > MAX_JSON_BYTES) throw new Error('Use a large-library archive for this backup.');
  // Renderer validation is exhaustive. This independent boundary admits only library-shaped data.
  const newline = value.extension === 'wnbackup' ? bytes.subarray(0, MAX_HEADER_BYTES).indexOf(10) : -1;
  if (value.extension === 'wnbackup' && newline < 0) throw new Error('Invalid backup archive header.');
  const header = JSON.parse((newline < 0 ? bytes : bytes.subarray(0, newline)).toString('utf8'));
  if (value.purpose === 'lists') {
    if (!header || Object.keys(header).some(key => !['format', 'version', 'exportedAt', 'titles', 'lists'].includes(key)) ||
        header.format !== 'whats-next-lists' || header.version !== 1 || typeof header.exportedAt !== 'string' || header.exportedAt.length > 40 || !/^\d{4}-\d{2}-\d{2}T/.test(header.exportedAt) || !Number.isFinite(Date.parse(header.exportedAt)) ||
        !Array.isArray(header.titles) || header.titles.length > 20_000 || !Array.isArray(header.lists) || header.lists.length > 1_000)
      throw new Error('Only Whats Next lists files may be saved with this action.');
  } else if (![1, 2].includes(header?.version) || (value.extension === 'wnbackup'
    ? header.format !== 'whats-next-archive'
    : !header.media || !header.progress || !Array.isArray(header.playlists) || !Array.isArray(header.history)))
    throw new Error('Only Whats Next library backups may be saved.');
  return { ...value, bytes };
}
function normalDirectory(directory, io = fs) {
  const stat = io.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Backup location is not a normal directory.');
  return io.realpathSync.native(directory);
}
async function atomicWrite(filename, bytes, io = fs) {
  const directory = normalDirectory(path.dirname(filename), io);
  const target = path.join(directory, path.basename(filename));
  try { const stat = io.lstatSync(target); if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Backup destination is not a normal file.'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const temporary = path.join(directory, `.whats-next-${randomUUID()}.tmp`);
  let file;
  try {
    file = await io.promises.open(temporary, 'wx', 0o600);
    await file.writeFile(bytes); await file.sync(); await file.close(); file = undefined;
    await io.promises.rename(temporary, target);
  } finally {
    if (file) await file.close();
    try { await io.promises.unlink(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}
function createBackupRecovery({ directory, dialog, getWindow, io = fs, now = () => new Date() }) {
  let enabled = false;
  let lastSaved = null;
  let lastAutomatic = null;
  let error = null;
  let busy = false;
  let canonicalRoot;
  let settingsPath;
  function root() {
    if (!directory) throw new Error('Automatic backups require the Windows portable-folder app.');
    const actual = normalDirectory(directory, io);
    // Native realpath expands Windows short names and canonical casing. Pin that identity,
    // not the lexical spelling supplied by os.tmpdir or the executable path.
    if (canonicalRoot && actual !== canonicalRoot) throw new Error('Backup directory moved or became a link.');
    canonicalRoot ??= actual;
    settingsPath ??= path.join(canonicalRoot, 'backup-preferences.json');
    return canonicalRoot;
  }
  async function persist(overrides = {}) { await atomicWrite(settingsPath, Buffer.from(JSON.stringify({ enabled, lastSaved, lastAutomatic, ...overrides })), io); }
  if (directory) {
    try {
      root();
      const stat = io.lstatSync(settingsPath);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096) throw new Error('Invalid backup preferences.');
      const saved = JSON.parse(io.readFileSync(settingsPath, 'utf8'));
      enabled = saved.enabled === true;
      const receipt = (r) => r && typeof r.at === 'string' && Number.isFinite(Date.parse(r.at)) && Number.isSafeInteger(r.revision) && r.revision >= 0
        ? { at: r.at, revision: r.revision } : null;
      lastSaved = receipt(saved.lastSaved); lastAutomatic = receipt(saved.lastAutomatic);
    } catch (cause) { if (cause.code !== 'ENOENT') error = 'Backup preferences could not be read. Automatic backups are off.'; }
  }
  function status() { return { available: Boolean(directory), enabled, lastSaved, lastAutomatic, error, retention: KEEP }; }
  return {
    status,
    async configure(value) {
      if (!value || Object.keys(value).length !== 1 || typeof value.enabled !== 'boolean') throw new Error('Invalid backup preference.');
      if (busy) throw new Error('Another backup operation is in progress. Try again shortly.');
      root(); busy = true;
      try { await persist({ enabled: value.enabled }); enabled = value.enabled; error = null; return status(); }
      finally { busy = false; }
    },
    async save(input) {
      if (busy) throw new Error('Another backup is being saved. Try again shortly.');
      const data = payload(input);
      if (data.automatic && !enabled) throw new Error('Automatic backups are not enabled.');
      busy = true;
      try {
        let destination;
        if (data.automatic) {
          const base = root(); const folder = path.join(base, 'Automatic');
          try { io.mkdirSync(folder); } catch (cause) { if (cause.code !== 'EEXIST') throw cause; }
          const actualFolder = normalDirectory(folder, io);
          if (path.dirname(actualFolder) !== base) throw new Error('Automatic backup directory is not safe.');
          destination = path.join(actualFolder, `automatic-${now().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}.${data.extension}`);
        } else {
          const result = await dialog.showSaveDialog(getWindow(), {
            title: data.purpose === 'lists' ? 'Export your watchlists' : 'Export your Whats Next library',
            defaultPath: path.join(directory || '', `whats-next-${data.purpose === 'lists' ? 'lists' : 'backup'}-${now().toISOString().replace(/[:.]/g, '-')}.${data.extension}`),
            filters: [{ name: data.purpose === 'lists' ? 'Whats Next lists' : 'Whats Next backup', extensions: [data.extension] }],
          });
          if (result.canceled || !result.filePath) return { outcome: 'canceled', status: status() };
          destination = result.filePath;
          if (!destination.toLowerCase().endsWith(`.${data.extension}`)) throw new Error(`Choose a .${data.extension} filename.`);
        }
        await atomicWrite(destination, data.bytes, io);
        // Lists omit progress/history: never count them as full-library backups.
        if (data.purpose === 'lists') return { outcome: 'saved', status: status() };
        const receipt = { at: now().toISOString(), revision: data.revision };
        lastSaved = receipt; if (data.automatic) lastAutomatic = receipt;
        error = null;
        // A saved file remains valid even if receipt persistence or retention fails.
        if (directory) { try { root(); await persist(); } catch { error = 'Backup saved, but its receipt could not be stored.'; } }
        if (data.automatic) {
          try {
            const folder = path.dirname(destination);
            const files = io.readdirSync(folder).filter(name => AUTO.test(name)).map(name => ({ name, stat: io.lstatSync(path.join(folder, name)) }))
              .filter(item => item.stat.isFile() && !item.stat.isSymbolicLink() && path.join(folder, item.name) !== destination).sort((a, b) => b.name.localeCompare(a.name));
            for (const file of files.slice(KEEP - 1)) await io.promises.unlink(path.join(folder, file.name));
          } catch { error = 'Backup saved, but older copies could not be removed. Free space or check folder access.'; }
        }
        return { outcome: 'saved', status: status() };
      } catch (cause) { if (data.purpose !== 'lists') error = 'Backup failed. Your previous backups were kept. Check free space and folder access.'; throw cause; }
      finally { busy = false; }
    },
  };
}
module.exports = { createBackupRecovery, assertSender, payload, atomicWrite, MAX_BYTES, KEEP };
