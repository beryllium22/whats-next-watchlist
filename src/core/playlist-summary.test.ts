import { describe, expect, it } from 'vitest';
import { shownPlaylistDescription } from './playlist-summary';

describe('playlist summary', () => {
  it('shows the current watch-later sentence for the old tagline', () => {
    expect(shownPlaylistDescription('Good things for another day.', 'Titles in this watchlist.')).toBe(
      'Titles saved to watch later.',
    );
  });

  it('keeps a description the user wrote', () => {
    expect(shownPlaylistDescription('Friday nights', 'Titles in this watchlist.')).toBe('Friday nights');
  });

  it('uses the empty label when a playlist has no description', () => {
    expect(shownPlaylistDescription('', 'Saved titles in this list.')).toBe('Saved titles in this list.');
    expect(shownPlaylistDescription(undefined, 'Saved titles in this list.')).toBe(
      'Saved titles in this list.',
    );
  });
});
