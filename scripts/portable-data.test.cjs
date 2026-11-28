'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { configurePortableData } = require('../electron/portable-data.cjs');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whats-next-folder-unit-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const calls = [], env = {};
  const app = { isPackaged: true, getPath: (key) => { assert.equal(key, 'exe'); return path.join(root, 'Whats Next.exe'); },
    setPath: (key, value) => calls.push([key, value]), setAppLogsPath: (value) => calls.push(['logs', value]),
    commandLine: { appendSwitch: (key, value) => calls.push([key, value]) } };
  return { root, calls, env, app, run: (io = fs) => configurePortableData(app, { platform: 'win32', env, io }) };
}

test('every configured write path and child-process temp stays beside the executable', (t) => {
  const f = fixture(t), p = f.run();
  assert.equal(p.data, path.join(fs.realpathSync.native(f.root), 'Data'));
  assert.deepEqual(f.calls.map(([key]) => key), ['userData', 'sessionData', 'temp', 'crashDumps', 'logs', 'disk-cache-dir', 'log-file']);
  for (const [, value] of f.calls) assert.ok(value.startsWith(p.data + path.sep), value);
  assert.equal(f.calls[0][1], f.calls[1][1]);
  assert.deepEqual(f.env, { TEMP: p.temp, TMP: p.temp, TMPDIR: p.temp });
  for (const value of Object.values(p).slice(2)) assert.equal(fs.readdirSync(value).length, 0, 'No write probe is left behind');
});

test('existing portable data is preserved across initialization and relocation', (t) => {
  const f = fixture(t), p = f.run();
  fs.writeFileSync(path.join(p.profile, 'library-test'), 'keep my history');
  f.run();
  assert.equal(fs.readFileSync(path.join(p.profile, 'library-test'), 'utf8'), 'keep my history');
  const moved = path.join(f.root, 'Moved Ω folder'); fs.mkdirSync(moved);
  fs.renameSync(p.data, path.join(moved, 'Data'));
  f.app.getPath = () => path.join(moved, 'Renamed app.exe');
  const relocated = f.run();
  assert.equal(fs.readFileSync(path.join(relocated.profile, 'library-test'), 'utf8'), 'keep my history');
  assert.equal(relocated.data, path.join(fs.realpathSync.native(moved), 'Data'));
});

test('a conflicting Data file fails before changing any Electron path; no AppData fallback', (t) => {
  const f = fixture(t); fs.writeFileSync(path.join(f.root, 'Data'), 'unrelated file');
  assert.throws(() => f.run(), /normal data directory/);
  assert.equal(f.calls.length, 0); assert.deepEqual(f.env, {});
  assert.equal(fs.readFileSync(path.join(f.root, 'Data'), 'utf8'), 'unrelated file');
});

test('unwritable storage fails before changing paths and leaves saved content intact', (t) => {
  const f = fixture(t), p = f.run(); fs.writeFileSync(path.join(p.profile, 'library-test'), 'keep');
  f.calls.length = 0;
  const io = { ...fs, openSync: () => { const error = new Error('Read-only media'); error.code = 'EACCES'; throw error; } };
  assert.throws(() => f.run(io), /Read-only/);
  assert.equal(f.calls.length, 0);
  assert.equal(fs.readFileSync(path.join(p.profile, 'library-test'), 'utf8'), 'keep');
});

test('Data and Profile junctions or symlinks cannot redirect library writes', (t) => {
  for (const name of ['Data', path.join('Data', 'Profile')]) {
    const f = fixture(t), outside = path.join(f.root, 'Elsewhere'); fs.mkdirSync(outside);
    if (name !== 'Data') fs.mkdirSync(path.join(f.root, 'Data'));
    fs.symlinkSync(outside, path.join(f.root, name), 'junction');
    assert.throws(() => f.run(), /normal data directory/);
    assert.equal(f.calls.length, 0); assert.deepEqual(fs.readdirSync(outside), []);
  }
});

test('development and other OS targets keep their explicitly separate existing behavior', (t) => {
  const f = fixture(t); f.app.isPackaged = false;
  assert.equal(f.run(), null);
  f.app.isPackaged = true;
  assert.equal(configurePortableData(f.app, { platform: 'linux', env: f.env }), null);
  assert.equal(f.calls.length, 0); assert.deepEqual(fs.readdirSync(f.root), []);
});

test('portable configuration is invoked before instance locking and app readiness', () => {
  const source = fs.readFileSync(path.join(__dirname, '../electron/main.cjs'), 'utf8');
  const configured = source.indexOf('portablePaths = configurePortableData(app)');
  assert.ok(configured > 0);
  assert.ok(configured < source.indexOf('app.requestSingleInstanceLock('));
  assert.ok(configured < source.indexOf('.whenReady()'));
  assert.match(source, /app\.exit\(1\)/);
});


// Shutdown/relocation synchronization for the ephemeral Windows smoke harness.
const { EventEmitter } = require('node:events');
const child = () => Object.assign(new EventEmitter(), { pid: 42, exitCode: null, signalCode: null });
test('waits for actual process exit and removes its listener', async () => {
  const { waitForProcessExit } = await import('./windows-smoke-lifecycle.mjs');
  const process = child(); let done = false;
  const waiting = waitForProcessExit(process).then(() => { done = true; });
  await Promise.resolve(); assert.equal(done, false);
  process.exitCode = 0; process.emit('exit', 0, null);
  await waiting; assert.equal(done, true); assert.equal(process.listenerCount('exit'), 0);
});
test('accepts an already exited process without waiting', async () => {
  const { waitForProcessExit } = await import('./windows-smoke-lifecycle.mjs');
  const process = child(); process.exitCode = 0;
  await waitForProcessExit(process); assert.equal(process.listenerCount('exit'), 0);
});
test('a process that does not quit fails without being killed', async () => {
  const { waitForProcessExit } = await import('./windows-smoke-lifecycle.mjs');
  const process = child(); process.kill = () => assert.fail('Must never kill the app');
  await assert.rejects(waitForProcessExit(process, 1), /did not exit/);
  assert.equal(process.listenerCount('exit'), 0);
});
test('operation deadlines preserve results and errors and reject stalled evaluations', async () => {
  const { withDeadline } = await import('./windows-smoke-lifecycle.mjs');
  assert.equal(await withDeadline(() => 42, 'evaluation', 20), 42);
  const error = new Error('Original evaluation error');
  await assert.rejects(withDeadline(() => { throw error; }, 'evaluation', 20), (actual) => actual === error);
  await assert.rejects(withDeadline(() => Promise.reject(error), 'evaluation', 20), (actual) => actual === error);
  await assert.rejects(withDeadline(() => new Promise(() => {}), 'stalled evaluation', 5), /stalled evaluation did not finish/);
});
test('a late rejection after the deadline remains handled and cannot become success', async () => {
  const { withDeadline } = await import('./windows-smoke-lifecycle.mjs');
  let rejectOperation;
  await assert.rejects(withDeadline(() => new Promise((_, reject) => { rejectOperation = reject; }), 'late operation', 5), /did not finish/);
  rejectOperation(new Error('Late operation failure'));
  await new Promise(resolve => setImmediate(resolve));
});
test('shutdown requires both the close response and the actual process exit', async () => {
  const { closeElectronApp } = await import('./windows-smoke-lifecycle.mjs');
  const process = child(); let releaseClose, finished = false;
  const app = { process: () => process, close: () => new Promise(resolve => { releaseClose = resolve; }) };
  const closing = closeElectronApp(app, 500).then(() => { finished = true; });
  await Promise.resolve();
  process.exitCode = 0; process.emit('exit', 0, null);
  await Promise.resolve(); assert.equal(finished, false);
  releaseClose(); await closing; assert.equal(finished, true);
  assert.equal(process.listenerCount('exit'), 0);
});
test('hung close fails even if the process exits; a live process still blocks relocation', async () => {
  const { closeElectronApp } = await import('./windows-smoke-lifecycle.mjs');
  for (const exited of [true, false]) {
    const process = child(); process.kill = () => assert.fail('Must never force-kill');
    if (exited) process.exitCode = 0;
    const app = { process: () => process, close: () => exited ? new Promise(() => {}) : Promise.resolve() };
    let relocated = false;
    await assert.rejects(async () => { await closeElectronApp(app, 5); relocated = true; }, /did not (finish|exit)/);
    assert.equal(relocated, false); assert.equal(process.listenerCount('exit'), 0);
  }
});
test('failure evidence is persisted before a stalled screenshot or failing cleanup', async () => {
  const { withDeadline } = await import('./windows-smoke-lifecycle.mjs');
  const source = fs.readFileSync(path.join(__dirname, 'portable-folder-windows-smoke.mjs'), 'utf8');
  const tail = source.slice(source.lastIndexOf('} catch (error) {\n  report.status ='));
  assert.ok(tail.startsWith('} catch (error) {'));
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const run = new AsyncFunction('report', 'process', 'page', 'saveReport', 'console', 'path', 'output', 'withDeadline', 'closeApp',
    "try { throw new Error('Original smoke failure'); " + tail);
  const report = { status: 'running', phase: 'Restore backup', checks: ['Old app export'] }, process = {};
  const saved = [];
  await run(report, process, { isClosed: () => false, screenshot: () => {
    assert.equal(saved[0].status, 'failed'); assert.match(saved[0].error, /Original smoke failure/);
    return new Promise(() => {});
  } }, () => saved.push(structuredClone(report)), { error() {}, log() {} }, path, 'unused',
  (operation, label) => withDeadline(operation, label, 5), async () => { throw new Error('Cleanup failed'); });
  assert.equal(process.exitCode, 1); assert.equal(report.status, 'failed');
  assert.equal(report.failedPhase, 'Restore backup'); assert.match(report.error, /Original smoke failure/);
  assert.match(report.screenshotError, /Failure screenshot did not finish/); assert.match(report.cleanupError, /Cleanup failed/);
  assert.deepEqual(saved.at(-1), report);
});
test('cleanup failure turns an otherwise successful scenario into a failed report', async () => {
  const source = fs.readFileSync(path.join(__dirname, 'portable-folder-windows-smoke.mjs'), 'utf8');
  const tail = source.slice(source.lastIndexOf('} finally {'));
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const run = new AsyncFunction('report', 'process', 'saveReport', 'closeApp', 'console',
    "try { report.status = 'passed'; " + tail);
  const report = {}, process = {}, saved = [];
  await run(report, process, () => saved.push(structuredClone(report)), async () => { throw new Error('Shutdown stalled'); }, { log() {} });
  assert.equal(process.exitCode, 1); assert.equal(report.status, 'failed');
  assert.match(report.cleanupError, /Shutdown stalled/); assert.deepEqual(saved.at(-1), report);
});
test('native launch waits for initial app navigation and visible UI before testing reload', async () => {
  const { withDeadline } = await import('./windows-smoke-lifecycle.mjs');
  const source = fs.readFileSync(path.join(__dirname, 'portable-folder-windows-smoke.mjs'), 'utf8');
  const launch = source.slice(source.indexOf('async function launch('), source.indexOf('async function closeApp('));
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const run = new AsyncFunction('electron', 'expect', 'assert', 'withDeadline', 'phase', 'report', 'workspace',
    `let app, page; ${launch}\nawait launch('fixture.exe');`);
  for (const failure of [null, 'load', 'ready', 'reload', 'postreload']) {
    const calls = []; let loaded = false, visible = false;
    const page = {
      setDefaultTimeout() {}, on() {}, url: () => 'whatsnext://app/index.html',
      waitForURL: async (url, options) => {
        calls.push('initial load'); assert.equal(url, 'whatsnext://app/**'); assert.equal(options.waitUntil, 'load');
        await new Promise(resolve => setImmediate(resolve));
        if (failure === 'load') throw new Error('Initial load failed'); loaded = true;
      },
      getByRole: (role, options) => {
        assert.equal(role, 'searchbox');
        assert.equal(options.name, 'Search catalog');
        return {};
      },
      reload: async () => {
        assert.equal(loaded, true, 'Do not abort the pending initial loadURL');
        assert.equal(visible, true, 'Initial app UI must be usable before reload'); calls.push('reload');
        if (failure === 'reload') throw new Error('Reload failed');
      },
    };
    const app = { firstWindow: async () => { calls.push('first window'); return page; }, context: () => ({ route: async () => {} }) };
    const expected = () => ({ toBeVisible: async () => {
      assert.equal(loaded, true); calls.push('visible');
      await new Promise(resolve => setImmediate(resolve));
      if (failure === 'ready') throw new Error('Initial UI unavailable');
      if (failure === 'postreload' && calls.includes('reload')) throw new Error('Reloaded UI unavailable'); visible = true;
    } });
    const execute = () => run({ launch: async () => app }, expected, assert, withDeadline, () => {}, { pageErrors: [] }, 'unused');
    if (failure) { await assert.rejects(execute, /Initial|Reload/); assert.equal(calls.includes('reload'), !['load', 'ready'].includes(failure)); }
    else { await execute(); assert.deepEqual(calls, ['first window', 'initial load', 'visible', 'reload', 'visible']); }
  }
});
function clock() {
  let time = 0;
  return { now: () => time, sleep: async (ms) => { time += ms; } };
}
test('retries transient handle failures but still performs the real rename', async () => {
  const { renameAfterExit } = await import('./windows-smoke-lifecycle.mjs');
  let calls = 0;
  const result = await renameAfterExit('old', 'new', {
    ...clock(), renameFile: async (from, to) => {
      assert.equal(from, 'old'); assert.equal(to, 'new');
      if (++calls < 3) throw Object.assign(new Error('Locked'), { code: calls === 1 ? 'EPERM' : 'EBUSY' });
    },
  });
  assert.deepEqual(result, { attempts: 3, elapsedMs: 400 });
});
test('persistent lock fails at the deadline with the original error', async () => {
  const { renameAfterExit } = await import('./windows-smoke-lifecycle.mjs');
  let calls = 0; const error = Object.assign(new Error('Locked'), { code: 'EPERM' });
  await assert.rejects(renameAfterExit('old', 'new', {
    ...clock(), timeoutMs: 500, intervalMs: 200,
    renameFile: async () => { calls++; throw error; },
  }), (actual) => actual === error);
  assert.equal(calls, 4);
});
test('nontransient filesystem errors fail immediately without retry', async () => {
  const { renameAfterExit } = await import('./windows-smoke-lifecycle.mjs');
  for (const code of ['ENOENT', 'EACCES', 'EXDEV', 'ENOTEMPTY']) {
    const error = Object.assign(new Error(code), { code });
    await assert.rejects(renameAfterExit('old', 'new', {
      renameFile: async () => { throw error; },
      sleep: async () => assert.fail('Must not retry a permanent error'),
    }), (actual) => actual === error);
  }
});
