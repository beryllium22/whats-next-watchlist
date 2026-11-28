# Backup and recovery in 0.2.0

## 0.3.0 compatibility update (supersedes version claims below)

The current application writes schema version 2 JSON and archives. Version 1 input is accepted and migrated without guessing episode marks or rewriting existing history. Version 2 also preserves episode caches/checklists, separate viewing sessions, and saved filters. An older application cannot read version 2 data; keep an untouched pre-upgrade folder and backup for rollback. The IndexedDB object-store layout remains compatible, but the stored library value has a new schema version.

Settings now validates a restore preview before replacement and guards the revision seen at preview. Confirmed desktop file-save receipts are distinct from browser download requests. Windows users may opt into seven rotating files in Data/Backups/Automatic while the app is running. The machine-local opt-in and save receipts are not imported from a backup. These copies do not protect against disk failure or deleting the app folder. Keep a second copy elsewhere.

The following text records the original version 1 format and limits; new schema collections are additionally subject to bounded archive records and aggregate admission. See [0.3.0 release notes](releases/v0.3.0.md).

## Export and restore

Use **Settings & backup → Export backup**. Normal libraries produce compact version-1 JSON (up to 32 MiB). Larger libraries automatically produce a `.wnbackup` archive with the same titles, notes, aliases, progress, playlists, history, milestones and saved viewing sites. Neither format contains the TMDB session token, native-site approval, or session Undo. Backups are not encrypted. Keep copies separately from the app's data directory.

Use **Import backup** for either format, review the filename, then choose **Replace from backup**. The app validates the entire file before replacing anything. Import is replacement, not merge; export the current library first to keep it. A failed validation, canceled read, or failed storage write leaves the existing library unchanged. If another window saves while an import is being read, replacement is rejected; review the newer library and explicitly retry. Export reads the latest persisted revision, even after a missed window notification.

The archive format needs version 0.2.0 or later. The watch-site-capable 0.1.0 build still understands ordinary version-1 JSON, but not `.wnbackup` archives. Earlier builds without watch sites reject that newer field; restore those backups in an updated build. Storage remains version 1; opening the newer application does not automatically convert or delete live records.

## Recover an older oversized JSON export

Existing libraries above 32 MiB can be opened in the updated app and exported normally as an archive. An already-exported oversized JSON file can instead be converted without loading the whole file into one string:

```bash
node scripts/convert-legacy-backup.mjs "old backup.json" "recovered.wnbackup"
```

Run this from a checked-out copy of the repository with Node 22.12 or later. The converter has no npm dependencies. It preserves the input, refuses to overwrite an existing output, accepts arbitrary root property order, and spools bounded records to a temporary directory. Allow free disk space for temporary section files plus the final archive. The app performs complete data/reference validation when importing the converted file. Unsupported or incomplete input is rejected rather than silently dropping fields. Do not modify the source during conversion.

## Limits and memory

The JSON path keeps its 32 MiB cap. Archive parsing reads 64 KiB chunks; each record is capped at 8 MiB, with the same schema ceilings as normal libraries: 20,000 titles/progress records, 60,000 aliases, 1,000 playlists, 100,000 history events, 200 milestone keys, 100 sites and 20,000 title links. Store writes check the shared count ceilings before committing.

The archive envelope is capped at **128 MiB** (previously a theoretical 32 GiB). Backup-file processing enforces a cumulative decoded-data admission budget of **256 MiB weighted units**: 64 bytes per value/property plus two bytes per UTF-16 character, including keys. This catches compact arrays and repeated IDs that expand into substantial object graphs, not just large text. Nesting is limited to 64 levels. These are conservative work limits, **not measured heap consumption or a guarantee on low-memory devices**: validation, the existing library and IndexedDB can keep additional copies alive. Legacy JSON retains its 32 MiB wire limit and receives the decoded-data check before schema validation. Both formats also check the normalized library against the same archive admission contract before persistence: Unicode URLs can expand when normalized, so raw input size alone is insufficient. Streamed archives charge each normalized record incrementally as well.

The backup-file exporter checks the same archive records before its own validated copy and refuses to produce an archive that exceeds these limits. The store must first read and validate the persisted library, which can already incur a database clone and validation allocation; this is not an end-to-end memory cap for opening or exporting a pre-existing oversized library. No content is truncated. An existing oversized library is not deleted or silently reduced; preserve the complete closed app folder and its Data directory, plus any original backup. Work with a smaller separate library copy or wait for a staged, disk-backed import implementation. Repeatedly retrying the same oversized file will not bypass these limits. The converter also obeys the 128 MiB envelope but only performs structural conversion; the app may reject its output on schema or decoded-memory grounds. It never removes the source.

Parsing still reads 64 KiB chunks and bounds individual records at 8 MiB. It yields between record batches and before final validation so cancellation can be handled before the atomic replacement. The restored library still lives in memory and must fit IndexedDB storage; this is not constant-memory database storage. No compression is used. Count, individual record, UTF-8, order, duplicate, end-marker and reference checks reject malformed archives before persistence.

The regression suite round-trips a synthetic 1,000-title library with 50,000-character descriptions (about 50.85 MB), retaining notes, aliases, links and journal records. A separate conversion test processes a similarly sized legacy JSON file with a 96 MiB Node heap limit. Browser tests exercise an over-32-MiB live library through the real export/import controls. Per-run timings and Node process memory are retained in `reports/backup-performance.json`; those figures describe the test environment, not a universal performance guarantee.

The tests also cover invalid UTF-8, missing end markers, inconsistent counts, unsafe links, interrupted reads, concurrent writes, quota failures with retry, schema-cap enforcement and unknown/duplicate legacy fields. Keep external backup copies: no software test suite guarantees recovery from disk failure or operating-system data removal.

