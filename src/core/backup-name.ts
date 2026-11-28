/** Include UTC time and milliseconds so exports on the same day do not reuse a name. */
export function backupFilename(extension: 'json' | 'wnbackup', when = new Date()): string {
  return `whats-next-backup-${when.toISOString().replace(/[:.]/g, '-')}.${extension}`;
}
