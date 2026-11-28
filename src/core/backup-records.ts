import type { LibraryState } from './types';
import { ARCHIVE_FORMAT as FORMAT, ARCHIVE_LIMITS as LIMITS, ARCHIVE_SECTIONS as SECTIONS, MAX_ARCHIVE_BYTES, MAX_RECORD_BYTES } from './archive-format.mjs';
import { createBackupBudget, BACKUP_BUDGET_ERROR } from './backup-budget';
type Section = keyof typeof LIMITS;

function countsFor(state: LibraryState): Record<Section, number> {
  return { media: Object.keys(state.media).length, progress: Object.keys(state.progress).length,
    aliases: Object.keys(state.aliases).length, playlists: state.playlists.length, history: state.history.length,
    episodeTracking: Object.keys(state.episodeTracking ?? {}).length, savedFilters: state.savedFilters?.length ?? 0,
    achievements: Object.keys(state.achievements).length, sites: state.watchSites?.sites.length ?? 0, links: state.watchSites?.links.length ?? 0 };
}

export function* archiveRecords(state: LibraryState): Generator<unknown> {
  const counts = countsFor(state);
  yield { format: FORMAT, version: 2, revision: state.revision, settings: state.settings,
    preferredSiteId: state.watchSites?.preferredSiteId ?? null, counts };
  for (const section of SECTIONS) {
    const collection = section === 'sites' || section === 'links' ? state.watchSites?.[section] ?? [] : state[section] ?? (section === 'savedFilters' ? [] : {});
    if (Array.isArray(collection)) {
      for (const value of collection) yield [section, value];
    } else {
      for (const [key, value] of Object.entries(collection)) yield [section, key, value];
    }
  }
  yield ['end', Object.values(counts).reduce((a, b) => a + b, 0)];
}

// One accounting contract for actual normalized output, independent of input format.
export function createArchiveAdmission() {
  const budget = createBackupBudget();
  const encoder = new TextEncoder();
  let bytes = 0;
  return { add(record: unknown) {
    budget.add(record);
    const length = encoder.encode(JSON.stringify(record)).byteLength + 1;
    bytes += length;
    if (length > MAX_RECORD_BYTES || bytes > MAX_ARCHIVE_BYTES) throw new Error(BACKUP_BUDGET_ERROR);
  } };
}
export function assertArchiveAdmission(state: LibraryState): void {
  const admission = createArchiveAdmission();
  for (const record of archiveRecords(state)) admission.add(record);
}
