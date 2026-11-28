// Practical serialized admission ceiling; not a promise about device RAM.
// Streaming keeps transient text bounded; the restored library still requires available memory/storage.
export const ARCHIVE_FORMAT = 'whats-next-archive';
export const MAX_ARCHIVE_BYTES = 128 * 1024 ** 2;
export const MAX_RECORD_BYTES = 8 * 1024 ** 2;
export const ARCHIVE_LIMITS = Object.freeze({ media: 20_000, progress: 20_000, aliases: 60_000,
  playlists: 1_000, history: 100_000, achievements: 200, sites: 100, links: 20_000, episodeTracking: 20_000, savedFilters: 50 });
export const ARCHIVE_SECTIONS = Object.freeze(Object.keys(ARCHIVE_LIMITS));

