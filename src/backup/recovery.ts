import type { BackupFile } from '../core/backup-file';
import { backupFilename } from '../core/backup-name';

export interface BackupReceipt { at: string; revision: number }
export interface BackupStatus {
  available: boolean;
  enabled: boolean;
  lastSaved: BackupReceipt | null;
  lastAutomatic: BackupReceipt | null;
  error: string | null;
  retention: number;
}
export type SnapshotBackup = BackupFile & { revision?: number };
declare global {
  interface Window {
    whatsNextBackups?: {
      status(): Promise<BackupStatus>;
      configure(enabled: boolean): Promise<BackupStatus>;
      save(data: { bytes: Uint8Array; extension: 'json' | 'wnbackup'; revision: number; automatic: boolean; purpose?: 'lists' }): Promise<{ outcome: 'saved' | 'canceled'; status: BackupStatus }>;
    };
  }
}
const EMPTY: BackupStatus = { available: false, enabled: false, lastSaved: null, lastAutomatic: null, error: null, retention: 7 };
let snapshot = EMPTY;
const listeners = new Set<() => void>();
export function acceptBackupStatus(next: BackupStatus) { snapshot = next; for (const listener of listeners) listener(); }
export const backupStatusStore = {
  getSnapshot: () => snapshot,
  subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
};
export async function refreshBackupStatus() {
  if (window.whatsNextBackups) acceptBackupStatus(await window.whatsNextBackups.status());
}
export async function configureAutomaticBackups(enabled: boolean) {
  if (!window.whatsNextBackups) throw new Error('Automatic file backups are available in the Windows app.');
  acceptBackupStatus(await window.whatsNextBackups.configure(enabled));
}
export function backupDue(status: BackupStatus, revision: number, now = Date.now(), sessionRevision?: number) {
  if (!status.available || !status.enabled || sessionRevision === revision) return false;
  const elapsed = status.lastAutomatic ? now - Date.parse(status.lastAutomatic.at) : Infinity;
  // A copied/replaced profile can reuse revisions. Trust suppression only after this session saved.
  // A clock rollback must not suppress backups until a future timestamp catches up.
  return elapsed < 0 || elapsed >= 60 * 60 * 1000;
}
export async function saveBackup(backup: SnapshotBackup, revision: number, automatic = false, signal?: AbortSignal, onNativeStart?: () => void): Promise<'saved' | 'canceled' | 'download'> {
  if (signal?.aborted) throw new Error('Backup operation canceled.');
  if (window.whatsNextBackups) {
    const bytes = new Uint8Array(await backup.blob.arrayBuffer());
    if (signal?.aborted) throw new Error('Backup operation canceled.');
    onNativeStart?.();
    const result = await window.whatsNextBackups.save({ bytes, extension: backup.extension, revision: backup.revision ?? revision, automatic });
    acceptBackupStatus(result.status); return result.outcome;
  }
  if (automatic) throw new Error('Automatic file backups require the Windows app.');
  const url = URL.createObjectURL(backup.blob);
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = backupFilename(backup.extension);
  document.body.append(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  // A browser download request is not evidence that the user saved a file.
  try { localStorage.setItem('whats-next:last-backup-request', new Date().toISOString()); } catch { /* Status is optional. */ }
  return 'download';
}

/** Lists are not backups and must never update backup confidence metadata. */
export async function saveListsFile(blob: Blob): Promise<'saved' | 'canceled' | 'download'> {
  if (window.whatsNextBackups) {
    const result = await window.whatsNextBackups.save({ bytes: new Uint8Array(await blob.arrayBuffer()), extension: 'json', revision: 0, automatic: false, purpose: 'lists' });
    return result.outcome;
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = `whats-next-lists-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  document.body.append(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'download';
}
