import { messageOf } from '../core/errors';
import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ExternalLink, Globe, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { libraryStore } from '../core/store';
import { resolveMediaId } from '../core/model';
import { emptyWatchSites, WatchSitesConflict } from '../core/watch-sites';
import type { WatchLinkSnapshot, WatchSite, WatchSitesAction } from '../core/watch-sites';
import type { Media } from '../core/types';
import { normalizeSearchUrl, normalizeWatchUrl, watchDestination } from '../../electron/watch-url.mjs';
import './watch-sites.css';

const EMPTY = emptyWatchSites();
const errorMessage = (error: unknown) => messageOf(error, 'The change could not be saved. Please try again.');
const isWatchConflict = (error: unknown) => error instanceof WatchSitesConflict
  || (error instanceof Error && error.cause instanceof WatchSitesConflict);
const blankSite = (): WatchSite => ({ id: `site:${crypto.randomUUID()}`, name: '', url: '' });
type SiteEditBaseline = { site: WatchSite | null; preferred: boolean; preferredSiteId: string | null };
type SiteRemoval = NonNullable<Extract<WatchSitesAction, { type: 'removeSite' }>['expected']>;
type TitleLinkDraft = { url: string; baseline: WatchLinkSnapshot };

export function WatchSitesManager() {
  const { state, ready } = useSyncExternalStore(libraryStore.subscribe, libraryStore.getSnapshot);
  const sites = state.watchSites ?? EMPTY;
  const [editing, setEditing] = useState<WatchSite | null>(null);
  const [preferred, setPreferred] = useState(false);
  const [baseline, setBaseline] = useState<SiteEditBaseline | null>(null);
  const [editConflict, setEditConflict] = useState(false);
  const [removing, setRemoving] = useState<SiteRemoval | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLFormElement>(null);
  const editorReturnFocus = useRef<{ previous: Element; siteId: string } | null>(null);
  const errorId = useId();
  const [invalidField, setInvalidField] = useState<'website' | 'search' | null>(null);

  const run = async (action: WatchSitesAction, success: string): Promise<boolean> => {
    if (working.current) return false;
    working.current = true;
    setBusy(true);
    setError('');
    setInvalidField(null);
    setMessage('');
    try {
      await libraryStore.dispatch({ type: 'watchSites', action });
      setMessage(success);
      return true;
    } catch (error) {
      if (isWatchConflict(error)) {
        await libraryStore.refresh();
        const refreshError = libraryStore.getSnapshot().error;
        if (refreshError) { setError(refreshError); return false; }
        if (action.type === 'saveSite') setEditConflict(true);
        if (action.type === 'removeSite') setRemoving(null);
      }
      setError(errorMessage(error));
      return false;
    }
    finally { working.current = false; setBusy(false); }
  };
  // A requestAnimationFrame can precede React's concurrent commit. Restore only
  // after the editor was actually removed and the destination ref is attached.
  useLayoutEffect(() => {
    if (editing) return;
    const pending = editorReturnFocus.current;
    editorReturnFocus.current = null;
    if (!pending || (document.activeElement !== pending.previous && document.activeElement !== document.body)) return;
    if (editButton.current && !editButton.current.disabled) editButton.current.focus();
    else {
      const row = Array.from(listRef.current?.querySelectorAll<HTMLElement>('.watch-site-row') ?? []).find((entry) => entry.dataset.siteId === pending.siteId);
      row?.querySelector<HTMLElement>('button')?.focus();
    }
  }, [editing]);
  const finishEditing = () => {
    if (working.current) return;
    const previous = document.activeElement;
    editorReturnFocus.current = previous && editing && editorRef.current?.contains(previous)
      ? { previous, siteId: editing.id }
      : null;
    setEditing(null);
    setBaseline(null);
    setEditConflict(false);
  };
  const openEditor = (site: WatchSite | null) => {
    if (working.current) return;
    const isPreferred = site ? sites.preferredSiteId === site.id : sites.sites.length === 0;
    setBaseline({ site: site ? { ...site } : null, preferred: isPreferred, preferredSiteId: sites.preferredSiteId });
    setEditing(site ? { ...site } : blankSite());
    setPreferred(isPreferred);
    setEditConflict(false);
    setRemoving(null); setError(''); setInvalidField(null); setMessage('');
  };
  const latestSite = editing ? sites.sites.find((site) => site.id === editing.id) : undefined;
  const reviewLatestSite = () => {
    if (!editing || !baseline || working.current || (baseline.site ? !latestSite : latestSite)) return;
    const before = baseline.site;
    const isPreferred = latestSite ? sites.preferredSiteId === latestSite.id : sites.sites.length === 0;
    if (before && latestSite) setEditing({
      id: editing.id,
      name: editing.name === before.name ? latestSite.name : editing.name,
      url: editing.url === before.url ? latestSite.url : editing.url,
      searchUrl: (editing.searchUrl ?? '') === (before.searchUrl ?? '') ? latestSite.searchUrl : editing.searchUrl,
    });
    if (preferred === baseline.preferred) setPreferred(isPreferred);
    setBaseline({ site: latestSite ? { ...latestSite } : null, preferred: isPreferred, preferredSiteId: sites.preferredSiteId });
    setEditConflict(false); setError('');
  };
  return (
    <section className="settings-section watch-sites" aria-label="Watch sites">
      <h3><Globe size={18} /> Watch sites</h3>
      <p className="muted">Save any website you use to watch, including a personal media server. Your links open in your browser, not inside Whats Next.</p>
      {!sites.sites.length && !editing && <p className="helper">No sites yet. Add a name and address to get started.</p>}
      <div ref={listRef} className="watch-site-list">
        {sites.sites.map((site) => (
          <div className="watch-site-row" key={site.id} data-site-id={site.id}>
            <div className="watch-site-label"><strong>{site.name}</strong><small>{new URL(site.url).host}{sites.preferredSiteId === site.id ? ' · Preferred' : ''}</small></div>
            <div className="inline-actions">
              <a className="button secondary small" href={site.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${site.name}`}><ExternalLink size={15} /> Open</a>
              <button type="button" className="button secondary small" aria-disabled={busy} aria-label={`Prefer ${site.name}`} aria-pressed={sites.preferredSiteId === site.id} onClick={() => { void run({ type: 'setPreferred', id: sites.preferredSiteId === site.id ? null : site.id, expectedPreferredSiteId: sites.preferredSiteId }, 'Preferred watch site updated.'); }}><Star size={15} fill={sites.preferredSiteId === site.id ? 'currentColor' : 'none'} /></button>
              <button type="button" className="button secondary small" aria-disabled={busy} aria-label={`Edit ${site.name}`} onClick={() => openEditor(site)}><Pencil size={15} /></button>
              <button type="button" className="button secondary small" aria-disabled={busy} aria-label={`Remove ${site.name}`} onClick={() => { if (working.current) return; setRemoving({ site: { ...site }, preferred: sites.preferredSiteId === site.id, links: sites.links.filter((link) => link.siteId === site.id) }); setError(''); }}><Trash2 size={15} /></button>
            </div>
            {removing?.site.id === site.id && <div className="inline-alert watch-site-confirm" role="alert">
              <strong>Remove {removing.site.name}?</strong>
              <p>This also removes {removing.links.length} saved title {removing.links.length === 1 ? 'link' : 'links'} for this site. Your playlists and watch history stay unchanged.</p>
              <div className="inline-actions">
                <button type="button" className="button secondary small" aria-disabled={busy} onClick={() => { if (!working.current) setRemoving(null); }}>Keep site</button>
                <button type="button" className="button danger small" aria-disabled={busy} onClick={(event) => {
                  if (working.current) return;
                  const trigger = event.currentTarget;
                  const index = sites.sites.findIndex((entry) => entry.id === site.id);
                  void run({ type: 'removeSite', id: site.id, expected: removing }, 'Watch site removed.').then((saved) => {
                    if (!saved) return;
                    const previous = document.activeElement;
                    const returnFocus = previous === trigger || previous === document.body;
                    setRemoving(null);
                    if (editing?.id === site.id) finishEditing();
                    if (returnFocus) requestAnimationFrame(() => {
                      if (document.activeElement !== previous && document.activeElement !== document.body) return;
                      const rows = listRef.current?.querySelectorAll<HTMLElement>('.watch-site-row');
                      const next = rows?.[index] ?? rows?.[index - 1];
                      (next?.querySelector<HTMLElement>('button') ?? editButton.current)?.focus();
                    });
                  });
                }}>Remove site</button>
              </div>
            </div>}
          </div>
        ))}
      </div>
      {!editing && <button ref={editButton} type="button" className="button secondary" disabled={!ready || sites.sites.length >= 100} aria-disabled={busy} onClick={() => openEditor(null)}><Plus size={16} /> Add watch site</button>}
      {editing && baseline && <form ref={editorRef} className="watch-site-editor" onSubmit={(event) => {
        event.preventDefault();
        if (working.current || editConflict) return;
        setInvalidField(null);
        let field: 'website' | 'search' = 'website';
        try {
          const url = normalizeWatchUrl(editing.url);
          field = 'search';
          const searchUrl = normalizeSearchUrl(editing.searchUrl ?? '', url);
          const site = { id: editing.id, name: editing.name.trim(), url, ...(searchUrl ? { searchUrl } : {}) };
          const preferenceEdit = baseline.site && preferred === baseline.preferred ? undefined : preferred;
          const expected = { site: baseline.site, preferredSiteId: preferenceEdit ? baseline.preferredSiteId : preferenceEdit === false && baseline.preferred ? baseline.preferredSiteId : undefined };
          void run({ type: 'saveSite', site, preferred: preferenceEdit, expected }, 'Watch site saved.').then((saved) => { if (saved) finishEditing(); });
        } catch (error) { setInvalidField(field); setError(errorMessage(error)); }
      }}>
        <fieldset aria-busy={busy} className="watch-site-fields">
          <legend>{baseline.site ? 'Edit watch site' : 'Add a watch site'}</legend>
          <div className="form-grid">
            <label>Site name<input readOnly={busy} autoFocus required maxLength={80} value={editing.name} placeholder="My media server" onChange={(event) => setEditing({ ...editing, name: event.target.value })} /></label>
            <label>Website address<input readOnly={busy} aria-invalid={invalidField === 'website'} aria-describedby={invalidField === 'website' ? errorId : undefined} required inputMode="url" autoCapitalize="none" spellCheck={false} autoComplete="off" maxLength={2048} value={editing.url} placeholder="https://example.com" onChange={(event) => setEditing({ ...editing, url: event.target.value })} /></label>
          </div>
          <label>Search address <span className="optional">optional</span><input readOnly={busy} aria-invalid={invalidField === 'search'} aria-describedby={invalidField === 'search' ? errorId : undefined} inputMode="url" autoCapitalize="none" spellCheck={false} autoComplete="off" maxLength={2048} value={editing.searchUrl ?? ''} placeholder="https://example.com/search?q={title}" onChange={(event) => setEditing({ ...editing, searchUrl: event.target.value })} /></label>
          <p className="helper">To search this site from any title, paste its search address and replace the search words with <code>{'{title}'}</code>. Leave this blank to open the website instead.</p>
          <label className="watch-site-check"><input type="checkbox" aria-disabled={busy} checked={preferred} onChange={(event) => { if (!working.current) setPreferred(event.target.checked); }} /> Make this my preferred site</label>
          <p className="helper">Addresses without a prefix use HTTPS. For a local server, enter its full address, such as http://localhost:8096.</p>
        </fieldset>
          {editConflict && <div className="inline-alert">
            {baseline.site && !latestSite ? <p>This watch site was removed. Your draft is still here if you want to copy it before closing the editor.</p> : <>
              {latestSite && <p>Saved now: {latestSite.name} ({latestSite.url}){latestSite.searchUrl ? `, search: ${latestSite.searchUrl}` : ''}.</p>}
              <p>Preferred now: {sites.sites.find((site) => site.id === sites.preferredSiteId)?.name ?? 'None'}. Reviewing updates fields you did not edit and keeps your draft changes. Nothing saves until you press Save.</p>
              <button type="button" className="button secondary small" onClick={reviewLatestSite}>Review against saved settings</button>
            </>}
          </div>}
          <div className="inline-actions">
            <button className="button primary" aria-disabled={busy} disabled={editConflict || !editing.name.trim() || !editing.url.trim()}>{busy ? 'Saving…' : 'Save watch site'}</button>
            <button type="button" className="button secondary" aria-disabled={busy} onClick={finishEditing}>Cancel</button>
          </div>
      </form>}
      {error && <p id={errorId} className="error-text" role="alert">{error}</p>}
      {message && <p className="success-text" role="status">{message}</p>}
      <p className="helper">Saved links are included in backups. Do not save addresses containing passwords or access tokens. Whats Next does not verify content availability or website safety.</p>
    </section>
  );
}

export function WatchSitesPanel({ media }: { media: Media }) {
  const { state } = useSyncExternalStore(libraryStore.subscribe, libraryStore.getSnapshot);
  const preferences = state.watchSites ?? EMPTY;
  const [chosen, setChosen] = useState('');
  const [manage, setManage] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, TitleLinkDraft>>({});
  const [linkConflict, setLinkConflict] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const working = useRef(false);
  const errorId = useId();
  const titleInput = useRef<HTMLInputElement>(null);
  const [invalidUrl, setInvalidUrl] = useState(false);
  const canonical = resolveMediaId(state, media) ?? media.id;
  const site = preferences.sites.find((site) => site.id === chosen) ?? preferences.sites.find((site) => site.id === preferences.preferredSiteId) ?? preferences.sites[0];
  const direct = site ? preferences.links.find((link) => link.siteId === site.id && link.mediaId === canonical)?.url : undefined;
  const draft = site && Object.hasOwn(drafts, site.id) ? drafts[site.id] : undefined;
  const draftUrl = draft?.url ?? direct ?? '';
  const snapshot = (site: WatchSite): WatchLinkSnapshot => ({ mediaId: canonical, site: { ...site }, url: direct ?? null });
  let destination = site?.url;
  let searchAvailable = false;
  if (site) {
    try { destination = watchDestination(site, media.title, direct); searchAvailable = Boolean(site.searchUrl && !direct); }
    catch { /* A very long title can exceed the URL limit; the site's home address still works. */ }
  }
  const saveLink = async (remove = false) => {
    if (!site || working.current || linkConflict === site.id) return;
    setInvalidUrl(false);
    setMessage('');
    if (!remove) {
      try { normalizeWatchUrl(draftUrl); }
      catch (error) { setInvalidUrl(true); setError(errorMessage(error)); return; }
    }
    const previous = document.activeElement;
    working.current = true;
    setBusy(true); setError(''); setMessage('');
    try {
      const expected = draft?.baseline ?? snapshot(site);
      await libraryStore.dispatch({ type: 'watchSites', media, action: remove
        ? { type: 'removeLink', mediaId: canonical, siteId: site.id, expected }
        : { type: 'saveLink', link: { mediaId: canonical, siteId: site.id, url: draftUrl }, expected } });
      setDrafts((drafts) => { const next = { ...drafts }; delete next[site.id]; return next; });
      setMessage(remove ? 'Title link removed. Watch history is unchanged.' : 'Title link saved in your library.');
      if (remove) requestAnimationFrame(() => {
        if (previous && !previous.isConnected && document.activeElement === document.body) titleInput.current?.focus();
      });
    } catch (error) {
      setError(errorMessage(error));
      if (isWatchConflict(error)) {
        await libraryStore.refresh();
        const refreshError = libraryStore.getSnapshot().error;
        if (refreshError) setError(refreshError);
        else setLinkConflict(site.id);
      }
    }
    finally { working.current = false; setBusy(false); }
  };
  return <section className="watch-sites-panel" aria-label="Where to watch">
    <div className="section-heading"><div><h3>Where to watch</h3></div><button type="button" className="text-button" aria-expanded={manage} onClick={() => setManage(!manage)}>{manage ? 'Hide site settings' : 'Manage watch sites'}</button></div>
    {site && destination ? <>
      <div className="watch-launch">
        <label>Watch site<select value={site.id} disabled={busy} onChange={(event) => { setChosen(event.target.value); setError(''); setInvalidUrl(false); setMessage(''); }}>{preferences.sites.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}{entry.id === preferences.preferredSiteId ? ' · Preferred' : ''}</option>)}</select></label>
        <a className="button primary" href={destination} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} />{direct ? `Open title on ${site.name}` : searchAvailable ? `Search ${site.name}` : `Open ${site.name}`}</a>
      </div>
      <p className="helper watch-destination">Opens {new URL(destination).host} in your browser. Opening a link does not update your progress.</p>
      <details className="watch-link-details"><summary>Title link <span className="optional">optional</span></summary>
        <form onSubmit={(event) => { event.preventDefault(); void saveLink(); }}>
          <label>Title link<input ref={titleInput} aria-invalid={invalidUrl} aria-describedby={invalidUrl ? errorId : undefined} inputMode="url" autoCapitalize="none" spellCheck={false} autoComplete="off" readOnly={busy} maxLength={2048} value={draftUrl} placeholder={`${new URL(site.url).origin}/…`} onChange={(event) => {
            const url = event.target.value;
            setDrafts((prev) => ({ ...prev, [site.id]: { url, baseline: prev[site.id]?.baseline ?? snapshot(site) } }));
          }} /></label>
          <p className="helper">Paste this show's page on {site.name} to skip its homepage or search. The same link follows this title across your playlists.</p>
          {linkConflict === site.id && <div className="inline-alert">
            <p>Saved link on {site.name}: {direct ?? 'None'}. Review it before saving or removing anything.</p>
            <button type="button" className="button secondary small" onClick={() => {
              if (working.current) return;
              setDrafts((prev) => {
                if (!prev[site.id]) return prev;
                return { ...prev, [site.id]: { ...prev[site.id], baseline: snapshot(site) } };
              });
              setLinkConflict(null);
              setError('');
            }}>{draft ? 'Review and keep my draft' : 'Use current saved link'}</button>
          </div>}
          <div className="inline-actions"><button className="button secondary small" disabled={linkConflict === site.id || !(draftUrl).trim()} aria-disabled={busy}>{busy ? 'Saving…' : 'Save title link'}</button>{direct && <button type="button" className="text-button" disabled={linkConflict === site.id} aria-disabled={busy} onClick={() => { void saveLink(true); }}>Remove title link</button>}</div>
        </form>
      </details>
    </> : <p className="muted">Add your preferred websites to open them from any title. Use Manage watch sites to save your first one.</p>}
    {error && <p id={errorId} className="error-text" role="alert">{error}</p>}
    {message && <p className="success-text" role="status">{message}</p>}
    {manage && <WatchSitesManager />}
  </section>;
}
