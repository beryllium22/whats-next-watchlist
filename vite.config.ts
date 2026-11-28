import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveBuildIdentity } from './src/build-identity.ts';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
let checkedOutSha: string | undefined;
let clean = false;
if (process.env.GITHUB_ACTIONS === 'true') {
  try {
    const cwd = fileURLToPath(new URL('.', import.meta.url));
    checkedOutSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8', timeout: 5_000 }).trim();
    execFileSync('git', ['diff', '--quiet', 'HEAD', '--'], { cwd, timeout: 5_000 });
    clean = !execFileSync('git', ['ls-files', '--others', '--exclude-standard'], { cwd, encoding: 'utf8', timeout: 5_000 }).trim();
  } catch { /* Missing/modified source stays explicitly unverified. */ }
}
const buildIdentity = resolveBuildIdentity({
  ci: process.env.GITHUB_ACTIONS === 'true', repository: process.env.GITHUB_REPOSITORY,
  claimedSha: process.env.GITHUB_SHA, checkedOutSha, clean,
});

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(version), __APP_BUILD__: JSON.stringify(buildIdentity) },
  base: './',
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 400 },
  test: { include: ['src/**/*.test.ts'], environment: 'node', restoreMocks: true },
});
