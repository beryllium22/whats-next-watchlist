import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { acceptBackupStatus, backupDue, backupStatusStore, configureAutomaticBackups, refreshBackupStatus, saveBackup } from './recovery';
import type { SnapshotBackup } from './recovery';
import { messageOf } from '../core/errors';

/** Saves only while this app is open, at most hourly and only after a changed revision. */
export function BackupScheduler({ revision, onExport }: { revision: number; onExport: (signal?: AbortSignal) => Promise<SnapshotBackup> }) {
  const running = useRef(false);
  const sessionRevision = useRef<number | undefined>(undefined);
  const failedAt = useRef(0);
  useEffect(() => {
    let stopped = false;
    const controller = new AbortController();
    const tick = async () => {
      if (running.current || stopped || Date.now() - failedAt.current < 60 * 60 * 1000) return;
      running.current = true;
      try {
        await refreshBackupStatus();
        if (!stopped && backupDue(backupStatusStore.getSnapshot(), revision, Date.now(), sessionRevision.current)) {
          const backup = await onExport(controller.signal);
          if (!stopped && await saveBackup(backup, revision, true, controller.signal) === 'saved') sessionRevision.current = backup.revision ?? revision;
        }
      } catch (error) {
        if (!stopped) {
          failedAt.current = Date.now();
          acceptBackupStatus({ ...backupStatusStore.getSnapshot(), error: `Automatic backup did not complete: ${messageOf(error)} Your library is unchanged.` });
        }
      } finally { running.current = false; }
    };
    // Allow startup and recent edits to settle before serializing a potentially large library.
    const first = setTimeout(() => void tick(), 15_000);
    const timer = setInterval(() => void tick(), 60_000);
    return () => { stopped = true; controller.abort(); clearTimeout(first); clearInterval(timer); };
  }, [revision, onExport]);
  return null;
}

export function BackupConfidence({ revision, disabled }: { revision: number; disabled: boolean }) {
  const status = useSyncExternalStore(backupStatusStore.subscribe, backupStatusStore.getSnapshot);
  const [busy, setBusy] = useState(false);
  const preferenceLock = useRef(false);
  const [pendingEnabled, setPendingEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [remind, setRemind] = useState(() => { try { return localStorage.getItem('whats-next:backup-reminder') !== 'off'; } catch { return true; } });
  useEffect(() => { void refreshBackupStatus().catch(err => setError(messageOf(err))); }, []);
  const saved = status.lastSaved;
  let requested: string | null = null;
  try { requested = localStorage.getItem('whats-next:last-backup-request'); } catch { /* Optional metadata. */ }
  const age = saved ? Date.now() - Date.parse(saved.at) : Infinity;
  return <div className="backup-confidence">
    <p><strong>{saved ? `Last confirmed file backup: ${new Date(saved.at).toLocaleString()}` : 'No confirmed file backup recorded on this device.'}</strong></p>
    {saved && <p className="helper">{revision === saved.revision ? `Recorded revision: ${saved.revision}. Keep and verify the file before relying on it.` : 'The library revision differs from the last backup.'}</p>}
    {!window.whatsNextBackups && requested && <p className="helper">Last browser download requested: {new Date(requested).toLocaleString()}. Check your downloads to confirm it was saved.</p>}
    <label className="setting-row"><span><strong>Backup reminder</strong><small>Show a quiet reminder here after seven days without a confirmed file backup. Device-only preference.</small></span><input type="checkbox" checked={remind} disabled={disabled} onChange={e => { setRemind(e.target.checked); try { localStorage.setItem('whats-next:backup-reminder', e.target.checked ? 'on' : 'off'); } catch { /* The toggle still works this session. */ } }} /></label>
    {remind && age > 7 * 86400000 && <p className="helper" role="status">Keep a current backup outside the app folder. {saved ? 'Your last confirmed backup is over a week old.' : 'Export a backup and check that the file is safely stored.'}</p>}
    {status.available ? <><label className="setting-row"><span><strong>Automatic local backups</strong><small>Keep the latest seven copies in Data/Backups/Automatic, at most hourly after changes, while this app is open.</small></span><input type="checkbox" checked={pendingEnabled ?? status.enabled} disabled={disabled} aria-disabled={busy} onClick={event => { if (preferenceLock.current) event.preventDefault(); }} onChange={event => {
      if (preferenceLock.current) return;
      const nextEnabled = event.currentTarget.checked;
      preferenceLock.current = true; setPendingEnabled(nextEnabled); setBusy(true); setError('');
      // Only this control is optimistic. The scheduler still reads the committed native status.
      void configureAutomaticBackups(nextEnabled).catch(err => setError(messageOf(err))).finally(() => {
        preferenceLock.current = false; setPendingEnabled(null); setBusy(false);
      });
    }} /></label>{busy && <p role="status">Saving automatic backup preference…</p>}<p className="helper">Off by default. This folder-local choice is never enabled by an imported library backup. Moving the whole app folder also moves this choice. These files help recover mistakes, but do not protect against disk failure or deleting the app folder.</p></> : <p className="helper">Automatic file backups are available in the Windows portable-folder app. Browser users can export a backup below.</p>}
    {(error || status.error) && <p className="error-text" role="alert">{error || status.error}</p>}
  </div>;
}
