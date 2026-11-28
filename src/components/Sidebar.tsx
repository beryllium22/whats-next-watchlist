import {
  Compass,
  FolderHeart,
  History,
  Library,
  Play,
  Plus,
  Settings2,
  ShieldCheck,
  Trophy,
} from 'lucide-react';
import type { Media } from '../core/types';
import { getStats } from '../core/model';
import { APP_VERSION } from '../version';
import type { View, Modal } from '../app-types';
import type { LibraryState } from '../core/types';
import type { Dispatch, SetStateAction } from 'react';

interface SidebarProps {
  view: View;
  navigate: (next: View, listId?: string) => void;
  stats: ReturnType<typeof getStats>;
  state: LibraryState;
  activePlaylist: string;
  setSelected: Dispatch<SetStateAction<Media | null>>;
  setModal: Dispatch<SetStateAction<Modal>>;
}
export function Sidebar({
  view,
  navigate,
  stats,
  state,
  activePlaylist,
  setSelected,
  setModal,
}: SidebarProps) {
  return (
    <aside className="sidebar">
      <button className="brand" onClick={() => navigate('discover')} aria-label="whatsnext home">
        <img src="./icon.svg" alt="" />
        <span>
          whats<span className="brand-light">next</span>
          <i />
        </span>
      </button>
      <div className="sidebar-label">NAVIGATION</div>
      <nav aria-label="Main navigation">
        {(
          [
            { id: 'discover', label: 'Discover', Icon: Compass },
            { id: 'continue', label: 'Continue watching', Icon: Play },
            { id: 'library', label: 'My library', Icon: Library },
            { id: 'playlists', label: 'Playlists', Icon: FolderHeart },
            { id: 'history', label: 'Watch history', Icon: History },
            { id: 'achievements', label: 'Milestones', Icon: Trophy },
          ] as const
        ).map(({ id, label, Icon }) => (
          <button
            key={id}
            className={`nav-item ${view === id || (id === 'playlists' && view === 'playlist') ? 'active' : ''}`}
            onClick={() => navigate(id)}
            aria-current={view === id ? 'page' : undefined}
            title={label}
          >
            <Icon size={19} />
            <span>{label}</span>
            {id === 'library' && stats.total > 0 && <small>{stats.total}<span className="visually-hidden"> {stats.total === 1 ? 'title' : 'titles'}</span></small>}
          </button>
        ))}
      </nav>
      <div className="sidebar-lists">
        <div className="sidebar-label with-action">
          MY PLAYLISTS
          <button
            className="icon-button"
            aria-label="Create playlist"
            onClick={() => {
              setSelected(null);
              setModal('new-playlist');
            }}
          >
            <Plus size={16} />
          </button>
        </div>
        {state.playlists.slice(0, 12).map((list) => (
          <button
            className={`sidebar-list ${view === 'playlist' && activePlaylist === list.id ? 'selected' : ''}`}
            key={list.id}
            onClick={() => navigate('playlist', list.id)}
          >
            <span className="list-color" style={{ background: list.color }} />
            <span>{list.name}</span>
            <small>{list.mediaIds.length}</small>
          </button>
        ))}
        {state.playlists.length > 12 && (
          <button className="text-button" onClick={() => navigate('playlists')}>
            View all playlists
          </button>
        )}
      </div>
      <div className="sidebar-bottom">
        <div className="local-note">
          <ShieldCheck size={17} />
          <span>
            Saved locally<small>Version {APP_VERSION}</small>
          </span>
        </div>
        <button className="nav-item" title="Settings" onClick={() => setModal('settings')}>
          <Settings2 size={18} />
          Settings
        </button>
      </div>
    </aside>
  );
}
