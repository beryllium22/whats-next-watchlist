import { FolderPlus, Upload } from 'lucide-react';
import './release-polish.css';

export function LibraryWelcome({ onCreate, onImport, onBrowse }: {
  onBrowse: () => void;
  onCreate: () => void;
  onImport: () => void;
}) {
  return <section className="library-welcome" aria-label="Get started">
    <div>
      <h2>Make room for your next favorite.</h2>
      <p>Browse below and tap + on a title to save it to Watch later. Create another watchlist whenever you need one.</p>
    </div>
    <div className="inline-actions">
      <button className="button primary" onClick={onBrowse}>Browse titles</button>
      <button className="button secondary" onClick={onCreate}><FolderPlus size={16} />Create a playlist</button>
      <button className="text-button" onClick={onImport}><Upload size={15} />Import lists / move library</button>
    </div>
  </section>;
}
