import { messageOf } from '../core/errors';
import { useRef, useState } from 'react';
import { ListPlus } from 'lucide-react';
import type { LibraryState, Media } from '../core/types';
import type { PlaylistDestination } from '../core/workflows';
import { Dialog } from './Dialog';
import { useDirtyDismiss } from './useDirtyDismiss';

export function BulkPlaylistDialog({ items, state, initialPlaylistId, onSave, onClose }: {
  initialPlaylistId?: string;
  items: Media[];
  state: LibraryState;
  onSave: (destination: PlaylistDestination) => Promise<void>;
  onClose: () => void;
}) {
  const [creating, setCreating] = useState(!state.playlists.length);
  const [playlistId, setPlaylistId] = useState(initialPlaylistId ?? state.playlists[0]?.id ?? '');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const [error, setError] = useState('');
  const { requestLeave, notice: draftNotice } = useDirtyDismiss(Boolean(name.trim()), working);
  const invalid = !items.length || (creating ? !name.trim() : !playlistId);
  return <Dialog title="Add selected titles to a playlist" onClose={() => requestLeave(onClose)}>
    {draftNotice}
    <p className="muted">{items.length} selected. Existing titles keep their progress and will not be added twice.</p>
    <form onSubmit={(e) => {
      e.preventDefault(); if (working.current || invalid) return; working.current = true; setBusy(true); setError('');
      const destination = creating ? { id: `list:${crypto.randomUUID()}`, name: name.trim() } : { playlistId };
      void onSave(destination).then(onClose).catch((err) => setError(messageOf(err, 'The titles could not be added.'))).finally(() => { working.current = false; setBusy(false); });
    }}>
      <fieldset disabled={busy} className="bulk-fields">
        <div className="inline-actions">
          <button type="button" className="button secondary small" aria-pressed={!creating} disabled={!state.playlists.length} onClick={() => setCreating(false)}>Existing playlist</button>
          <button type="button" className="button secondary small" aria-pressed={creating} onClick={() => setCreating(true)}>New playlist</button>
        </div>
        {creating ? <label>Playlist name<input required maxLength={160} value={name} onChange={(e) => setName(e.target.value)} placeholder="For example, Weekend picks" /></label> : <label>Choose playlist<select value={playlistId} onChange={(e) => setPlaylistId(e.target.value)} required>{state.playlists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}</select></label>}
        <p className="helper">All selected titles save together. Nothing changes if the save fails.</p>
        {error && <p className="error-text" role="alert">{error}</p>}
      </fieldset>
      <div className="dialog-actions"><button type="button" className="button secondary" disabled={busy} onClick={() => requestLeave(onClose)}>Cancel</button><button className="button primary" disabled={invalid} aria-disabled={busy || invalid}><ListPlus size={16}/>{busy ? 'Saving…' : creating ? 'Create playlist & add titles' : 'Add selected titles'}</button></div>
    </form>
  </Dialog>;
}
