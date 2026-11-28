import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import { ADVISORY, LEGACY_HASHES, auditDecision, installedMatcher } from './dependency-policy.mjs';
const require = createRequire(import.meta.url);
const date = new Date('2026-10-30T12:00:00Z');
function report() { return { metadata: { vulnerabilities: { total: 2, moderate: 2, high: 0, critical: 0 } }, vulnerabilities: {
  builder: { severity: 'moderate', via: ['minimatch'] },
  minimatch: { severity: 'moderate', via: [{ url: ADVISORY, severity: 'moderate' }], nodes: ['node_modules/legacy/minimatch'] },
} }; }
const known = () => ({ name: 'minimatch', version: '3.1.5', dev: true, hash: LEGACY_HASHES['3.1.5'], hasOptimizer: false });
test('only the exact reviewed legacy source and advisory qualify for a temporary build exception', () => {
  assert.equal(auditDecision(report(), 'all', known, date).blocked, false);
  assert.equal(auditDecision(report(), 'production', known, date).blocked, true);
  assert.equal(auditDecision(report(), 'all', known, new Date('2026-11-30')).blocked, true);
  for (const change of [{ version: '10.2.6' }, { dev: false }, { hash: 'changed' }, { hasOptimizer: true }])
    assert.equal(auditDecision(report(), 'all', () => ({ ...known(), ...change }), date).blocked, true);
});
test('new advisory, severity, cyclic cause, or incomplete report fails closed', () => {
  let r = report(); r.vulnerabilities.minimatch.via[0].url = 'https://github.com/advisories/NEW';
  assert.equal(auditDecision(r, 'all', known, date).blocked, true);
  r = report(); r.vulnerabilities.builder.via = ['builder'];
  assert.equal(auditDecision(r, 'all', known, date).blocked, true);
  r = report(); r.metadata.vulnerabilities.high = 1;
  assert.equal(auditDecision(r, 'all', known, date).blocked, true);
  assert.equal(auditDecision({}, 'all', known, date).blocked, true);
});
test('packaging dependency cycles must reach reviewed leaves; another hidden cause still blocks', () => {
  const cyclic = () => {
    const r = report();
    r.metadata.vulnerabilities.total = 3; r.metadata.vulnerabilities.moderate = 3;
    r.vulnerabilities.builder.via = ['packager', 'minimatch'];
    r.vulnerabilities.packager = { severity: 'moderate', via: ['builder'] };
    return r;
  };
  assert.equal(auditDecision(cyclic(), 'all', known, date).blocked, false);
  let r = cyclic(); r.vulnerabilities.builder.via = ['packager'];
  assert.equal(auditDecision(r, 'all', known, date).blocked, true);
  r = cyclic(); r.vulnerabilities.packager.via.push({ url: 'https://github.com/advisories/NEW', severity: 'moderate' });
  assert.equal(auditDecision(r, 'all', known, date).blocked, true);
  r = cyclic(); r.vulnerabilities.packager.via.push('missing');
  assert.equal(auditDecision(r, 'all', known, date).blocked, true);
  r = cyclic(); r.vulnerabilities.packager.via.push('unexplained');
  r.vulnerabilities.unexplained = { severity: 'moderate', via: ['unexplained'] };
  assert.equal(auditDecision(r, 'all', known, date).blocked, true);
});
test('remaining callable legacy consumers have the exact reviewed source, without the optimizer', () => {
  for (const consumer of ['@electron/asar', 'glob', 'dir-compare', 'filelist']) {
    const local = createRequire(require.resolve(consumer));
    const entry = local.resolve('minimatch');
    const directory = path.relative(process.cwd(), path.dirname(entry)).split(path.sep).join('/');
    const info = installedMatcher(directory);
    assert.equal(info.dev, true); assert.equal(info.hasOptimizer, false);
    assert.equal(info.hash, LEGACY_HASHES[info.version]);
    const matcher = local('minimatch');
    assert.equal(typeof matcher, 'function');
    assert.equal(matcher('dist/assets/app.js', 'dist/**/*'), true);
  }
});
test('modern consumers use patched 11.0.3 and retain Electron builder filter behavior', () => {
  const modern = require('minimatch');
  const packageDir = path.resolve(path.dirname(require.resolve('minimatch')), '../..');
  assert.equal(JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8')).version, '11.0.3');
  const universal = createRequire(require.resolve('@electron/universal'))('minimatch');
  assert.equal(universal.minimatch('app.asar', '*.asar'), true);
  const { createFilter, hasMagic } = require('app-builder-lib/out/util/filter.js');
  const patterns = ['dist/**/*', 'electron/**/*', 'package.json', '!dist/**/*.map'].map((p) => new modern.Minimatch(p, { dot: true }));
  assert.equal(hasMagic(patterns[0]), true); assert.equal(hasMagic(patterns[2]), false);
  const root = path.resolve('app-fixture'); const filter = createFilter(root, patterns);
  for (const [file, allowed, directory = false] of [
    ['dist/assets/app.js', true], ['dist/.hidden', true], ['electron/main.cjs', true], ['package.json', true],
    ['dist/assets/app.js.map', false], ['src/App.tsx', false], ['.env', false], ['tests/app.spec.ts', false], ['dist/assets', true, true],
  ]) assert.equal(filter(path.join(root, file), { isDirectory: () => directory }), allowed, file);
});
