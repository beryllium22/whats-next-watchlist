export const ARCHIVE_FORMAT: 'whats-next-archive';
export const MAX_ARCHIVE_BYTES: number;
export const MAX_RECORD_BYTES: number;
export const ARCHIVE_LIMITS: Readonly<{ media: 20000; progress: 20000; aliases: 60000; playlists: 1000;
  history: 100000; achievements: 200; sites: 100; links: 20000; episodeTracking: 20000; savedFilters: 50 }>;
export const ARCHIVE_SECTIONS: ReadonlyArray<keyof typeof ARCHIVE_LIMITS>;
