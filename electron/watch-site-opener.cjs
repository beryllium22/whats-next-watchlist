'use strict';

/** Native confirmation is independent of renderer state and is never restored from a backup. */
function createWatchSiteOpener({ dialog, shell, isAppOrigin }) {
  const approvedOrigins = new Set();
  let pending = false;
  return async function openWatchSite(address, owner) {
    if (pending || !owner || owner.isDestroyed() || !isAppOrigin(owner.webContents.getURL())) return;
    if (typeof address !== 'string' || !/^https?:\/\//i.test(address)) return;
    let url;
    try {
      const { normalizeWatchUrl } = await import('./watch-url.mjs');
      url = normalizeWatchUrl(address);
    } catch { return; }
    // Recheck after the asynchronous module import so simultaneous clicks cannot stack prompts.
    if (pending || owner.isDestroyed() || !isAppOrigin(owner.webContents.getURL())) return;
    pending = true;
    try {
      const parsed = new URL(url);
      let remember = false;
      if (!approvedOrigins.has(parsed.origin)) {
        const result = await dialog.showMessageBox(owner, {
          type: 'question',
          title: 'Open watch site',
          message: `Open ${parsed.host} in your browser?`,
          detail: `${url}\n\nThis is your saved link, not a verified streaming source.${parsed.protocol === 'http:' ? '\nThis address uses unencrypted HTTP.' : ''}`,
          buttons: ['Cancel', 'Open site'],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
          checkboxLabel: 'Allow this site until I close Whats Next',
          checkboxChecked: false,
        });
        if (result.response !== 1) return;
        remember = result.checkboxChecked;
      }
      if (owner.isDestroyed() || !isAppOrigin(owner.webContents.getURL())) return;
      await shell.openExternal(url);
      if (remember) {
        if (approvedOrigins.size >= 100) approvedOrigins.delete(approvedOrigins.values().next().value);
        approvedOrigins.add(parsed.origin);
      }
    } catch {
      if (!owner.isDestroyed()) dialog.showErrorBox('Could not open watch site', 'Your browser could not open this address. Check the saved link and try again.');
    } finally { pending = false; }
  };
}
module.exports = { createWatchSiteOpener };
