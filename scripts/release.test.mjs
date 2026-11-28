import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { releaseNames, sha256, validateRun, prepareRelease, verifyRelease } from './release.mjs';

const metadata = { version: '0.2.1', sha: 'a'.repeat(40), repository: 'owner/repository', runId: '123' };
const run = { id: 123, status: 'completed', conclusion: 'success', event: 'workflow_dispatch', head_branch: 'main', run_attempt: 1,
  head_sha: metadata.sha, head_repository: { full_name: metadata.repository }, path: '.github/workflows/ci.yml' };
async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'release-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const { archive } = releaseNames(metadata.version);
  await fs.writeFile(path.join(directory, archive), 'deterministic test archive');
  const report = { status: 'passed', archive, pageErrors: [], sha256: await sha256(path.join(directory, archive)) };
  return { ...metadata, directory, report };
}
test('only numeric versions can determine release asset paths', () => {
  assert.equal(releaseNames('0.2.1').tag, 'v0.2.1');
  for (const version of ['../notes', '01.2.3', '1.2', '1.2.3\n', '1.2.3; rm', '1.2.3-beta'])
    assert.throws(() => releaseNames(version));
});
test('only a successful exact-main manual CI run can be promoted', () => {
  validateRun(run, metadata);
  for (const patch of [{ conclusion: 'failure' }, { status: 'in_progress' }, { event: 'pull_request' }, { event: 'push' },
    { head_branch: 'feature' }, { run_attempt: 2 }, { head_sha: 'b'.repeat(40) }, { head_repository: { full_name: 'fork/repository' } },
    { path: '.github/workflows/other.yml' }, { id: 124 }]) assert.throws(() => validateRun({ ...run, ...patch }, metadata));
});
test('release checksums and source manifest match the native-tested ZIP', async (t) => {
  const f = await fixture(t);
  const manifest = await prepareRelease(f);
  assert.equal(manifest.sourceCommit, metadata.sha);
  const result = await verifyRelease(f);
  assert.deepEqual(result.assets, [f.report.archive, 'SHA256SUMS.txt', 'release-manifest.json']);
});
test('a failed native test, runtime error, or different archive cannot be published', async (t) => {
  const f = await fixture(t);
  for (const patch of [{ status: 'failed' }, { pageErrors: ['error'] }, { archive: 'old.zip' }, { sha256: '0'.repeat(64) }])
    await assert.rejects(prepareRelease({ ...f, report: { ...f.report, ...patch } }));
});
test('a modified ZIP, manifest identity, or checksum blocks publication', async (t) => {
  const f = await fixture(t); await prepareRelease(f);
  await assert.rejects(verifyRelease({ ...f, sha: 'b'.repeat(40) }));
  await assert.rejects(verifyRelease({ ...f, runId: '124' }));
  await assert.rejects(verifyRelease({ ...f, repository: 'other/repository' }));
  await fs.appendFile(path.join(f.directory, f.report.archive), 'tampered');
  await assert.rejects(verifyRelease(f));
});
test('an invalid checksum file is not accepted even if the ZIP is valid', async (t) => {
  const f = await fixture(t); await prepareRelease(f);
  await fs.writeFile(path.join(f.directory, 'SHA256SUMS.txt'), 'incorrect');
  await assert.rejects(verifyRelease(f));
});
test('publication is manual, main-only and isolated from dependency installation', async () => {
  const workflow = await fs.readFile('.github/workflows/release.yml', 'utf8');
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /github.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /contents: write/);
  assert.doesNotMatch(workflow, /npm (ci|install)|pull_request_target|secrets\./);
  const source = await fs.readFile('scripts/publish-release.mjs', 'utf8');
  assert.doesNotMatch(source, /--clobber/);
  assert.match(source, /matching-refs\/tags/);
  assert.match(source, /publishedRef\.object\.sha, sha/);
  assert.ok(source.indexOf("'download', tag") < source.indexOf("'--draft=false'"));
});

test('routine CI keeps acceptance checks but never retains artifacts or caches', async () => {
  const workflow = await fs.readFile('.github/workflows/ci.yml', 'utf8');
  assert.match(workflow, /pull_request:\s*\n/);
  assert.match(workflow, /branches: \[main\]/);
  assert.match(workflow, /package_mode:[\s\S]*?type: choice[\s\S]*?default: none/);
  assert.match(workflow, /EXPECTED_SHA: .+inputs\.expected_sha/);
  assert.match(workflow, /release:branch:main\)/);
  assert.match(workflow, /review:branch:main\).*exit 1/);
  assert.match(workflow, /\$GITHUB_RUN_ATTEMPT/);
  assert.match(workflow.split('  windows:')[1], /\$env:GITHUB_RUN_ATTEMPT -ne '1'/);
  assert.match(workflow, /\$EXPECTED_SHA.*git rev-parse HEAD/);
  assert.match(workflow, /\$actual -cne \$env:GITHUB_SHA/);
  assert.match(workflow, /\$files\[0\]\.Length -gt 200MB/);
  assert.match(workflow, /needs: validate/);
  for (const command of ['npm run test:e2e', 'node scripts/portable-folder-windows-smoke.mjs', 'node scripts/release.mjs']) {
    assert.ok(workflow.includes('run: ' + command), command);
  }
  assert.doesNotMatch(workflow, /cache: npm|actions\/cache|continue-on-error|pull_request_target/);
  assert.equal(workflow.match(/uses: actions\/upload-artifact@/g)?.length, 1);
  const packageUpload = workflow.split('- name: Self-contained Windows folder ZIP')[1];
  assert.match(packageUpload, /if: .*github\.event_name == 'workflow_dispatch'.*inputs\.package_mode == 'review'.*inputs\.package_mode == 'release'/);
  assert.match(packageUpload, /name: .*Whats-Next-PortableFolder-Windows-x64.*Whats-Next-Review-Windows-x64/);
  assert.match(packageUpload, /release\/\*-PortableFolder-win-x64\.zip/);
  assert.match(packageUpload, /release\/SHA256SUMS\.txt/);
  assert.match(packageUpload, /release\/release-manifest\.json/);
  assert.match(packageUpload, /if-no-files-found: error/);
  assert.match(packageUpload, /retention-days: 1/);
});

test('dependency audit and Windows acceptance still gate successful builds', async () => {
  const workflow = await fs.readFile('.github/workflows/ci.yml', 'utf8');
  const audit = workflow.split('- name: Dependency audit (production gate and build-tool report)')[1].split('  windows:')[0];
  assert.match(audit, /if: \(success\(\) \|\| failure\(\)\) && steps\.install\.outcome == 'success'/);
  assert.match(audit, /run: node scripts\/dependency-audit\.mjs/);
  const windows = workflow.split('  windows:')[1];
  assert.doesNotMatch(windows.split('    steps:')[0], /if:/);
  assert.ok(windows.indexOf('node scripts/portable-folder-windows-smoke.mjs') < windows.indexOf('node scripts/release.mjs'));
  const auditSource = await fs.readFile('scripts/dependency-audit.mjs', 'utf8');
  assert.match(auditSource, /if \(blocked\) throw new Error/);
});
