export const WATCH_LATER_DESCRIPTION = 'Titles saved to watch later.';
const LEGACY_WATCH_LATER_DESCRIPTION = 'Good things for another day.';

export function shownPlaylistDescription(description: string | undefined, empty: string): string {
  if (description === LEGACY_WATCH_LATER_DESCRIPTION) return WATCH_LATER_DESCRIPTION;
  return description || empty;
}
