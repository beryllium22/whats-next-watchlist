# Architecture and delivery

Whats Next is a local-first React and TypeScript app with a small Electron desktop shell. Vite produces the same UI bundle for the desktop app and the optional browser version. No application server, user account, embedded API credential, analytics service, or streaming player is required.

## Windows desktop interaction scope

The supported product is the portable Windows desktop app. The Electron window minimum is **760 × 600** (`electron/main.cjs`). Smaller CSS viewports remain useful for desktop zoom/accessibility, not a phone-specific product. All window sizes use the same sidebar destinations and Settings entry; there is no bottom navigation or More destination menu. Form reflow, scrollable dialogs, keyboard focus, accessible targets and touchscreen Info actions remain supported.

The owner explicitly rejected the phone-style layout on 2026-11-02. This supersedes the navigation choice in the historical [Phase E checkpoint](verification/phase-e-responsive.md), not its catalog anchoring, notification separation or accessibility safeguards. `tests/responsive.spec.ts` covers the minimum desktop viewport, normal desktop sizes and zoom-equivalent reflow; the packaged Windows smoke checks actual minimum bounds and zoom. Reduced CSS viewport checks alone are not physical-device or native acceptance evidence.

## One title, one watch record

The library stores a canonical media record, progress record, and activity history independently of playlists. Playlists contain canonical media IDs in the user's chosen order. Adding a title to two playlists therefore reads and updates the same progress. Removing it from a playlist, or deleting the playlist, leaves the library record and history intact.

Provider IDs establish identity within a source. A verified external identifier can attach a new catalog entry to an existing record; title strings alone are not identity evidence. If metadata later identifies two already-saved records as matches, they stay separate until the user links them. Movies and series remain distinct. Linking keeps both notes when they fit and is blocked if it would cut off any text. Backups contain the alias map so established identities survive a restore.

Unknown episode totals stay unknown. A user can record completed episodes, season and episode, a position in minutes, a status, a personal rating, and notes. Counts do not independently prove that a still-airing show has ended. Achievements reward milestones without daily streak requirements; sound and visual celebrations are optional.

## Durable local state

IndexedDB stores the library. Each change reads the latest state, applies the reducer, and writes within one read/write transaction. This serializes simultaneous writes from browser tabs. The UI reports a successful change only after the transaction commits. Other tabs receive a change notification and reload, with a focus refresh as a fallback.

There is no dependency on an unload handler. Failed saves surface an error instead of pretending that the new data persisted. Imported backups are validated before any replacement; malformed or incompatible data must not overwrite a working library.

Browser storage belongs to its origin and profile. The Electron app uses the stable `whatsnext://app/` origin in its own application profile. A browser on `http://localhost:5173`, a browser on another port, and the desktop application consequently have separate libraries. JSON export and import are the transfer mechanism. This version does not offer account sync, encrypted backups, or automatic cloud recovery. Clearing app/browser storage, deleting its profile, or losing the device can remove the library, so a separate exported backup remains useful.

## Catalog boundaries

TVmaze is the default source for television and the anime titles in its catalog. TMDB is optional for broader television and movie discovery and requires the user's API Read Access Token. The token is held in memory for the current app session; it is excluded from the library model, exported backups, source code, build configuration, and logs.

API responses are untrusted data. Descriptions are converted to plain text; images and source links must use approved provider URLs. No provider HTML executes in the application. Ratings retain their provider provenance. Search results and catalog pages are bounded; a sort of fetched TVmaze results is not a claim to have globally ranked every show. See [SOURCES.md](SOURCES.md) for endpoint behavior, coverage, rate limits, attribution, and licensing notes.

Catalog requests and artwork require network access. Saved titles, progress, playlists, and achievements remain usable offline. Artwork may be unavailable when it has not been cached by the browser; the interface uses its cover fallback. The app does not preload an entire global catalog or download videos.

## Desktop security boundary

The Electron renderer has sandboxing and context isolation enabled. Node integration, webviews, arbitrary navigation, device permissions, and remote windows are disabled. A preload bridge exposes backup status, configure, and save. It does not let the renderer read arbitrary files, run commands, or change the operating system.

The custom protocol serves an inventory of regular files from the built `dist` directory. It rejects other hosts, unsafe path segments, unsupported file types, symlinks outside the bundle, and methods other than GET or HEAD. Every response receives a Content Security Policy. Packaged code can contact only the selected catalog API origins and display approved image CDNs. Packaged builds disable developer tools.

Source and documentation links open in the system browser only after an exact HTTPS host/path check. The project link is restricted to this repository. Downloads are limited to JSON blobs created by the app for backup export; external downloads are blocked. The OS's save dialog chooses the backup destination. The desktop process stays single-instance and closes when its last window closes on Windows/Linux; it does not install a background service.

These boundaries follow Electron's [security guidance](https://github.com/electron/electron/blob/v45.2.0/docs/tutorial/security.md), [custom protocol API](https://github.com/electron/electron/blob/v45.2.0/docs/api/protocol.md), and [navigation event API](https://github.com/electron/electron/blob/v45.2.0/docs/api/web-contents.md). Keep the pinned Electron runtime updated as upstream security releases become available.

## Browser installation and offline shell

The browser build includes a web manifest and a generated service worker. Register it only for production HTTP(S) builds; development and Electron do not need it. Installability depends on the browser and a secure context such as HTTPS or localhost.

`scripts/build-sw.mjs` hashes the names and contents of the finished build and precaches that exact asset list. It never caches API requests, authentication headers, watch history, or arbitrary responses. Cleanup touches only this app's shell caches for the current scope. New workers wait for old windows to close instead of forcing a page reload while a progress form is open. Saved metadata remains in IndexedDB independently of the shell cache.

## Performance choices and limits

The UI uses one runtime bundle and one local state store, with no continuously running sync server. Catalog work is bounded and cached, images are loaded on demand, and the application fetches details when needed. Electron serves assets directly from the packaged archive; it does not start an HTTP server or background worker process of its own.

Electron still includes Chromium and Node and has a larger download and baseline memory footprint than a platform-native UI. No memory, startup-time, or throughput benchmark is claimed without a measurement on the target hardware. The optional browser installation avoids installing a separate Chromium runtime. Large-library scaling and provider availability remain measurable release concerns, not guarantees implied by the framework choice.

## Build and delivery

Use Node 24 and the committed dependency lockfile:

```sh
npm ci
npm run check
npm run test:desktop
npx playwright install chromium
npm run test:e2e
npm start
```

`npm run dev` starts the browser development UI. `npm start` builds and opens the desktop app. `npm run desktop` opens an existing build. `npm run dist:win -- --publish never` builds the self-contained Windows folder and ZIP. It does not build an installer. `npm run dist:linux -- --publish never` creates an AppImage when the host provides the necessary packaging dependencies.

GitHub Actions checks types, unit tests, desktop boundary tests, the production build, and browser flows. A dependent Windows job builds the portable folder ZIP and uploads it as a workflow artifact. That job also builds the historical 0.2.0 installer, only to test backup migration, and does not publish that installer. Workflows use read-only repository permission, pinned action commits, no signing credentials, and no automatic release publication. The folder build is unsigned. Windows may show its usual publisher warning. An available workflow does not itself prove that a Windows artifact has been exercised. Verify the run and the ZIP before a release. See [PORTABLE-FOLDER.md](PORTABLE-FOLDER.md).
