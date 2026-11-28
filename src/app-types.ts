export type View =
  'discover' | 'continue' | 'library' | 'playlists' | 'playlist' | 'history' | 'achievements';
export type Sort = 'popular' | 'rating' | 'title' | 'newest' | 'trending';
export type Modal =
  | 'detail'
  | 'list-picker'
  | 'new-playlist'
  | 'edit-playlist'
  | 'custom'
  | 'settings'
  | 'delete-playlist'
  | 'merge'
  | 'bulk-playlist'
  | 'smart-pick'
  | 'bulk-status'
  | 'bulk-remove'
  | null;
