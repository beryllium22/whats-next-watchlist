/** Lossless, streaming conversion of an old JSON backup. Never overwrites the source/destination.
 * Usage: node scripts/convert-legacy-backup.mjs old-backup.json restored.wnbackup
 * Structural conversion only: the application performs complete record/reference validation.
 */
import { createReadStream } from 'node:fs';
import { open, stat, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ARCHIVE_FORMAT, ARCHIVE_LIMITS, ARCHIVE_SECTIONS, MAX_ARCHIVE_BYTES, MAX_RECORD_BYTES } from '../src/core/archive-format.mjs';

// Only the known outer envelope is parsed incrementally. Individual bounded values use JSON.parse.
// No regex is used to split JSON values; quotes, escapes, nesting and arbitrary property order work.
class Reader {
  constructor(file) {
    this.stream = createReadStream(file, { highWaterMark: 64 * 1024 });
    this.iterator = this.stream[Symbol.asyncIterator]();
    this.decoder = new TextDecoder('utf-8', { fatal: true });
    this.buffer = ''; this.position = 0; this.done = false; this.bytes = 0;
  }
  async fill() {
    while (this.position === this.buffer.length && !this.done) {
      const chunk = await this.iterator.next();
      this.done = chunk.done === true;
      if (chunk.value) this.bytes += chunk.value.byteLength;
      if (this.bytes > MAX_ARCHIVE_BYTES) throw new Error('Source exceeds the supported archive limit.');
      this.buffer = this.done ? this.decoder.decode() : this.decoder.decode(chunk.value, { stream: true });
      this.position = 0;
    }
  }
  async peek() { await this.fill(); return this.buffer[this.position]; }
  async whitespace() {
    for (;;) {
      await this.fill();
      while (this.position < this.buffer.length && /[ \t\r\n]/.test(this.buffer[this.position])) this.position++;
      if (this.position < this.buffer.length || this.done) return;
    }
  }
  async expect(character) {
    await this.whitespace();
    if (await this.peek() !== character) throw new Error(`Invalid JSON envelope: expected ${character}.`);
    this.position++;
  }
  async value() {
    await this.whitespace();
    const first = await this.peek();
    if (first === undefined) throw new Error('Unexpected end of JSON.');
    const primitive = first !== '"' && first !== '{' && first !== '[';
    const parts = []; let length = 0; let depth = 0; let quoted = false; let escaped = false;
    const finish = () => {
      const text = parts.join('');
      if (Buffer.byteLength(text) > MAX_RECORD_BYTES) throw new Error('A JSON record exceeds 8 MiB.');
      return JSON.parse(text);
    };
    for (;;) {
      await this.fill();
      const start = this.position;
      if (start === this.buffer.length && this.done) {
        if (!primitive) throw new Error('Truncated JSON value.');
        return finish();
      }
      let complete = false;
      for (; this.position < this.buffer.length; this.position++) {
        const character = this.buffer[this.position];
        if (primitive && /[,}\] \t\r\n]/.test(character)) { complete = true; break; }
        if (quoted) {
          if (escaped) escaped = false;
          else if (character === '\\') escaped = true;
          else if (character === '"') { quoted = false; if (depth === 0) { this.position++; complete = true; break; } }
        } else if (character === '"') quoted = true;
        else if (character === '{' || character === '[') {
          if (++depth > 64) throw new Error('Excessively nested JSON record.');
        } else if (character === '}' || character === ']') {
          if (--depth === 0) { this.position++; complete = true; break; }
        }
      }
      const part = this.buffer.slice(start, this.position);
      length += part.length;
      if (length > MAX_RECORD_BYTES) throw new Error('A JSON record exceeds 8 MiB.');
      parts.push(part);
      if (complete) return finish();
    }
  }
  async object(visitor) {
    await this.expect('{'); await this.whitespace();
    const keys = new Set();
    if (await this.peek() === '}') { this.position++; return; }
    for (;;) {
      const key = await this.value();
      if (typeof key !== 'string' || keys.has(key)) throw new Error('Invalid or duplicate JSON property.');
      keys.add(key); await this.expect(':'); await visitor(key);
      await this.whitespace(); const separator = await this.peek(); this.position++;
      if (separator === '}') return;
      if (separator !== ',') throw new Error('Invalid JSON object separator.');
    }
  }
  async array(visitor) {
    await this.expect('['); await this.whitespace();
    if (await this.peek() === ']') { this.position++; return; }
    for (;;) {
      await visitor(await this.value());
      await this.whitespace(); const separator = await this.peek(); this.position++;
      if (separator === ']') return;
      if (separator !== ',') throw new Error('Invalid JSON array separator.');
    }
  }
}

export async function convertLegacyBackup(source, destination) {
  if (path.resolve(source) === path.resolve(destination)) throw new Error('Choose a new output file; never overwrite the source.');
  const original = await stat(source);
  if (!original.isFile() || original.size > MAX_ARCHIVE_BYTES) throw new Error('Source is not a supported backup file.');
  const directory = await mkdtemp(path.join(os.tmpdir(), 'whats-next-convert-'));
  const reader = new Reader(source);
  const handles = new Map(); const counts = Object.fromEntries(ARCHIVE_SECTIONS.map((key) => [key, 0]));
  const root = {}; let preferredSiteId = null; let output; let outputCreated = false;
  let totalBytes = 0;
  const record = async (section, values) => {
    if (++counts[section] > ARCHIVE_LIMITS[section]) throw new Error(`Too many ${section} records.`);
    const line = JSON.stringify([section, ...values]) + '\n';
    const bytes = Buffer.byteLength(line); totalBytes += bytes;
    if (bytes > MAX_RECORD_BYTES || totalBytes > MAX_ARCHIVE_BYTES) throw new Error('Archive exceeds supported record/size limits.');
    if (!handles.has(section)) handles.set(section, await open(path.join(directory, section), 'wx'));
    await handles.get(section).writeFile(line);
  };
  try {
    await reader.object(async (key) => {
      if (['media', 'progress', 'aliases', 'achievements', 'episodeTracking'].includes(key)) {
        root[key] = true;
        await reader.object(async (id) => record(key, [id, await reader.value()]));
      } else if (key === 'playlists' || key === 'history' || key === 'savedFilters') {
        root[key] = true; await reader.array(async (value) => record(key, [value]));
      } else if (key === 'watchSites') {
        const fields = new Set();
        await reader.object(async (field) => {
          fields.add(field);
          if (field === 'preferredSiteId') preferredSiteId = await reader.value();
          else if (field === 'sites' || field === 'links') await reader.array(async (value) => record(field, [value]));
          else throw new Error('Unsupported watchSites field; conversion stopped without discarding it.');
        });
        if (fields.size !== 3) throw new Error('Incomplete watchSites object.');
      } else if (['version', 'revision', 'settings'].includes(key)) root[key] = await reader.value();
      else throw new Error(`Unsupported library field ${key}; conversion stopped without discarding it.`);
    });
    await reader.whitespace();
    if (await reader.peek() !== undefined) throw new Error('Unexpected content after the JSON library.');
    if ((root.version !== 1 && root.version !== 2) || !Number.isSafeInteger(root.revision) || root.revision < 0 || !root.settings ||
      ['media', 'progress', 'aliases', 'achievements', 'playlists', 'history'].some((key) => !root[key])) throw new Error('Incomplete or unsupported legacy library.');
    if (root.version === 1 && (root.episodeTracking || root.savedFilters)) throw new Error('Version 1 cannot contain version 2 collections.');
    if (root.version === 1) { delete counts.episodeTracking; delete counts.savedFilters; }
    const unchanged = await stat(source);
    if (unchanged.size !== original.size || unchanged.mtimeMs !== original.mtimeMs) throw new Error('Source changed during conversion; retry with an unchanged copy.');
    for (const handle of handles.values()) await handle.close(); handles.clear();
    const header = JSON.stringify({ format: ARCHIVE_FORMAT, version: root.version, revision: root.revision,
      settings: root.settings, preferredSiteId, counts }) + '\n';
    const footer = JSON.stringify(['end', Object.values(counts).reduce((a, b) => a + b, 0)]) + '\n';
    if (totalBytes + Buffer.byteLength(header) + Buffer.byteLength(footer) > MAX_ARCHIVE_BYTES) throw new Error('Archive exceeds supported size.');
    output = await open(destination, 'wx'); outputCreated = true;
    await output.writeFile(header);
    for (const section of ARCHIVE_SECTIONS) {
      if (!counts[section]) continue;
      for await (const chunk of createReadStream(path.join(directory, section))) await output.writeFile(chunk);
    }
    await output.writeFile(footer);
    await output.sync();
    return counts;
  } catch (error) {
    if (output) { await output.close(); output = undefined; }
    if (outputCreated) await rm(destination, { force: true });
    throw error;
  } finally {
    reader.stream.destroy();
    if (output) await output.close();
    for (const handle of handles.values()) await handle.close().catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.length !== 4) { console.error('Usage: node scripts/convert-legacy-backup.mjs old-backup.json restored.wnbackup'); process.exitCode = 1; }
  else { try { const counts = await convertLegacyBackup(process.argv[2], process.argv[3]); console.log(`Converted without modifying the source: ${JSON.stringify(counts)}. Import the .wnbackup file in Whats Next for full validation.`); }
    catch (error) { console.error(error.message); process.exitCode = 1; } }
}
