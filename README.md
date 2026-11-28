# What’s Next | Movie, TV & Anime Watchlist

**Your next great watch, and everything along the way.**

Whats Next is a free, local-first Windows watchlist for movies, TV, anime, and custom entries. Organize titles into playlists, save where you left off, and keep one watch record per title across lists. It does not stream or download shows.

## Download for Windows

1. Open the [latest published Windows release](https://github.com/beryllium22/whats-next-watchlist/releases/latest).
2. Under **Assets**, download the file ending in `-PortableFolder-win-x64.zip`. The automatic **Source code** archives are not runnable Windows builds.
3. Compare the ZIP's SHA-256 with the attached `SHA256SUMS.txt`, extract the entire ZIP into a writable folder, then open **Whats Next/Whats Next.exe**.

No installer, administrator access, or separate runtime is required. The build is unsigned. See the linked release notes for the features and limits of that download. The current source may be newer.

## What it does

- **Find and organize titles.** Search the TVmaze catalog without a key, browse optional TMDB catalogs, or add anything manually. Create playlists for different moods without duplicating a title's watch history.
- **Pick up where you stopped.** Save your status, season, episode, minute, notes, and rating. Track individual episodes and rewatches without erasing earlier progress.
- **Decide what to watch.** Get a pick based on available time, media type, or genre; check cached upcoming episodes for your saved TVmaze shows. Air dates do not guarantee streaming availability.
- **Make it yours.** Customize the appearance, use optional OLED mode and milestone celebrations, and open your own watch-site shortcuts in your browser.

The app does not require an account or offer cloud sync. Catalog searches, enrichment and artwork requests go to their respective providers; saved watchlists and progress work offline. Optional catalog credentials are session-only. See [catalog sources and privacy boundaries](docs/SOURCES.md) for details.

## Move, back up, or update

- **Back up or move:** close all Whats Next windows, then copy the entire app folder, including **Data**, preferably to another drive. Backups and used folders can contain private notes, links and viewing history; do not publish or share them.
- **Update:** extract the newer ZIP to a separate folder, close both copies, copy the old **Data** folder into the new one, and verify the library there before deleting anything. Keep the original closed folder for rollback. Do not open upgraded Data in an older app.
- **From an older installer or single-EXE build:** export a backup in the old app and import it under the new app's Files settings. Backup import replaces that destination library. Follow the [portable-folder instructions](docs/PORTABLE-FOLDER.md) and [backup format and limits](docs/BACKUP-ARCHIVES.md) for details.

## Catalog setup and attribution

- **TVmaze** provides the default TV and anime catalog. Its [API data](https://www.tvmaze.com/api#licensing) is licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); linked artwork remains subject to its owners' rights.
- **TMDB** is optional for movies and broader discovery. In the current source, enter your own [API Read Access Token](https://www.themoviedb.org/settings/api) in **Settings → Catalogs**. TMDB's free API terms are for noncommercial use. This product uses the TMDB API but is not endorsed or certified by TMDB.
- **OMDb** is optional for additional ratings. It requires your own key, which is sent to OMDb with the title's IMDb ID. See the [provider and credential details](docs/SOURCES.md).

No catalog is exhaustive. Ratings, descriptions, artwork and episode metadata can be missing or inconsistent.

## Develop and test

Use **Node.js 24 LTS** and npm to work on the current source:

```bash
git clone https://github.com/beryllium22/whats-next-watchlist.git
cd Whats-Next
npm ci
npm start
```

To work on the interface in a browser, run `npm run dev`. The browser and Electron app have separate libraries. Windows x64 is the supported portable distribution; the browser build is a development route, not a separate supported mobile product.

```bash
npm run check
node --test scripts/dependency-policy.test.mjs
npx playwright install chromium
npm run test:e2e
npm run format:check
```

On Windows, `npm run dist:win -- --publish never` builds the folder ZIP under `release/`. Normal CI builds and tests the Windows package without storing it or uploading screenshots. A manually requested build can retain a limited package; only the separate exact-main release workflow can publish it. Automated fixture and Windows smoke checks are not hands-on Windows acceptance. See [release procedure and evidence](docs/RELEASING.md).

| Path                    | Purpose                                             |
| ----------------------- | --------------------------------------------------- |
| `src/core/`             | Library identity, progress, sharing and recovery    |
| `src/catalog/`          | Provider adapters and caches                        |
| `src/components/`       | Watchlist, catalog and settings UI                  |
| `electron/`             | Desktop shell, storage and external-link rules      |
| `tests/` and `scripts/` | Browser and desktop checks, packaging and release   |
| `docs/`                 | Usage, architecture, verification and release notes |

See the [architecture and safety boundaries](docs/ARCHITECTURE.md) before changing storage, identity, or desktop behavior.
