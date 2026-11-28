import { messageOf } from '../core/errors';
import { useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import type { LibraryState, Media, Playlist } from '../core/types';
import { resolveMediaId } from '../core/model';
import { libraryStore } from '../core/store';
import { Dialog } from './Dialog';
import { useDirtyDismiss } from './useDirtyDismiss';
import './watch-sites.css';

const COLORS = [
  ['#a99aff', 'Lavender'], ['#78d4be', 'Mint'], ['#f2b982', 'Peach'],
  ['#f097bd', 'Rose'], ['#7ebcfa', 'Sky'], ['#d8ce85', 'Sand'],
];
const SUGGESTIONS = ['Weekend picks', 'Watching together', 'Anime queue', 'Comfort watches'];
const message = (error: unknown) => messageOf(error, 'Your playlist could not be saved. Please try again.');

export function PlaylistEditor({ playlist, onSave, onClose }: {
  playlist?: Playlist;
  onSave: (name: string, description: string, color: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(playlist?.name ?? '');
  const [description, setDescription] = useState(playlist?.description ?? '');
  const [color, setColor] = useState(playlist?.color ?? COLORS[0][0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const working = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const dirty = name !== (playlist?.name ?? '') || description !== (playlist?.description ?? '') || color !== (playlist?.color ?? COLORS[0][0]);
  const { requestLeave, notice: draftNotice } = useDirtyDismiss(dirty, working);
  return <Dialog title={playlist ? 'Edit playlist' : 'New playlist'} onClose={() => requestLeave(onClose)}>
    {draftNotice}
    <p className="muted">{playlist ? 'Update the name, description, or color. Your titles and progress stay unchanged.' : 'Give it a name. You can add titles and customize the rest later.'}</p>
    <form onSubmit={(event) => {
      event.preventDefault();
      if (working.current || !name.trim()) return;
      working.current = true; setBusy(true); setError('');
      void onSave(name.trim(), description.trim(), color).then(onClose).catch((error) => setError(message(error))).finally(() => { working.current = false; setBusy(false); });
    }}>
      <label>Playlist name<input ref={input} autoFocus data-autofocus="true" required maxLength={160} readOnly={busy} placeholder="For example, Weekend picks" value={name} onChange={(event) => setName(event.target.value)} /></label>
      {!playlist && <div className="playlist-suggestions" role="group" aria-label="Playlist name ideas">{SUGGESTIONS.map((suggestion) => <button type="button" className="button secondary small" disabled={busy} key={suggestion} onClick={() => { setName(suggestion); input.current?.focus(); }}>{suggestion}</button>)}</div>}
      <details className="playlist-options" open={playlist ? true : undefined}>
        <summary>Description & color <span className="optional">optional</span></summary>
        <label>Description<textarea maxLength={2000} rows={3} readOnly={busy} placeholder="What belongs in this playlist?" value={description} onChange={(event) => setDescription(event.target.value)} /></label>
        <fieldset className="color-picker" disabled={busy}><legend>Playlist color</legend>{COLORS.map(([value, label]) => <button type="button" key={value} className={value === color ? 'selected' : ''} style={{ background: value }} aria-label={label} title={label} aria-pressed={value === color} onClick={() => setColor(value)} />)}</fieldset>
      </details>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="dialog-actions"><button type="button" className="button secondary" onClick={() => requestLeave(onClose)} disabled={busy}>Cancel</button><button className="button primary" disabled={!name.trim()} aria-disabled={busy || !name.trim()}><Plus size={16} />{busy ? 'Saving…' : playlist ? 'Save playlist' : 'Create playlist'}</button></div>
    </form>
  </Dialog>;
}

export function ListPicker({ media, state, onToggle, onClose }: {
  media: Media;
  state: LibraryState;
  onToggle: (id: string, checked: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const working = useRef(false);
  const newButton = useRef<HTMLButtonElement>(null);
  const quickForm = useRef<HTMLFormElement>(null);
  const canonical = resolveMediaId(state, media) ?? media.id;
  const matches = state.playlists.filter((list) => list.name.toLowerCase().includes(query.trim().toLowerCase()));
  const selectedCount = state.playlists.filter((list) => list.mediaIds.includes(canonical)).length;
  const finish = () => { working.current = false; setBusy(false); };
  const { requestLeave, notice: draftNotice } = useDirtyDismiss(creating && Boolean(name.trim()), working);
  return <Dialog title="Add to playlists" onClose={() => requestLeave(onClose)}>
    {draftNotice}
    <p className="muted">Choose where to save <strong>{media.title}</strong>. Changes save immediately, and watch progress is shared across every playlist.</p>
    {state.playlists.length > 0 && <label>Find a playlist<input type="search" placeholder="Search your playlists" value={query} onChange={(event) => setQuery(event.target.value)} /></label>}
    <div className="list-picker">
      {matches.map((list) => <label className="list-choice" key={list.id}>
        <span className="list-color" style={{ background: list.color }} /><span><strong>{list.name}</strong><small>{list.mediaIds.length} {list.mediaIds.length === 1 ? 'title' : 'titles'}</small></span>
        <input type="checkbox" aria-label={list.name} checked={list.mediaIds.includes(canonical)} aria-disabled={busy} onChange={(event) => {
          if (working.current) return;
          const checked = event.target.checked;
          working.current = true; setBusy(true); setError(''); setNotice('');
          void onToggle(list.id, checked).then(() => setNotice(checked ? `Added to ${list.name}.` : `Removed from ${list.name}. Watch history is unchanged.`)).catch((error) => setError(message(error))).finally(finish);
        }} />
      </label>)}
    </div>
    {!matches.length && <p className="helper">{state.playlists.length ? 'No matching playlists. Try another name or create one below.' : 'No playlists yet. Create your first one below.'}</p>}
    {selectedCount > 0 && <p className="helper">Saved in {selectedCount} {selectedCount === 1 ? 'playlist' : 'playlists'}.</p>}
    {creating && <form ref={quickForm} className="quick-playlist-form" onSubmit={(event) => {
      event.preventDefault();
      if (working.current || !name.trim()) return;
      const title = name.trim();
      if (state.playlists.some((list) => list.name.toLowerCase() === title.toLowerCase())) { setQuery(title); setError('A playlist with that name already exists. Select it above or choose another name.'); return; }
      working.current = true; setBusy(true); setError(''); setNotice('');
      void libraryStore.dispatch({ type: 'createPlaylist', id: `list:${crypto.randomUUID()}`, name: title, media }).then(() => {
        const previous = document.activeElement;
        const returnFocus = quickForm.current?.contains(previous);
        setCreating(false); setName(''); setQuery(''); setNotice(`Created ${title} and added ${media.title}.`);
        if (returnFocus) requestAnimationFrame(() => {
          if (document.activeElement === previous || document.activeElement === document.body) newButton.current?.focus();
        });
      }).catch((error) => setError(message(error))).finally(finish);
    }}>
      <label>Playlist name<input autoFocus required maxLength={160} value={name} readOnly={busy} placeholder="For example, Weekend picks" onChange={(event) => setName(event.target.value)} /></label>
      <div className="inline-actions"><button className="button primary" disabled={!name.trim()} aria-disabled={busy || !name.trim()}>{busy ? 'Saving…' : 'Create & add title'}</button><button type="button" className="button secondary" disabled={busy} onClick={() => requestLeave(() => { setCreating(false); setName(''); setError(''); requestAnimationFrame(() => newButton.current?.focus()); })}>Cancel</button></div>
    </form>}
    {error && <p className="error-text" role="alert">{error}</p>}
    {notice && <p className="success-text" role="status">{notice}</p>}
    <div className="dialog-actions spread"><button ref={newButton} type="button" className="button secondary" disabled={busy || creating} onClick={() => { setName(query.trim()); setCreating(true); setError(''); }}><Plus size={16} />New playlist</button><button type="button" className="button primary" disabled={busy} onClick={() => requestLeave(onClose)}>Done</button></div>
  </Dialog>;
}
