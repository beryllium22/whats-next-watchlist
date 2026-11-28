'use strict';

const path = require('node:path');
const { isAppOrigin } = require('./security.cjs');

/** Only renderer-generated library backups may leave the sandbox as downloads. */
function backupDownloadOptions(item, contents, backupDirectory) {
  if (!contents || !isAppOrigin(contents.getURL()) || !item.getURL().startsWith('blob:whatsnext://app/')) return null;
  const formats = { 'application/json': 'json', 'application/x-whats-next-backup': 'wnbackup' };
  if (!Object.hasOwn(formats, item.getMimeType())) return null;
  const extension = formats[item.getMimeType()];
  if (!extension) return null;
  const filename = item.getFilename();
  if (!filename || /[\\/\u0000-\u001f<>:"|?*]/.test(filename) || !filename.endsWith(`.${extension}`)) return null;
  return {
    title: 'Export your Whats Next library',
    ...(backupDirectory ? { defaultPath: path.join(backupDirectory, filename) } : {}),
    filters: [{ name: 'Whats Next backup', extensions: [extension] }],
  };
}

module.exports = { backupDownloadOptions };
