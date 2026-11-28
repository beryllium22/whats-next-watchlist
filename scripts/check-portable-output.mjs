import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Run before Electron Builder, which replaces its output directory during extraction. */
export async function assertCleanPortableOutput(directory) {
  const stat = await fs.lstat(directory).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!stat) return;
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw new Error(`Build output must be a normal directory: ${directory}`);
  const entries = await fs.readdir(directory);
  if (entries.some((name) => name.toLowerCase() === 'data'))
    throw new Error(`Refusing to rebuild ${directory}: it contains a portable Data library. Close the app, copy the entire folder to a safe location, and use a fresh build output. No files were changed.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifest = JSON.parse(await fs.readFile('package.json', 'utf8'));
  const output = path.resolve(manifest.build.directories.output, 'win-unpacked');
  await assertCleanPortableOutput(output);
  await assertCleanPortableOutput(`${output}.tmp`);
}
