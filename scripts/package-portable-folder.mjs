import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export async function stagePortableFolder(source, destination, instructions) {
  // A developer may have run win-unpacked. Never distribute their actual watch history.
  const entries = await fs.readdir(source, { withFileTypes: true });
  if (entries.some((entry) => entry.name.toLowerCase() === 'data'))
    throw new Error('Refusing to package a used app folder containing Data. Build into a clean output directory.');
  for (const name of ['Whats Next.exe', 'resources/app.asar']) await fs.access(path.join(source, name));
  async function assertRegular(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory()))
        throw new Error('Package input must contain only regular files and directories.');
      if (entry.isDirectory()) await assertRegular(path.join(directory, entry.name));
    }
  }
  await assertRegular(source);
  await fs.mkdir(destination); // Never overwrite a user's existing portable folder.
  // Copy into new child paths: Node 24 also rejects an existing destination directory
  // when errorOnExist is enabled. Keep the atomic mkdir and no-overwrite protection.
  for (const entry of entries) {
    await fs.cp(path.join(source, entry.name), path.join(destination, entry.name),
      { recursive: true, force: false, errorOnExist: true });
  }
  await fs.mkdir(path.join(destination, 'Data'));
  await fs.writeFile(path.join(destination, 'Data', 'README.txt'),
    'Your private library, cache, logs, temporary files and backups live here.\r\nClose Whats Next before copying this folder. Do not delete Data during an update.\r\n', { flag: 'wx' });
  await fs.writeFile(path.join(destination, 'START-HERE.txt'), instructions, { flag: 'wx' });
}

export async function stagePortableRelease(source, destination, repository, version) {
  const [instructions, releaseNotes, license, securityPolicy] = await Promise.all([
    fs.readFile(path.join(repository, 'docs/PORTABLE-FOLDER.md'), 'utf8'),
    fs.readFile(path.join(repository, 'docs/releases', `v${version}.md`)),
    fs.readFile(path.join(repository, 'LICENSE')),
    fs.readFile(path.join(repository, 'SECURITY.md')),
  ]);
  await stagePortableFolder(source, destination, instructions);
  await fs.writeFile(path.join(destination, 'RELEASE-NOTES.txt'), releaseNotes, { flag: 'wx' });
  await fs.writeFile(path.join(destination, 'LICENSE'), license, { flag: 'wx' });
  await fs.writeFile(path.join(destination, 'SECURITY.md'), securityPolicy, { flag: 'wx' });
}

async function main() {
  if (process.platform !== 'win32') throw new Error('Package the Windows folder on Windows.');
  const manifest = JSON.parse(await fs.readFile('package.json', 'utf8'));
  const release = path.resolve(manifest.build.directories.output);
  const source = path.join(release, 'win-unpacked');
  const archive = path.join(release, `Whats-Next-${manifest.version}-PortableFolder-win-x64.zip`);
  const stage = await fs.mkdtemp(path.join(release, '.portable-folder-'));
  try {
    await stagePortableRelease(source, path.join(stage, 'Whats Next'), process.cwd(), manifest.version);
    // PowerShell receives paths as environment data, not executable command interpolation.
    const previous = await fs.lstat(archive).catch((error) => { if (error.code !== 'ENOENT') throw error; });
    if (previous) {
      if (!previous.isFile() || previous.isSymbolicLink()) throw new Error('Archive destination is not a regular file.');
      await fs.unlink(archive);
    }
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference = 'Stop'; Compress-Archive -LiteralPath $env:WN_FOLDER_SOURCE -DestinationPath $env:WN_FOLDER_ARCHIVE -CompressionLevel Optimal"],
      { stdio: 'inherit', timeout: 180_000, env: { ...process.env, WN_FOLDER_SOURCE: path.join(stage, 'Whats Next'), WN_FOLDER_ARCHIVE: archive } });
    console.log(`Portable folder ZIP: ${archive}`);
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
