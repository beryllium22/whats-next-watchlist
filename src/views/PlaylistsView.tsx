import { ListsTransfer } from '../backup/ListsTransfer';
import { ChevronRight, FolderHeart, Plus } from 'lucide-react';
import type { Media } from '../core/types';
import { getProgress } from '../core/model';
import type { View, Modal } from '../app-types';
import type { LibraryState } from '../core/types';
import type { Dispatch, SetStateAction } from 'react';
import { shownPlaylistDescription } from '../core/playlist-summary';

interface PlaylistsViewProps {
  state: LibraryState;
  setSelected: Dispatch<SetStateAction<Media | null>>;
  setModal: Dispatch<SetStateAction<Modal>>;
  navigate: (next: View, listId?: string) => void;
}
export function PlaylistsView({ state, setSelected, setModal, navigate }: PlaylistsViewProps) {
  return (
    <>
      <div className="page-title">
        <div>
          <h1>Playlists</h1>
          <p>Organize titles into playlists and track their progress.</p>
        </div>
        <button
          className="button primary"
          onClick={() => {
            setSelected(null);
            setModal('new-playlist');
          }}
        >
          <Plus size={17} />
          New playlist
        </button>
      </div>
      <ListsTransfer overview />
      <div className="playlist-grid">
        {state.playlists.map((list) => {
          const complete = list.mediaIds.filter(
            (id) => getProgress(state, id).status === 'completed',
          ).length;
          return (
            <button
              className="playlist-card"
              key={list.id}
              onClick={() => navigate('playlist', list.id)}
            >
              <div
                className="playlist-art"
                style={{ '--list-color': list.color } as React.CSSProperties}
              >
                {list.mediaIds
                  .slice(0, 3)
                  .map((id, i) =>
                    state.media[id]?.imageUrl ? (
                      <img
                        style={{ '--i': i } as React.CSSProperties}
                        key={id}
                        src={state.media[id].imageUrl}
                        alt=""
                        loading="lazy"
                      />
                    ) : null,
                  )}
                <FolderHeart size={49} strokeWidth={1} />
              </div>
              <div className="playlist-card-copy">
                <span className="list-color" style={{ background: list.color }} />
                <h3>{list.name}</h3>
                <ChevronRight size={18} />
                <p>{shownPlaylistDescription(list.description, 'Saved titles in this list.')}</p>
                <small>
                  {list.mediaIds.length} {list.mediaIds.length === 1 ? 'title' : 'titles'}{' '}
                  <span>·</span> {complete} completed
                </small>
                <div className="progress-track">
                  <i
                    style={{
                      background: list.color,
                      width: `${list.mediaIds.length ? (complete / list.mediaIds.length) * 100 : 0}%`,
                    }}
                  />
                </div>
              </div>
            </button>
          );
        })}
        <button
          className="new-playlist-card"
          onClick={() => {
            setSelected(null);
            setModal('new-playlist');
          }}
        >
          <Plus size={28} />
          <strong>Create a playlist</strong>
          <span>Group titles you want to watch together.</span>
        </button>
      </div>
    </>
  );
}
