'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const { backupDownloadOptions } = require('../electron/backup-download.cjs');
const contents = { getURL: () => 'whatsnext://app/' };
const item = (mime, filename, url = 'blob:whatsnext://app/local-backup-id') => ({
  getMimeType: () => mime, getFilename: () => filename, getURL: () => url,
});

test('JSON and large archives default to the portable Backups directory', () => {
  for (const [mime, ext] of [['application/json', 'json'], ['application/x-whats-next-backup', 'wnbackup']]) {
    const result = backupDownloadOptions(item(mime, `watch-history.${ext}`), contents, 'Data/Backups');
    assert.equal(result.defaultPath, path.join('Data/Backups', `watch-history.${ext}`));
    assert.deepEqual(result.filters[0].extensions, [ext]);
  }
});

test('remote downloads, foreign windows, executable MIME and extension mismatches remain blocked', () => {
  assert.equal(backupDownloadOptions(item('application/json', 'ok.json', 'https://example.com/file.json'), contents), null);
  assert.equal(backupDownloadOptions(item('application/json', 'ok.json'), { getURL: () => 'https://example.com' }), null);
  assert.equal(backupDownloadOptions(item('application/json', 'ok.json'), null), null);
  for (const [mime, name] of [['application/octet-stream', 'x.exe'], ['application/json', 'x.exe'], ['application/x-whats-next-backup', 'x.json'], ['__proto__', 'x.wnbackup']])
    assert.equal(backupDownloadOptions(item(mime, name), contents), null);
});

test('backup filenames cannot escape the folder or inject alternate Windows streams', () => {
  for (const name of ['../secret.json', '..\\secret.json', 'C:\\secret.json', 'x:secret.json', 'x\0.json', 'x?.json', ''])
    assert.equal(backupDownloadOptions(item('application/json', name), contents, 'Data/Backups'), null);
});
