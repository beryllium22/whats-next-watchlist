# Whats Next — self-contained Windows folder

## Start

Use the portable-folder ZIP from the repository’s GitHub Releases page. The automatic Source code archives are for developers, not ready-to-run applications.

Extract the entire **Whats-Next-<version>-PortableFolder-win-x64.zip** into a writable location. Open **Whats Next/Whats Next.exe**. Keep every included runtime file and folder beside the EXE. Do not run it inside the ZIP, and do not move only the executable. No installation, administrator elevation, separate Node.js runtime, or self-extraction into Windows Temp is needed. The build is unsigned.

```
Whats Next/
  Whats Next.exe
  resources/       Application files
  locales/         Bundled runtime languages
  ...              Required bundled runtime files
  START-HERE.txt
  RELEASE-NOTES.txt
  LICENSE          Project MIT notice
  SECURITY.md      Vulnerability reporting instructions
  Data/
    Profile/       Watch history, playlists, settings, sites, IndexedDB
    Cache/         Chromium disk cache (other session caches stay in Profile)
    Temp/          App/child-process temporary files
    Logs/          Application/Chromium logs
    Crashes/       Crash-dump destination
    Backups/       Default destination for exported backups
```

Data subdirectories are created on first launch. **The app and its library travel together when you copy the whole closed folder**, including to another PC. Each separately extracted folder starts with an independent library. First launch does not silently adopt an old AppData library. No library is embedded in the executable, and deleting only the EXE is not the correct way to move or update the app.

## Bring your existing lists from an older build

In the old installed or single-EXE version, export a backup from its settings. Close it. Open the folder version and use **Settings → Files → Advanced recovery → Import backup** to select that export and confirm replacement. The old `%APPDATA%\whats-next` library is neither read nor modified by the folder version. Keep your exported backup until you have verified the imported lists.

Import replaces the selected folder's current library, not a merge. Backups are validated before replacement. There is no automatic live copying of browser database files, which could copy an incomplete or locked database. Old versions can still be opened independently using their own old profile; subsequent changes are not synchronized.

## Move, back up, or update

Close all Whats Next windows before copying, renaming, ejecting a drive, or replacing runtime files. Move/copy the **whole Whats Next folder**, not just the EXE. For updates, extract the new distribution into a separate empty folder, then copy your old **Data** directory into it while both apps are closed. Never delete or overwrite your original folder until the new copy has been checked. Importing a fresh export is an alternative.

**Deleting the complete folder also deletes your library and any backups kept inside it.** Keep a separate backup on another drive for recovery from folder/drive loss. The export dialog defaults to Data/Backups but you can deliberately choose another destination. There are no automatic cloud backups. Backups and the local library are not encrypted; do not share a used folder without considering its private viewing history, links and notes.

## Storage behavior and boundaries

The packaged Windows app derives its root from the actual executable location, not its working directory or the old self-extracting launcher's environment. It configures userData, sessionData, temp, logs, crash dumps, disk cache and child-process TEMP/TMP before creating the instance lock or any session. The shared app origin and database schema remain unchanged. Its File menu can open the Data folder.

A read-only location, a conflicting file, or a linked/junctioned Data directory produces a startup error instead of silently falling back to AppData or losing data. Use a writable ordinary folder, not Program Files or a read-only drive. Two copies of the same folder must not run against one Data directory at once. Do not place a running database in a live cloud-sync folder or concurrently access it from two computers.

The application controls its own storage, not Windows itself: Windows, antivirus software and the external browser can retain their own execution/download history outside the folder. This is not an operating-system sandbox or a zero-forensic-footprint guarantee. Opening a watch site uses your existing external browser and its separate profile. Movie-catalog tokens remain session-only and are not saved. Browser development and non-Windows packages retain their separate storage behavior.

## Build and verification

On Windows, run `npm ci` then `npm run dist:win -- --publish never`. The build creates a plain runtime directory and then a ZIP with one top-level Whats Next folder. A read-only preflight runs before Electron Builder can replace its output: it refuses a used output containing Data, preserving that library. Packaging also refuses an input that already contains Data so a developer's used profile cannot leak into a distributed build. Existing distribution directories are not overwritten by the staging function.

The Windows CI test unpacks the actual ZIP, exports and restores a synthetic library, checks all storage paths, exercises same-folder second launch, offline edits, Undo, real JSON and >32 MiB archive exports/restores, relocates the whole folder, renames the executable, and checks a separately extracted folder starts empty. It compares hashes of the separately seeded test profile before/after. This is not an old-installer migration test. File-picker destinations are automated; restricted accounts, physical USB failure/ejection, a second physical PC and manual OS/antivirus dialogs are not certified by that test.

Electron path API: https://www.electronjs.org/docs/latest/api/app#appsetpathname-path
Electron Builder directory target: https://www.electron.build/v26/docs/win/

