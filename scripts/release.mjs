import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export function releaseNames(version) {
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, 'Use a numeric release version.');
  return { tag: `v${version}`, archive: `Whats-Next-${version}-PortableFolder-win-x64.zip` };
}
export async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
export function validateRun(run, { repository, sha, runId }) {
  assert.match(String(runId), /^\d+$/, 'Invalid workflow run ID.');
  assert.equal(String(run.id), String(runId));
  assert.equal(run.status, 'completed', 'CI has not completed.');
  assert.equal(run.conclusion, 'success', 'Every CI job must pass before publishing.');
  assert.equal(run.event, 'workflow_dispatch', 'Only manually requested main CI builds can be released.');
  assert.equal(run.head_branch, 'main');
  assert.equal(run.run_attempt, 1, 'Release packages must come from the first attempt of a fresh dispatch.');
  assert.equal(run.head_sha, sha, 'The build must match the release workflow commit.');
  assert.equal(run.head_repository?.full_name, repository, 'Do not publish fork artifacts.');
  assert.equal(run.path, '.github/workflows/ci.yml', 'Unexpected build workflow.');
}
export async function prepareRelease({ directory, version, sha, repository, runId, report }) {
  const { tag, archive } = releaseNames(version);
  assert.match(sha, /^[a-f0-9]{40}$/);
  assert.match(repository, /^[\w.-]+\/[\w.-]+$/);
  assert.match(String(runId), /^\d+$/);
  assert.equal(report.status, 'passed', 'The actual Windows ZIP test must pass.');
  assert.equal(report.archive, archive, 'Native test used a different archive.');
  assert.deepEqual(report.pageErrors, [], 'Native test recorded runtime errors.');
  const archivePath = path.join(directory, archive);
  const digest = await sha256(archivePath);
  assert.equal(report.sha256, digest, 'Archive changed after Windows testing.');
  const manifest = {
    schemaVersion: 1, application: 'Whats Next', version, tag,
    platform: 'windows-x64', packaging: 'self-contained-folder', signed: false,
    sourceCommit: sha, repository, buildRunId: String(runId),
    buildUrl: `https://github.com/${repository}/actions/runs/${runId}`,
    archive: { name: archive, bytes: (await fs.stat(archivePath)).size, sha256: digest },
    nativeZipTest: 'passed',
  };
  await fs.writeFile(path.join(directory, 'release-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  await fs.writeFile(path.join(directory, 'SHA256SUMS.txt'), `${digest}  ${archive}\n`);
  return manifest;
}
export async function verifyRelease({ directory, version, sha, repository, runId }) {
  const { tag, archive } = releaseNames(version);
  const manifest = JSON.parse(await fs.readFile(path.join(directory, 'release-manifest.json'), 'utf8'));
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.version, version);
  assert.equal(manifest.tag, tag);
  assert.equal(manifest.repository, repository);
  assert.equal(manifest.sourceCommit, sha, 'Release source does not match the tested build.');
  assert.equal(manifest.buildRunId, String(runId));
  assert.equal(manifest.packaging, 'self-contained-folder');
  assert.equal(manifest.platform, 'windows-x64');
  assert.equal(manifest.signed, false);
  assert.equal(manifest.nativeZipTest, 'passed');
  assert.equal(manifest.archive.name, archive);
  const stat = await fs.lstat(path.join(directory, archive));
  assert.ok(stat.isFile() && !stat.isSymbolicLink());
  assert.equal(stat.size, manifest.archive.bytes);
  const digest = await sha256(path.join(directory, archive));
  assert.equal(digest, manifest.archive.sha256, 'Release ZIP checksum mismatch.');
  assert.equal(await fs.readFile(path.join(directory, 'SHA256SUMS.txt'), 'utf8'), `${digest}  ${archive}\n`);
  return { tag, archive, assets: [archive, 'SHA256SUMS.txt', 'release-manifest.json'] };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { version } = JSON.parse(await fs.readFile('package.json', 'utf8'));
  const report = JSON.parse(await fs.readFile('test-results/portable-folder/report.json', 'utf8'));
  await fs.access(`docs/releases/v${version}.md`);
  await prepareRelease({ directory: 'release', version, report, sha: process.env.GITHUB_SHA,
    repository: process.env.GITHUB_REPOSITORY, runId: process.env.GITHUB_RUN_ID });
  console.log(`Prepared verified release assets for v${version}.`);
}
