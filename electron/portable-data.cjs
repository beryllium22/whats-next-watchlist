'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

/** Configure before app readiness, the instance lock, or any Chromium session is created. */
function configurePortableData(app, { platform = process.platform, env = process.env, io = fs } = {}) {
  if (!app.isPackaged || platform !== 'win32') return null;
  const root = io.realpathSync.native(path.dirname(app.getPath('exe')));
  const data = path.join(root, 'Data');
  const paths = {
    root, data,
    profile: path.join(data, 'Profile'),
    cache: path.join(data, 'Cache'),
    temp: path.join(data, 'Temp'),
    logs: path.join(data, 'Logs'),
    crashes: path.join(data, 'Crashes'),
    backups: path.join(data, 'Backups'),
  };
  // Never fall back to AppData. Existing files, symlinks/junctions and read-only paths fail closed.
  for (const directory of Object.values(paths).slice(1)) {
    try { io.mkdirSync(directory); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    const stat = io.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Not a normal data directory: ${directory}`);
    const relative = path.relative(root, io.realpathSync.native(directory));
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative))
      throw new Error(`Data directory is outside the app folder: ${directory}`);
    const probe = path.join(directory, `.write-check-${randomUUID()}`);
    let fd;
    try {
      fd = io.openSync(probe, 'wx', 0o600);
      io.writeSync(fd, 'portable-folder-check');
    } finally {
      if (fd !== undefined) { io.closeSync(fd); io.unlinkSync(probe); }
    }
  }
  app.setPath('userData', paths.profile);
  // IndexedDB and other session storage must travel with the library, not the old user profile.
  app.setPath('sessionData', paths.profile);
  app.setPath('temp', paths.temp);
  app.setPath('crashDumps', paths.crashes);
  app.setAppLogsPath(paths.logs);
  app.commandLine.appendSwitch('disk-cache-dir', paths.cache);
  app.commandLine.appendSwitch('log-file', path.join(paths.logs, 'chromium.log'));
  env.TEMP = paths.temp;
  env.TMP = paths.temp;
  env.TMPDIR = paths.temp;
  return Object.freeze(paths);
}

module.exports = { configurePortableData };
