import { messageOf } from '../core/errors';
import { posterSize } from '../core/appearance';
import { useEffect, useId, useRef, useState } from 'react';
import './settings.css';
import './settings-simplicity.css';
import { Download, Upload, ExternalLink, Volume2, ShieldCheck, Film } from 'lucide-react';
import type { Media, Settings } from '../core/types';
import { Dialog } from './Dialog';
import { useDirtyDismiss } from './useDirtyDismiss';
import { primeSound } from './Celebration';
import { MAX_ARCHIVE_BYTES, parseBackupFile } from '../core/backup-file';
import { WatchSitesManager } from './WatchSites';
import { APP_BUILD, APP_VERSION } from '../version';
import { saveBackup } from '../backup/recovery';
import type { SnapshotBackup } from '../backup/recovery';
import { BackupConfidence } from '../backup/BackupRecovery';
import { ListsTransfer } from '../backup/ListsTransfer';
export { PlaylistEditor, ListPicker } from './PlaylistDialogs';

export function CustomEditor({
  onSave,
  onClose,
}: {
  onSave: (media: Media) => Promise<void>;
  onClose: () => void;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [kind, setKind] = useState<Media['kind']>('custom');
  const [total, setTotal] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const working = useRef(false);
  const { requestLeave, notice: draftNotice } = useDirtyDismiss(Boolean(title.trim() || description.trim() || total || kind !== 'custom'), working);
  return (
    <Dialog title="Add custom title" onClose={() => requestLeave(onClose)}>
      {draftNotice}
      <p className="muted">
        Track a show the catalog is missing, a video series, a course, or a podcast. Only a title is required.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (working.current || !title.trim()) return;
          working.current = true;
          setError('');
          setBusy(true);
          const id = crypto.randomUUID();
          void onSave({
            id: `custom:${id}`,
            providerId: id,
            provider: 'custom',
            title: title.trim(),
            description: description.trim(),
            kind,
            genres: [],
            ...(total ? { totalEpisodes: Number(total) } : {}),
          })
            .then(onClose)
            .catch((err) => setError(messageOf(err)))
            .finally(() => {
              working.current = false;
              setBusy(false);
            });
        }}
      >
        <label>
          Title
          <input
            autoFocus
            data-autofocus="true"
            required
            disabled={busy}
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Name of the show, course, or series"
          />
        </label>
        <div className="form-grid">
          <label>
            Type
            <select disabled={busy} value={kind} onChange={(e) => setKind(e.target.value as Media['kind'])}>
              <option value="custom">Other</option>
              <option value="tv">Series</option>
              <option value="anime">Anime</option>
              <option value="movie">Movie</option>
            </select>
          </label>
          <label>
            Total episodes / parts <span className="optional">optional</span>
            <input
              type="number"
              min="1"
              max="100000"
              step="1"
              disabled={busy}
              value={total}
              onChange={(e) => setTotal(e.target.value)}
              placeholder="Leave blank if unknown"
            />
          </label>
        </div>
        <label>
          Description <span className="optional">optional</span>
          <textarea
            rows={3}
            maxLength={3000}
            disabled={busy}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What is it about?"
          />
        </label>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="button secondary" disabled={busy} onClick={() => requestLeave(onClose)}>
            Cancel
          </button>
          <button className="button primary" disabled={!title.trim()} aria-disabled={busy || !title.trim()}>
            <Film size={16} />
            {busy ? 'Saving…' : 'Add to my library'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function SettingsDialog({
  settings,
  token,
  initialCategory = 'Appearance',
  revision,
  onSettings,
  onToken,
  onExport,
  onImport,
  onClose,
}: {
  settings: Settings;
  token: string;
  revision?: number;
  initialCategory?: 'Appearance' | 'Backup' | 'Files & portability' | 'Watch sites' | 'Catalogs & ratings';
  onSettings: (patch: Partial<Settings>) => Promise<void>;
  onToken: (token: string) => void;
  onExport: (signal?: AbortSignal) => Promise<SnapshotBackup>;
  onImport: (file: Blob, signal?: AbortSignal, previewRevision?: number) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(token);
  const [pendingSettings, setPendingSettings] = useState<Array<{ id: number; patch: Partial<Settings> }>>([]);
  const settingsRequest = useRef(0);
  const shownSettings = pendingSettings.reduce((value, pending) => ({ ...value, ...pending.patch }), settings);
  const categories = ['Appearance', 'Watch sites', 'Catalogs & ratings', 'Files & portability', 'About'] as const;
  const categoryLabel = (name: string) => name === 'Catalogs & ratings' ? 'Catalogs' : name === 'Files & portability' ? 'Files' : name;
  const [category, setCategory] = useState<string>(initialCategory === 'Backup' ? 'Files & portability' : initialCategory);
  const [catalogSetupOpen, setCatalogSetupOpen] = useState(initialCategory === 'Catalogs & ratings');
  const [recoveryOpen, setRecoveryOpen] = useState(initialCategory === 'Backup');
  const categoryId = useId();
  const [tokenMessage, setTokenMessage] = useState('');
  const [settingsError, setSettingsError] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [importFile, setImportFile] = useState<File | null>(null);
  const [operation, setOperation] = useState<'export' | 'native-save' | 'import' | 'preview' | null>(null);
  const [preview, setPreview] = useState<{ titles: number; playlists: number; history: number; revision?: number } | null>(null);
  const backupController = useRef<AbortController | null>(null);
  const [backupBusy, setBusy] = useState(false);
  const [listsBusy, setListsBusy] = useState(false);
  const busy = backupBusy || listsBusy;
  const file = useRef<HTMLInputElement>(null);
  const cancelImport = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (importFile) cancelImport.current?.focus(); }, [importFile]);
  const change = (patch: Partial<Settings>) => {
    if (backupController.current) return;
    setSettingsError('');
    const id = ++settingsRequest.current;
    setPendingSettings((pending) => [...pending, { id, patch }]);
    void onSettings(patch)
      .catch((err) => setSettingsError(messageOf(err)))
      .finally(() => setPendingSettings((pending) => pending.filter((item) => item.id !== id)));
  };
  return (
    <Dialog title="Settings" onClose={() => { if (!busy) onClose(); }} wide>
      <div className="settings-layout settings-simplified">
        <nav className="settings-navigation" aria-label="Settings categories">
          {categories.map((name) => <button key={name} type="button" className="button secondary" aria-current={category === name ? 'page' : undefined} disabled={busy || Boolean(importFile)} onClick={() => setCategory(name)}>{categoryLabel(name)}</button>)}
        </nav>
        <div className="settings-category-select">
          <label htmlFor={categoryId}>Settings category</label>
          <select id={categoryId} value={category} disabled={busy || Boolean(importFile)} onChange={(event) => setCategory(event.target.value)}>{categories.map((name) => <option key={name} value={name}>{categoryLabel(name)}</option>)}</select>
        </div>
        <div className="settings-content">
        <div hidden={category !== 'Appearance'}>
      <fieldset className="settings-section appearance-fields" disabled={busy}>
        <legend className="visually-hidden">Appearance</legend>
        <p className="settings-autosave">Changes save automatically.</p>
        <div className="settings-everyday-grid">
        <div className="setting-row">
          <div>
            <strong>Theme</strong>

          </div>
          <select
            aria-label="Theme"
            value={shownSettings.theme}
            onChange={(e) => change({ theme: e.target.value as Settings['theme'] })}
          >
            <option value="dark">Dark</option>
            <option value="light">Light</option>
            <option value="system">Use device setting</option>
            <option value="oled">OLED · true black</option>
          </select>
        </div>
        <div className="setting-row">
          <div><strong>Accent color</strong></div>
          <select aria-label="Accent color" value={shownSettings.accent ?? 'violet'} onChange={(e) => change({ accent: e.target.value as Settings['accent'] })}>
            <option value="violet">Violet</option><option value="mint">Mint</option><option value="blue">Ocean blue</option><option value="rose">Rose</option><option value="amber">Amber</option>
          </select>
        </div>
        <div className="setting-row">
          <div><strong>Poster size</strong></div>
          <select aria-label="Poster size" value={posterSize(shownSettings)} onChange={(e) => change({ posterSize: e.target.value as Settings['posterSize'] })}>
            <option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option>
          </select>
        </div>
        </div>
        {shownSettings.theme === 'oled' && <>
          <p className="helper">True black with dimmer static highlights, not artwork. Helps reduce OLED wear, but cannot prevent burn-in. Keep your panel’s protection enabled.</p>
        </>}
        <label className="setting-row">
          <span><strong>Reduce motion</strong><small>Less animation and scrolling motion. Device preferences are always respected.</small></span>
          <input type="checkbox" checked={shownSettings.reducedMotion ?? false} onChange={(e) => change({ reducedMotion: e.target.checked })}/>
        </label>
        <button className="text-button settings-reset" onClick={() => change({ theme: 'dark', accent: 'violet', posterSize: 'medium', reducedMotion: false })}>Reset appearance</button>
        <details className="milestone-effects"><summary>Milestone effects</summary>
        <label className="setting-row">
          <span>
            <strong>Celebrate milestones</strong>
            <small>Confetti when you reach a milestone.</small>
          </span>
          <input
            type="checkbox"
            checked={shownSettings.celebrationsEnabled}
            onChange={(e) => change({ celebrationsEnabled: e.target.checked })}
          />
        </label>
        <label className="setting-row">
          <span>
            <strong>
              <Volume2 size={15} /> Achievement sound
            </strong>
            <small>A short milestone chime.</small>
          </span>
          <input
            type="checkbox"
            checked={shownSettings.soundEnabled}
            onChange={(e) => {
              if (e.target.checked) primeSound();
              change({ soundEnabled: e.target.checked });
            }}
          />
        </label>
        </details>
        {settingsError && <p className="error-text" role="alert">{settingsError}</p>}
      </fieldset>
        </div>
        <div hidden={category !== 'Watch sites'}><WatchSitesManager /></div>
        <div hidden={category !== 'Catalogs & ratings'}>
      <section className="settings-section">
        <h3>Catalog sources</h3>
        <p className="helper">Information and artwork—not streaming links.</p>
        <p>
          <span className="connection-dot" /> <strong>TVmaze is ready.</strong> TV and anime, no account needed.
        </p>
        <details className="catalog-setup" open={catalogSetupOpen} onToggle={event => setCatalogSetupOpen(event.currentTarget.open)}>
          <summary>Connect or update TMDB</summary>
          <p className="helper">Optional movie catalog · your own free token.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onToken(draft.trim());
            setTokenMessage(
              draft.trim()
                ? 'Token set for this session. Choose TMDB in Discover to check it.'
                : 'TMDB token removed.',
            );
          }}
        >
          <label>
            TMDB API Read Access Token <span className="optional">optional</span>
            <input
              type="password"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Paste your own Read Access Token"
              autoComplete="off"
              spellCheck={false}
              maxLength={4096}
            />
          </label>
          <p className="helper">
            Session only: cleared when the app closes or reloads. Never saved in your library, backups, or build.
          </p>
          <div className="inline-actions">
            <button className="button secondary" type="submit">
              {token ? 'Update token' : 'Connect TMDB'}
            </button>
            {token && (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setDraft('');
                  onToken('');
                  setTokenMessage('TMDB token removed.');
                }}
              >
                Disconnect
              </button>
            )}
            <a
              href="https://www.themoviedb.org/settings/api"
              target="_blank"
              rel="noopener noreferrer"
            >
              Get a token <ExternalLink size={13} />
            </a>
          </div>
          {tokenMessage && <p className="success-text" role="status">{tokenMessage}</p>}
        </form>
        </details>
        <h3>Ratings</h3>
        <p className="helper">Provider ratings keep their own scales. Optional OMDb ratings are in each title’s details and use your own session-only key.</p>
      </section>
        </div>
        <div hidden={category !== 'Files & portability'}>
      <section className="settings-section" aria-label="Move your library">
        <h3>{window.whatsNextBackups ? 'Take your app with you' : 'Keep your library'}</h3>
        <p>{window.whatsNextBackups
          ? 'Close Whats Next, then copy the entire portable folder, including Data. Your lists, progress, history, and settings travel with it.'
          : 'Your library is stored in this browser profile. To move everything to another browser or device, use a full backup under Advanced recovery.'}</p>

      </section>
      <ListsTransfer disabled={backupBusy || Boolean(importFile)} onBusyChange={setListsBusy} />
      <details className="advanced-recovery" open={recoveryOpen} onToggle={event => setRecoveryOpen(event.currentTarget.open)}>
        <summary onClick={event => { if (backupBusy || importFile) event.preventDefault(); }} aria-disabled={backupBusy || Boolean(importFile)}>Advanced recovery</summary>
      <section className="settings-section">
        <h3>Full backup & restore</h3>
        <BackupConfidence revision={revision ?? 0} disabled={busy || Boolean(importFile)} />
        <p className="muted">
          Optional recovery files include progress and history. Import replaces this library after a preview.
        </p>
        <div className="inline-actions">
          <button
            className="button secondary"
            disabled={busy}
            onClick={() => {
              if (backupController.current) return;
              const controller = new AbortController(); backupController.current = controller;
              setBusy(true); setOperation('export'); setError(''); setMessage('');
              void onExport(controller.signal).then(async (backup) => {
                const result = await saveBackup(backup, revision ?? 0, false, controller.signal, () => setOperation('native-save'));
                setMessage(result === 'saved' ? 'Backup file saved. Keep a separate copy somewhere safe.' : result === 'canceled' ? 'Save canceled. No new backup file was saved.' : 'Backup download started. Check your downloads to confirm the file was saved.');
              }).catch((err) => setError(messageOf(err, 'The backup operation could not be completed.'))).finally(() => {
                backupController.current = null; setBusy(false); setOperation(null);
              });
            }}
          >
            <Download size={16} />
            {operation === 'export' ? 'Preparing backup…' : operation === 'native-save' ? 'Saving backup…' : 'Export backup'}
          </button>
          <button className="button secondary" disabled={busy} onClick={() => file.current?.click()}>
            <Upload size={16} />
            Import backup
          </button>
        </div>
        <input
          ref={file}
          type="file"
          accept="application/json,.json,application/x-whats-next-backup,.wnbackup"
          disabled={busy}
          className="visually-hidden"
          aria-label="Import backup file"
          onChange={(e) => {
            const selected = e.target.files?.[0];
            e.target.value = '';
            if (!selected || backupController.current) return;
            setError(''); setMessage(''); setImportFile(null); setPreview(null);
            if (selected.size > MAX_ARCHIVE_BYTES) {
              setError(`This file exceeds the ${MAX_ARCHIVE_BYTES / (1024 * 1024)} MiB safe restore limit. Your library was not changed. Keep the original backup and app Data folder; use a smaller library copy or a future staged-import tool.`);
              return;
            }
            // Validate before showing the replacement preview. No persistent state changes here.
            const controller = new AbortController(); backupController.current = controller;
            const previewRevision = revision;
            setBusy(true); setOperation('preview');
            void parseBackupFile(selected, controller.signal).then((incoming) => {
              if (controller.signal.aborted) return;
              setPreview({ titles: Object.keys(incoming.media).length, playlists: incoming.playlists.length, history: incoming.history.length, revision: previewRevision });
              setImportFile(selected);
            }).catch(err => setError(messageOf(err, 'This backup could not be previewed. Your library was not changed.'))).finally(() => {
              backupController.current = null; setBusy(false); setOperation(null);
            });
          }}
        />
        <p className="helper">Small libraries use JSON. Larger libraries automatically use a streamed .wnbackup archive; both preserve your titles, notes, playlists, progress, history, and saved sites.</p>
        {importFile && preview && (
          <div className="inline-alert" role="group" aria-label="Confirm backup replacement">
            <strong>Replace this library with the backup?</strong>
            <p>
              Selected: {importFile.name}. This backup contains {preview.titles} {preview.titles === 1 ? 'title' : 'titles'}, {preview.playlists} {preview.playlists === 1 ? 'playlist' : 'playlists'}, and {preview.history} history {preview.history === 1 ? 'record' : 'records'}. Your current library, playlists, history, episode checklists, rewatch sessions, saved views, and watch sites will be replaced.
              Export a copy first to keep them. The entire file will be validated before anything changes.
            </p>
            <div className="inline-actions">
              <button ref={cancelImport} className="button secondary" onClick={() => { setImportFile(null); setPreview(null); }} disabled={busy}>Cancel</button>
              <button className="button danger" disabled={busy} onClick={() => {
                if (backupController.current) return;
                const controller = new AbortController(); backupController.current = controller;
                setBusy(true); setOperation('import'); setError(''); setMessage('');
                void onImport(importFile, controller.signal, preview.revision).then(() => {
                  setImportFile(null); setPreview(null); setMessage('Your library was restored.');
                }).catch((err) => setError(messageOf(err, 'The backup operation could not be completed.'))).finally(() => {
                  backupController.current = null; setBusy(false); setOperation(null);
                });
              }}>{operation === 'import' ? 'Restoring…' : 'Replace from backup'}</button>
            </div>
          </div>
        )}
        {backupBusy && <div><p role="status">{operation === 'native-save' ? 'Use Cancel in the save dialog to cancel. Once confirmed, the file write cannot be canceled.' : operation === 'export' ? 'Preparing your backup…' : operation === 'preview' ? 'Validating the backup preview…' : 'Reading and validating your backup…'}</p>{operation !== 'native-save' && <button type="button" className="text-button" onClick={() => backupController.current?.abort()}>Cancel backup operation</button>}</div>}
        {message && <p className="success-text" role="status">{message}</p>}
        {error && <p className="error-text" role="alert">{error}</p>}
        <p className="helper">
          <ShieldCheck size={14} /> Keep a backup outside the app folder too. Deleting the folder
          or clearing browser data removes its library. Backups include your saved links and notes and are not encrypted.
        </p>
      </section>
      </details>
        </div>
        <div hidden={category !== 'About'}>
      <section className="settings-section credits">
        <h3>About Whats Next</h3>
        <p><strong>Version {APP_VERSION}</strong> · Local-first watchlists</p>
        <p data-testid="build-identity">{APP_BUILD.label} · {APP_BUILD.source ? `Source ${APP_BUILD.source.slice(0, 12)}` : 'Source revision unavailable'}</p>
        <p className="helper">The version number alone does not identify a build. Publication status is not checked by the app.</p>

        <h3>Credits & data sources</h3>
        <p>
          Television data provided by{' '}
          <a href="https://www.tvmaze.com" target="_blank" rel="noopener noreferrer">
            TVmaze
          </a>
          , licensed under{' '}
          <a
            href="https://creativecommons.org/licenses/by-sa/4.0/"
            target="_blank"
            rel="noopener noreferrer"
          >
            CC BY-SA
          </a>
          . Artwork belongs to its respective owners.
        </p>
        <a
          className="tmdb-logo"
          href="https://www.themoviedb.org"
          target="_blank"
          rel="noopener noreferrer"
          aria-label="The Movie Database"
        >
          <img src="./tmdb-logo.svg" alt="TMDB" />
        </a>
        <p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
        <p>
          Catalogs may have gaps or different season groupings. Descriptions and
          ratings come from the selected provider; the app does not stream media or check availability on your saved sites.
        </p>
      </section>

        </div>
        </div>
      </div>
      <div className="dialog-actions">
        <button className="button primary" disabled={busy} onClick={onClose}>
          Done
        </button>
      </div>
    </Dialog>
  );
}


