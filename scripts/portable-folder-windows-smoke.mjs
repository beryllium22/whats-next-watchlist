import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { _electron as electron } from 'playwright';
import { expect } from '@playwright/test';
import { closeElectronApp, renameAfterExit, withDeadline } from './windows-smoke-lifecycle.mjs';
import { ARCHIVE_FORMAT, ARCHIVE_SECTIONS } from '../src/core/archive-format.mjs';

// All library records in this run are synthetic and the Windows profiles are disposable.
if (process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true')
  throw new Error('Run this validation only on an ephemeral Windows GitHub Actions runner.');
const output = path.resolve('test-results/portable-folder');
await fs.mkdir(output, { recursive: true });
const workspace = await fs.mkdtemp(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'whats-next-folder-'));
const manifest = JSON.parse(await fs.readFile('package.json', 'utf8'));
const archive = path.resolve('release', `Whats-Next-${manifest.version}-PortableFolder-win-x64.zip`);
const hash = async (file) => createHash('sha256').update(await fs.readFile(file)).digest('hex');
const report = { platform: process.platform, os: os.release(), archive: path.basename(archive), sha256: await hash(archive), checks: [], pageErrors: [], status: 'running' };
// Persist before potentially stalled work, so a runner timeout retains the last phase.
const saveReport = () => writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
const phase = (name) => { report.phase = name; saveReport(); console.log(`PHASE: ${name}`); };
const check = (text) => { report.checks.push(text); saveReport(); console.log(`PASS: ${text}`); };
const mainEvaluate = (...args) => withDeadline(() => app.evaluate(...args), `Main-process evaluation (${report.phase})`);
const rendererEvaluate = (...args) => withDeadline(() => page.evaluate(...args), `Renderer evaluation (${report.phase})`);
const collections = ['media', 'progress', 'playlists', 'aliases', 'history', 'achievements', 'watchSites', 'settings'];
const newCollections = ['episodeTracking', 'savedFilters'];
let app, page;

async function launch(executablePath) {
  page = undefined;
  phase(`Launch portable app: ${executablePath}`);
  app = await withDeadline(() => electron.launch({ executablePath, cwd: workspace, args: ['--disable-gpu'], timeout: 60_000 }), 'Electron launch', 65_000);
  phase('Wait for first window');
  page = await app.firstWindow({ timeout: 60_000 });
  page.setDefaultTimeout(30_000);
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await app.context().route('https://api.tvmaze.com/**', (route) => route.fulfill({ json: [], headers: { 'access-control-allow-origin': '*' } }));
  await app.context().route('https://api.themoviedb.org/**', (route) => route.abort());
  // firstWindow can arrive before createWindow's initial loadURL has settled.
  // Reloading then can abort that load and trigger the app's startup-error dialog.
  phase('Wait for initial app load and catalog');
  await page.waitForURL('whatsnext://app/**', { waitUntil: 'load', timeout: 60_000 });
  await expect(page.getByRole('searchbox', { name: 'Search catalog', exact: true })).toBeVisible();
  phase('Reload app and wait for catalog');
  await page.reload();
  await expect(page.getByRole('searchbox', { name: 'Search catalog', exact: true })).toBeVisible();
  assert.ok(page.url().startsWith('whatsnext://app/'));
}
async function closeApp() {
  if (app) {
    const current = app;
    phase('Close app and confirm process exit');
    await closeElectronApp(current);
    app = undefined;
  }
}
async function relocate(source, destination) {
  const result = await renameAfterExit(source, destination);
  (report.relocations ??= []).push({ source, destination, ...result });
}
async function library() {
  phase('Read library from IndexedDB');
  return rendererEvaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('whats-next-library', 1);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Library database open is blocked'));
    request.onsuccess = () => {
      const db = request.result, tx = db.transaction('library', 'readonly'), read = tx.objectStore('library').get('current');
      read.onsuccess = () => resolve(read.result); read.onerror = () => reject(read.error); tx.oncomplete = () => db.close();
      tx.onabort = () => { db.close(); reject(tx.error || new Error('Library read transaction aborted')); };
    };
  }));
}
async function navigate(name) { await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name, exact: true }).click(); }
function equalLibrary(actual, expected) {
  for (const key of collections) assert.deepEqual(actual[key], expected[key], `Retain ${key}`);
  for (const key of newCollections) if (expected[key] !== undefined) assert.deepEqual(actual[key], expected[key], `Retain ${key}`);
}
async function settings() {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  return page.getByRole('dialog', { name: 'Settings', exact: true });
}
async function openRecovery(dialog) {
  await dialog.getByRole('navigation', { name: 'Settings categories' }).getByRole('button', { name: 'Files', exact: true }).click();
  const summary = dialog.locator('summary').filter({ hasText: 'Advanced recovery' });
  if (!(await summary.locator('..').evaluate(element => element.open))) await summary.click();
}
async function restore(dialog, file) {
  phase(`Restore backup through GUI: ${path.basename(file)}`);
  await openRecovery(dialog);
  await dialog.getByLabel('Import backup file', { exact: true }).setInputFiles(file);
  await dialog.getByRole('button', { name: 'Replace from backup', exact: true }).click();
  await expect(dialog.getByText('Your library was restored.', { exact: true })).toBeVisible();
}
async function exportFile(dialog, forcedPath) {
  const categories = dialog.getByRole('navigation', { name: 'Settings categories' });
  if (await categories.count()) await openRecovery(dialog);
  await mainEvaluate(({ dialog }, forcedPath) => {
    globalThis.__originalSaveDialog = dialog.showSaveDialog;
    dialog.showSaveDialog = async (_window, options) => {
      const file = forcedPath || options.defaultPath;
      globalThis.__folderDownload = { state: 'selected', options, file,
        mime: file.endsWith('.wnbackup') ? 'application/x-whats-next-backup' : 'application/json' };
      return { canceled: false, filePath: file };
    };
  }, forcedPath ?? null);
  try {
    await dialog.getByRole('button', { name: 'Export backup', exact: true }).click();
    await expect(dialog.getByText('Backup file saved. Keep a separate copy somewhere safe.', { exact: true })).toBeVisible({ timeout: 60_000 });
    const result = await mainEvaluate(() => globalThis.__folderDownload);
    assert.ok((await fs.stat(result.file)).size > 0);
    return { ...result, state: 'completed' };
  } finally {
    await mainEvaluate(({ dialog }) => { dialog.showSaveDialog = globalThis.__originalSaveDialog; });
  }
}
async function snapshot(directory) {
  const result = {};
  async function walk(current) {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile()) result[path.relative(directory, file)] = await hash(file);
    }
  }
  await walk(directory); return result;
}
async function extract(destination) {
  // Use the .NET Framework two-argument overload, not a version-dependent Archive module.
  phase(`Extract portable ZIP: ${destination}`);
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory([string]$env:WN_ARCHIVE, [string]$env:WN_DESTINATION)"],
    { timeout: 120_000, env: { ...process.env, WN_ARCHIVE: archive, WN_DESTINATION: destination } });
  return path.join(destination, 'Whats Next');
}
function footprint() {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    $roots=@('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall')
    $entries=@(foreach($root in $roots){ if(Test-Path $root){ Get-ChildItem $root | ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object { $_.DisplayName -eq 'Whats Next' } | Select-Object PSPath,DisplayVersion,InstallLocation } })
    $places=@([Environment]::GetFolderPath('Desktop'),[Environment]::GetFolderPath('CommonDesktopDirectory'),[Environment]::GetFolderPath('Programs'),[Environment]::GetFolderPath('CommonPrograms'))
    $links=@(foreach($p in $places){ if($p -and (Test-Path $p)){ Get-ChildItem $p -Recurse -Filter '*Whats Next*.lnk' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName } })
    @{entries=@($entries|Sort-Object PSPath);links=@($links|Sort-Object -Unique)}|ConvertTo-Json -Depth 5 -Compress
  `], { encoding: 'utf8', timeout: 30_000 }).trim();
}

try {
  const beforeFootprint = footprint();
  const seedRoot = await extract(path.join(workspace, 'Synthetic seed library'));
  await launch(path.join(seedRoot, 'Whats Next.exe'));
  const seedProfile = await mainEvaluate(({ app }) => app.getPath('userData'));
  const seed = await library();
  assert.equal(Object.keys(seed.media).length, 0);
  const id = 'custom:portable-smoke';
  const stamp = '2026-01-01T00:00:00.000Z';
  seed.media[id] = { id, provider: 'custom', providerId: 'portable-smoke', kind: 'custom',
    title: 'Portable folder course', description: '', genres: [], totalEpisodes: 12 };
  seed.progress[id] = { status: 'watching', episodesWatched: 3, season: 2, episode: 1,
    positionMinutes: 12.5, notes: 'Synthetic bookmark', userRating: null, updatedAt: stamp, completedAt: null };
  seed.playlists[0].mediaIds = [id];
  const seedPath = path.join(workspace, 'synthetic-library.json');
  await fs.writeFile(seedPath, JSON.stringify(seed), { flag: 'wx' });
  let dialog = await settings();
  await restore(dialog, seedPath);
  const expected = await library();
  assert.equal(expected.progress[id].positionMinutes, 12.5);
  assert.equal(expected.progress[id].episodesWatched, 3);
  const exportedSeed = path.join(workspace, 'exported-library.json');
  await exportFile(dialog, exportedSeed);
  await closeApp();
  const seedSnapshot = await snapshot(seedProfile);
  check('Exported a synthetic test library from the actual portable app');

  let root = await extract(path.join(workspace, 'Extracted Ω folder with spaces'));
  for (const [staged, original] of [
    ['LICENSE', 'LICENSE'],
    ['SECURITY.md', 'SECURITY.md'],
    ['RELEASE-NOTES.txt', `docs/releases/v${manifest.version}.md`],
  ]) {
    assert.deepEqual(await fs.readFile(path.join(root, staged)), await fs.readFile(original), `${staged} matches the source`);
  }
  check('The extracted ZIP includes the exact project license, security policy and release notes');
  assert.deepEqual(await fs.readdir(path.join(root, 'Data')), ['README.txt']);
  const binaryHash = await hash(path.join(root, 'Whats Next.exe'));
  await launch(path.join(root, 'Whats Next.exe'));
  phase('Inspect portable runtime paths and security');
  const runtime = await mainEvaluate(({ app, BrowserWindow }) => ({
    paths: Object.fromEntries(['exe', 'userData', 'sessionData', 'temp', 'logs', 'crashDumps'].map((name) => [name, app.getPath(name)])),
    temp: process.env.TEMP, tmp: process.env.TMP,
    cache: app.commandLine.getSwitchValue('disk-cache-dir'),
    preferences: BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences(),
  }));
  report.paths = runtime.paths;
  for (const [name, directory] of Object.entries(runtime.paths)) {
    if (name === 'exe') continue;
    assert.ok(directory.startsWith(path.join(root, 'Data') + path.sep), `${name}: ${directory}`);
  }
  assert.equal(await mainEvaluate(({ app }) => app.getVersion()), manifest.version);
  assert.equal(runtime.paths.userData, runtime.paths.sessionData);
  assert.equal(runtime.temp, runtime.paths.temp); assert.equal(runtime.tmp, runtime.paths.temp);
  assert.equal(runtime.cache, path.join(root, 'Data', 'Cache'));
  assert.equal(runtime.preferences.sandbox, true); assert.equal(runtime.preferences.contextIsolation, true); assert.equal(runtime.preferences.nodeIntegration, false);
  assert.equal(Object.keys((await library()).media).length, 0, 'No silent adoption of the seed library');
  dialog = await settings(); await restore(dialog, exportedSeed); equalLibrary(await library(), expected);
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  check('Actual ZIP payload uses only folder-local paths and restores the exported synthetic library through the GUI');

  const second = spawn(path.join(root, 'Whats Next.exe'), [], { stdio: 'ignore', cwd: workspace });
  const secondCode = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { second.kill(); reject(new Error('Second launch did not exit')); }, 30_000);
    second.once('error', (error) => { clearTimeout(timer); reject(error); });
    second.once('exit', (code) => { clearTimeout(timer); resolve(code); });
  });
  assert.equal(secondCode, 0);
  await page.reload(); equalLibrary(await library(), expected);
  await app.context().setOffline(true); await page.reload(); await navigate('Continue watching');
  await expect(page.getByTestId('resume-card')).toContainText('S2 · E1');
  await page.getByRole('button', { name: '+1 part, Portable folder course', exact: true }).click();
  await expect(page.getByTestId('resume-card')).toContainText('4 / 12 parts logged');
  await page.getByRole('button', { name: 'Undo progress', exact: true }).click();
  await expect(page.getByTestId('resume-card')).toContainText('3 / 12 parts logged');
  const saved = await library();
  dialog = await settings();
  const small = await exportFile(dialog);
  assert.equal(path.dirname(small.file), path.join(root, 'Data', 'Backups'));
  equalLibrary(JSON.parse(await fs.readFile(small.file, 'utf8')), saved);
  check('Same-folder instance lock, offline edits, Undo and actual folder-local JSON export pass');

  // Supply a cancellation response at the native dialog adapter; this is not OS dialog interaction.
  const beforeCancel = await rendererEvaluate(() => window.whatsNextBackups.status());
  await mainEvaluate(({ dialog }) => {
    globalThis.__originalSaveDialog = dialog.showSaveDialog;
    dialog.showSaveDialog = async () => ({ canceled: true });
  });
  try {
    await dialog.getByRole('button', { name: 'Export backup', exact: true }).click();
    await expect(dialog.getByText('Save canceled. No new backup file was saved.', { exact: true })).toBeVisible();
    assert.deepEqual((await rendererEvaluate(() => window.whatsNextBackups.status())).lastSaved, beforeCancel.lastSaved);
  } finally { await mainEvaluate(({ dialog }) => { dialog.showSaveDialog = globalThis.__originalSaveDialog; }); }
  check('Native save dialog adapter cancellation response leaves the confirmed backup receipt unchanged');

  await dialog.getByRole('checkbox', { name: 'Automatic local backups', exact: false }).check();
  await expect.poll(() => rendererEvaluate(async () => (await window.whatsNextBackups.status()).enabled)).toBe(true);
  await page.reload();
  const automaticFolder = path.join(root, 'Data', 'Backups', 'Automatic');
  await expect.poll(async () => {
    try { return (await fs.readdir(automaticFolder)).filter(name => name.startsWith('automatic-')).length; }
    catch (error) { if (error.code === 'ENOENT') return 0; throw error; }
  }, { timeout: 70_000 }).toBeGreaterThan(0);
  const automaticName = (await fs.readdir(automaticFolder)).find(name => name.endsWith('.json'));
  assert.ok(automaticName);
  equalLibrary(JSON.parse(await fs.readFile(path.join(automaticFolder, automaticName), 'utf8')), saved);
  dialog = await settings();
  await openRecovery(dialog);
  await dialog.getByRole('checkbox', { name: 'Automatic local backups', exact: false }).uncheck();
  await expect.poll(() => rendererEvaluate(async () => (await window.whatsNextBackups.status()).enabled)).toBe(false);
  check('Opt-in running-app scheduler writes a real independent backup file and can be disabled');


  // Construct a >32 MiB valid library, import via the GUI and exercise the native archive download.
  const large = structuredClone(saved), template = Object.values(large.media)[0], progress = Object.values(large.progress)[0];
  for (let i = 0; i < 700; i++) {
    const id = `custom:large-${i}`;
    large.media[id] = { ...template, id, providerId: `large-${i}`, title: `Large library ${i}`, description: 'a'.repeat(50_000) };
    large.progress[id] = { ...progress };
  }
  const counts = Object.fromEntries(ARCHIVE_SECTIONS.map((section) => [section,
    section === 'sites' || section === 'links' ? large.watchSites[section].length : Object.keys(large[section]).length]));
  const input = path.join(workspace, 'large-test.wnbackup'), handle = await fs.open(input, 'wx');
  try {
    await handle.writeFile(JSON.stringify({ format: ARCHIVE_FORMAT, version: large.version, revision: large.revision, settings: large.settings, preferredSiteId: large.watchSites.preferredSiteId, counts }) + '\n');
    for (const section of ARCHIVE_SECTIONS) {
      const values = section === 'sites' || section === 'links' ? large.watchSites[section] : large[section];
      for (const [id, value] of Object.entries(values))
        await handle.writeFile(JSON.stringify(Array.isArray(values) ? [section, value] : [section, id, value]) + '\n');
    }
    await handle.writeFile(JSON.stringify(['end', Object.values(counts).reduce((a, b) => a + b, 0)]) + '\n');
  } finally { await handle.close(); }
  await restore(dialog, input);
  assert.equal(Object.keys((await library()).media).length, 701);
  const largeExport = await exportFile(dialog);
  assert.equal(largeExport.mime, 'application/x-whats-next-backup');
  assert.equal(path.dirname(largeExport.file), path.join(root, 'Data', 'Backups'));
  assert.ok((await fs.stat(largeExport.file)).size > 32 * 1024 * 1024);
  await restore(dialog, largeExport.file);
  assert.equal(Object.keys((await library()).media).length, 701);
  await restore(dialog, small.file); equalLibrary(await library(), saved);
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await navigate('Continue watching');
  await page.screenshot({ path: path.join(output, 'portable-folder.png'), fullPage: true });
  // Exercise the packaged desktop window, not phone/device emulation. Native
  // minimum bounds include Windows chrome; Chromium's content area is smaller.
  const desktopBounds = await mainEvaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const before = win.getBounds();
    if (win.getMinimumSize()[0] !== 760 || win.getMinimumSize()[1] !== 600)
      throw new Error('Update the minimum-window test when supported bounds change');
    win.setSize(760, 600);
    return before;
  });
  await expect(page.getByRole('navigation', { name: 'Main navigation', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Mobile navigation', exact: true })).toHaveCount(0);
  await expect.poll(() => rendererEvaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: path.join(output, 'native-minimum-desktop.png'), fullPage: false });
  await mainEvaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(2));
  await page.getByRole('button', { name: 'Settings', exact: true }).focus();
  await page.keyboard.press('Enter');
  const zoomSettings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(zoomSettings).toBeVisible();
  await expect.poll(() => zoomSettings.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(zoomSettings).toBeHidden();
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeFocused();
  await mainEvaluate(({ BrowserWindow }, bounds) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.webContents.setZoomFactor(1); win.setBounds(bounds);
  }, desktopBounds);

  check('Native large-library .wnbackup export and GUI restore pass; backups default inside Data/Backups');
  await closeApp();

  const moved = path.join(workspace, 'Moved Ω whole app');
  await relocate(root, moved); root = moved;
  await relocate(path.join(root, 'Whats Next.exe'), path.join(root, 'My Shows.exe'));
  await launch(path.join(root, 'My Shows.exe')); equalLibrary(await library(), saved);
  assert.equal(await mainEvaluate(({ app }) => app.getPath('userData')), path.join(root, 'Data', 'Profile'));
  await closeApp();
  assert.equal(await hash(path.join(root, 'My Shows.exe')), binaryHash);
  assert.deepEqual(await snapshot(seedProfile), seedSnapshot);
  assert.equal(footprint(), beforeFootprint);
  check('Moving the entire folder and renaming its EXE retains everything without touching the seed profile or install entries');

  const independent = await extract(path.join(workspace, 'Fresh separate library'));
  await launch(path.join(independent, 'Whats Next.exe'));
  assert.equal(Object.keys((await library()).media).length, 0);
  await closeApp();
  await launch(path.join(root, 'My Shows.exe')); equalLibrary(await library(), saved); await closeApp();
  assert.deepEqual(await snapshot(seedProfile), seedSnapshot);
  check('A separately extracted folder has an independent empty library; the original portable library remains intact');
  // Rehearse the documented update procedure using only a closed profile.
  await fs.rm(path.join(independent, 'Data'), { recursive: true });
  await fs.cp(path.join(root, 'Data'), path.join(independent, 'Data'), { recursive: true, force: false, errorOnExist: true });
  await launch(path.join(independent, 'Whats Next.exe'));
  equalLibrary(await library(), saved);
  dialog = await settings();
  await dialog.getByRole('navigation', { name: 'Settings categories' }).getByRole('button', { name: 'About', exact: true }).click();
  await expect(dialog.getByText(`Version ${manifest.version}`, { exact: true })).toBeVisible();
  await dialog.getByRole('navigation', { name: 'Settings categories' }).getByRole('button', { name: 'Files', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Export lists', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Export backup', exact: true })).toBeHidden();
  await page.screenshot({ path: path.join(output, 'native-files-portability.png'), fullPage: true });
  await openRecovery(dialog);
  await expect(dialog.getByText(/Close Whats Next, then copy the entire portable folder, including Data/)).toBeVisible();
  await closeApp();
  assert.deepEqual(await snapshot(seedProfile), seedSnapshot);
  check('Update rehearsal preserves all collections when the closed Data folder is carried into a fresh release');
  assert.deepEqual(report.pageErrors, []);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); process.exitCode = 1;
  report.failedPhase = report.phase;
  saveReport(); // Failure evidence must survive a screenshot or shutdown hang.
  console.error(report.error);
  if (page && !page.isClosed()) {
    try {
      await withDeadline(() => page.screenshot({ path: path.join(output, 'failure.png'), fullPage: true, timeout: 5_000 }), 'Failure screenshot', 6_000);
    } catch (diagnosticError) {
      report.screenshotError = String(diagnosticError); saveReport();
    }
  }
} finally {
  saveReport();
  try { await closeApp(); }
  catch (cleanupError) {
    report.status = 'failed'; report.cleanupError = String(cleanupError); process.exitCode = 1;
  }
  saveReport();
  console.log(JSON.stringify(report, null, 2));
}
