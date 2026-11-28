'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const root = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));

test('Windows builds a real unpacked folder, not an installer or self-extracting wrapper', () => {
  assert.deepEqual(manifest.build.win.target, ['dir']);
  assert.equal(manifest.build.win.requestedExecutionLevel, 'asInvoker');
  assert.match(manifest.scripts['dist:win'], /^node scripts\/check-portable-output\.mjs && npm run build &&/);
  assert.match(manifest.scripts['dist:win'], /--win dir --x64/);
  assert.match(manifest.scripts['dist:win'], /package-portable-folder\.mjs/);
  assert.equal(manifest.build.portable, undefined);
  assert.equal(manifest.build.nsis, undefined);
});

test('version and dependencies match the lockfile; storage identity remains stable', () => {
  assert.equal(manifest.name, 'whats-next');
  assert.equal(manifest.build.appId, 'com.whatsnext.watchlist');
  assert.equal(manifest.version, lock.version); assert.equal(manifest.version, lock.packages[''].version);
  assert.deepEqual(manifest.dependencies, lock.packages[''].dependencies);
  assert.deepEqual(manifest.devDependencies, lock.packages[''].devDependencies);
});

async function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'folder-package-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'payload'); fs.mkdirSync(path.join(source, 'resources'), { recursive: true });
  fs.writeFileSync(path.join(source, 'Whats Next.exe'), 'test binary');
  fs.writeFileSync(path.join(source, 'resources', 'app.asar'), 'test app');
  return { source, destination: path.join(root, 'Whats Next'), stage: (await import('./package-portable-folder.mjs')).stagePortableFolder };
}

test('a fresh distribution contains instructions and no private library', async (t) => {
  const f = await fixture(t); await f.stage(f.source, f.destination, 'Portable folder instructions');
  assert.equal(fs.readFileSync(path.join(f.destination, 'Whats Next.exe'), 'utf8'), 'test binary');
  assert.deepEqual(fs.readdirSync(path.join(f.destination, 'Data')), ['README.txt']);
  assert.equal(fs.readFileSync(path.join(f.destination, 'START-HERE.txt'), 'utf8'), 'Portable folder instructions');
});

test('packaging refuses an already used payload rather than distributing private Data', async (t) => {
  const f = await fixture(t); fs.mkdirSync(path.join(f.source, 'Data'));
  fs.writeFileSync(path.join(f.source, 'Data', 'private-notes'), 'private');
  await assert.rejects(f.stage(f.source, f.destination, 'instructions'), /Refusing to package/);
  assert.equal(fs.existsSync(f.destination), false);
});

test('packaging refuses to overwrite an existing portable folder', async (t) => {
  const f = await fixture(t); fs.mkdirSync(f.destination); fs.writeFileSync(path.join(f.destination, 'private-notes'), 'keep');
  await assert.rejects(f.stage(f.source, f.destination, 'instructions'), /EEXIST/);
  assert.equal(fs.readFileSync(path.join(f.destination, 'private-notes'), 'utf8'), 'keep');
});


test('pre-build validation permits fresh output without creating or modifying files', async (t) => {
  const f = await fixture(t);
  const { assertCleanPortableOutput } = await import('./check-portable-output.mjs');
  await assertCleanPortableOutput(f.destination);
  assert.equal(fs.existsSync(f.destination), false);
  const before = fs.readdirSync(f.source);
  await assertCleanPortableOutput(f.source);
  assert.deepEqual(fs.readdirSync(f.source), before);
});

test('pre-build validation protects a used Data library before the builder can clear it', async (t) => {
  const f = await fixture(t);
  const { assertCleanPortableOutput } = await import('./check-portable-output.mjs');
  fs.mkdirSync(path.join(f.source, 'dAtA'));
  const privateFile = path.join(f.source, 'dAtA', 'watch-history');
  fs.writeFileSync(privateFile, 'preserve this library');
  await assert.rejects(assertCleanPortableOutput(f.source), /Refusing to rebuild/);
  assert.equal(fs.readFileSync(privateFile, 'utf8'), 'preserve this library');
  assert.equal(fs.readFileSync(path.join(f.source, 'Whats Next.exe'), 'utf8'), 'test binary');
});

test('portable release stages the exact project notice, policy, and release notes beside the EXE', async (t) => {
  const f = await fixture(t);
  const { stagePortableRelease } = await import('./package-portable-folder.mjs');
  await stagePortableRelease(f.source, f.destination, root, manifest.version);
  for (const [staged, original] of [
    ['LICENSE', 'LICENSE'],
    ['SECURITY.md', 'SECURITY.md'],
    ['RELEASE-NOTES.txt', `docs/releases/v${manifest.version}.md`],
  ]) {
    assert.deepEqual(fs.readFileSync(path.join(f.destination, staged)), fs.readFileSync(path.join(root, original)));
  }
  const notes = fs.readFileSync(path.join(f.destination, 'RELEASE-NOTES.txt'), 'utf8');
  assert.match(notes, /GitHub private vulnerability reporting.*https:\/\/github\.com\/beryllium22\/whats-next-watchlist\/security\/advisories\/new/);
  assert.doesNotMatch(notes, /\]\(\.{1,2}\//, 'Copied release notes must not use repository-relative links');
});
