'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const mainSource = fs.readFileSync(path.join(__dirname, '../electron/main.cjs'), 'utf8');
const securitySource = fs.readFileSync(path.join(__dirname, '../electron/security.cjs'), 'utf8');
const shortRoot = 'C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\bundle\\resources\\app.asar\\dist';
const nativeRoot = 'C:\\Users\\runneradmin\\AppData\\Local\\Temp\\bundle\\resources\\app.asar\\dist';

/** Exercise the actual main-process protocol code and security module with Windows path semantics. */
function fixture({ actualPath, failResolve = false, externalFails = false } = {}) {
  let handler;
  const calls = { native: 0, legacy: 0, fetched: [], external: [], errors: [] };
  const securityModule = { exports: {} };
  vm.runInNewContext(securitySource, {
    module: securityModule, URL,
    require: (name) => { assert.equal(name, 'node:path'); return path.win32; },
  });
  const legacy = () => { calls.legacy++; return shortRoot; };
  legacy.native = () => { calls.native++; return nativeRoot; };
  const entry = (name, type) => ({ name, isFile: () => type === 'file', isDirectory: () => type === 'directory' });
  const fakeFs = {
    realpathSync: legacy,
    readdirSync: (directory) => directory.endsWith('assets')
      ? [entry('app.js', 'file')]
      : [entry('index.html', 'file'), entry('assets', 'directory'), entry('link.json', 'symlink')],
    promises: { realpath: async (file) => {
      if (failResolve) throw new Error('Missing asset');
      return actualPath ?? file.replace(shortRoot, nativeRoot);
    } },
  };
  const fakeElectron = {
    ipcMain: { handle: () => {} },
    shell: { openExternal: async (url) => { calls.external.push(url); if (externalFails) throw new Error('blocked'); } },
    dialog: { showErrorBox: (...args) => calls.errors.push(args) },
    app: { getAppPath: () => path.win32.dirname(shortRoot), requestSingleInstanceLock: () => false, quit: () => {} },
    protocol: { registerSchemesAsPrivileged: () => {}, handle: (scheme, callback) => {
      assert.equal(scheme, 'whatsnext'); handler = callback;
    } },
    net: { fetch: async (url) => { calls.fetched.push(url); return new Response('packaged asset', { status: 200 }); } },
  };
  const context = {
    URL, Response, console, process: { platform: 'win32' },
    require: (name) => {
      if (name === 'electron') return fakeElectron;
      if (name === 'node:fs') return fakeFs;
      if (name === 'node:path') return path.win32;
      if (name === 'node:url') return { pathToFileURL: (file) => new URL(`file:///${file.replace(/\\/g, '/')}`) };
      if (name === './portable-data.cjs') return { configurePortableData: () => null };
      if (name === './backup-download.cjs') return require('../electron/backup-download.cjs');
      if (name === './backup-recovery.cjs') return require('../electron/backup-recovery.cjs');
      if (name === './security.cjs') return securityModule.exports;
      if (name === './watch-site-opener.cjs') return { createWatchSiteOpener: () => () => {} };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  };
  vm.runInNewContext(mainSource, context);
  context.configureProtocol();
  assert.equal(typeof handler, 'function');
  return { openSource: context.openSource, request: (url = 'whatsnext://app/', method = 'GET') => handler({ url, method }), calls };
}

test('native canonical roots serve Windows short-path installs without a false 403', async () => {
  const { request, calls } = fixture();
  const response = await request();
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'packaged asset');
  assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.match(response.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(calls.native, 1);
  assert.equal(calls.legacy, 0);
  assert.match(calls.fetched[0], /Users\/runneradmin\//);
});

test('realpath escapes and neighboring directories still fail closed', async () => {
  for (const actualPath of [
    'C:\\outside\\secret.json',
    `${nativeRoot}-other\\index.html`,
    'D:\\other-drive\\index.html',
    nativeRoot,
  ]) {
    const { request, calls } = fixture({ actualPath });
    assert.equal((await request()).status, 403, actualPath);
    assert.equal(calls.fetched.length, 0);
  }
});

test('unknown inventory entries, symlinks, traversal and foreign origins are not served', async () => {
  const { request, calls } = fixture();
  for (const url of [
    'whatsnext://app/missing.json', 'whatsnext://app/link.json',
    'whatsnext://app/../secret.json', 'whatsnext://app/%2e%2e/secret.json',
    'whatsnext://app/..%5csecret.json', 'whatsnext://other/index.html',
    'file:///C:/secret.json',
  ]) assert.equal((await request(url)).status, 404, url);
  assert.equal(calls.fetched.length, 0);
});

test('only GET and HEAD are supported; HEAD has security headers without a body', async () => {
  const { request, calls } = fixture();
  assert.equal((await request('whatsnext://app/', 'POST')).status, 405);
  assert.equal(calls.fetched.length, 0);
  const response = await request('whatsnext://app/', 'HEAD');
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '');
  assert.match(response.headers.get('content-security-policy'), /frame-src 'none'/);
});

test('missing canonical assets never fall back to an unchecked path', async () => {
  const { request, calls } = fixture({ failResolve: true });
  assert.equal((await request()).status, 404);
  assert.equal(calls.fetched.length, 0);
});

test('packaged nested JavaScript assets retain their exact MIME and confinement', async () => {
  const { request } = fixture();
  const response = await request('whatsnext://app/assets/app.js');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.equal(response.headers.get('cache-control'), 'no-cache');
});


test('source links surface an OS browser rejection without opening unapproved URLs', async () => {
  const { openSource, calls } = fixture({ externalFails: true });
  openSource('https://example.invalid/');
  assert.equal(calls.external.length, 0);
  openSource('https://github.com/beryllium22/whats-next-watchlist');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls.external, ['https://github.com/beryllium22/whats-next-watchlist']);
  assert.equal(calls.errors.length, 1);
  assert.equal(calls.errors[0][0], 'Could not open link');
});
