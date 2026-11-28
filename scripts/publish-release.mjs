import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { releaseNames, sha256, validateRun, verifyRelease } from './release.mjs';

// No npm install, repository build or unsigned third-party action runs in this write-enabled job.
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main', 'Publish only from main.');
const repository = process.env.GITHUB_REPOSITORY;
assert.match(repository, /^[\w.-]+\/[\w.-]+$/);
const runId = process.env.BUILD_RUN_ID;
assert.match(runId, /^\d+$/);
const sha = process.env.GITHUB_SHA;
assert.match(sha, /^[a-f0-9]{40}$/);
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', timeout: 180_000, maxBuffer: 4 * 1024 * 1024 });
const run = JSON.parse(gh('api', `repos/${repository}/actions/runs/${runId}`));
validateRun(run, { repository, sha, runId });
const { version } = JSON.parse(await fs.readFile('package.json', 'utf8'));
const { tag } = releaseNames(version);
const notes = `docs/releases/${tag}.md`;
await fs.access(notes);
const refs = JSON.parse(gh('api', `repos/${repository}/git/matching-refs/tags/${tag}`));
assert.ok(!refs.some((ref) => ref.ref === `refs/tags/${tag}`), 'The release tag already exists; never move or replace it.');
const releases = JSON.parse(gh('release', 'list', '--repo', repository, '--limit', '100', '--json', 'tagName'));
assert.ok(!releases.some((release) => release.tagName === tag), 'A release or draft already exists; inspect it before retrying.');
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'whats-next-release-'));
try {
  gh('run', 'download', runId, '--repo', repository, '--name', 'Whats-Next-PortableFolder-Windows-x64', '--dir', directory);
  const release = await verifyRelease({ directory, version, sha, repository, runId });
  // create never overwrites an existing tag's release. A failed publication leaves a draft for inspection.
  gh('release', 'create', tag, ...release.assets.map((name) => path.join(directory, name)),
    '--repo', repository, '--target', sha, '--title', `Whats Next ${version} — Portable Windows`,
    '--notes-file', notes, '--draft');
  const draft = JSON.parse(gh('release', 'view', tag, '--repo', repository, '--json', 'isDraft,targetCommitish,assets'));
  assert.equal(draft.isDraft, true);
  assert.equal(draft.targetCommitish, sha);
  assert.deepEqual(draft.assets.map((asset) => asset.name).sort(), [...release.assets].sort());
  const verifyDirectory = path.join(directory, 'downloaded-from-github');
  await fs.mkdir(verifyDirectory);
  gh('release', 'download', tag, '--repo', repository, '--dir', verifyDirectory);
  for (const name of release.assets) {
    assert.equal(await sha256(path.join(verifyDirectory, name)), await sha256(path.join(directory, name)),
      `Uploaded asset failed verification: ${name}`);
  }
  gh('release', 'edit', tag, '--repo', repository, '--draft=false', '--latest');
  const published = JSON.parse(gh('release', 'view', tag, '--repo', repository, '--json', 'isDraft,isPrerelease,url,assets'));
  const publishedRef = JSON.parse(gh('api', `repos/${repository}/git/ref/tags/${tag}`));
  assert.equal(publishedRef.object.type, 'commit');
  assert.equal(publishedRef.object.sha, sha, 'Published tag must point to the tested source.');
  assert.equal(published.isDraft, false);
  assert.equal(published.isPrerelease, false);
  assert.deepEqual(published.assets.map((asset) => asset.name).sort(), [...release.assets].sort());
  await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, `Published [${tag}](${published.url}) from tested commit \`${sha}\`. All three uploaded assets were downloaded and checksum-verified before publication.\n`);
  console.log(published.url);
} finally {
  await fs.rm(directory, { recursive: true, force: true });
}
