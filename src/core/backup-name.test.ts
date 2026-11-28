import { describe, expect, it } from 'vitest';
import { backupFilename } from './backup-name';
import { APP_VERSION } from '../version';
import { readFileSync } from 'node:fs';

describe('release identity and backup names', () => {
  it('shows the actual package version, not a separate hard-coded version', () => {
    const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(APP_VERSION).toBe(manifest.version);
  });
  it.each(['json', 'wnbackup'] as const)('uses a Windows-safe UTC timestamp for %s', (extension) => {
    expect(backupFilename(extension, new Date('2026-10-30T23:59:59.123Z')))
      .toBe(`whats-next-backup-2026-10-30T23-59-59-123Z.${extension}`);
  });
  it('distinguishes consecutive exports on the same day', () => {
    expect(backupFilename('json', new Date(1000))).not.toBe(backupFilename('json', new Date(1001)));
  });
});
