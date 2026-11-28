# Changelog

## 0.4.1

Fixes list-import identity matching and keyboard focus, ships the project MIT notice and security policy in the portable ZIP, and points the README at the latest published release. [Release notes](docs/releases/v0.4.1.md).

## 0.4.0 (unpublished draft)

Adds MIT licensing and a public security policy. Lets you export a single watchlist as a lists-only JSON file without the rest of the library, and clarifies keyboard and selection controls. Keeps Discover results current and puts upcoming episodes first. Preserves notes and progress when catalog metadata links two records for the same title. Simplifies desktop catalog browsing and everyday Settings, including readability at larger text sizes and clearer high-contrast focus. Routine CI no longer stores Windows packages; a retained ZIP is only produced when explicitly requested. [Release notes](docs/releases/v0.4.0.md).

## 0.3.0

Adds time, type and genre picking, saved library filters, explicit bulk organization, per-episode tracking and separate rewatch sessions, a cached upcoming-episode inbox, backup status with restore preview, and optional rotating local backup files in the Windows app. Upgrades existing libraries to schema version 2. Existing watch history, manual counts and bookmarks are preserved; watched episode identities are not guessed from a count. Do not reopen upgraded Data or version 2 backups in an older app. [Release notes](docs/releases/v0.3.0.md).

## 0.2.2

Updates Electron to 45.2.1 and bounds backup admission by serialized size, decoded-data weight and nesting. Applies the same normalized-data checks to JSON/archive imports and exports, preserving atomic restore and clear recoverable failures without truncation. Adds cancellation and Unicode-expansion regressions, plus bounded Windows shutdown/relocation synchronization. Existing data and storage schema are unchanged. [Release notes](docs/releases/v0.2.2.md).

## 0.2.1

First tagged portable-folder release. Adds first-use playlist/backup guidance, visible version information, accurate folder-local storage wording and timestamped backup names. Ships the exact Windows-tested ZIP with checksums and a build/source manifest through a manually triggered release workflow. [Release notes](docs/releases/v0.2.1.md).

## 0.2.0

Earlier development builds introduced shared watch records, personal watch sites, Continue watching, bulk additions, progress Undo, large-library backups and the self-contained Windows folder. Those builds were distributed as CI artifacts, not tagged GitHub releases. No cloud sync, automatic updates or signed-build claim is implied.
