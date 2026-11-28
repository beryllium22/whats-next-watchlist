# Playlists, wording, and personal watch sites

## What changed

### Create a playlist without losing your place

The playlist editor now asks for only a name. Description and color are optional and tucked away; starter names help an empty screen feel less like a form. Existing playlists still support editing their description and color.

The title's **Add to playlists** dialog has a playlist search, explicit selection feedback, and an inline **New playlist** form. **Create & add title** creates the playlist and adds the selected title in one database transaction. It stays in the picker rather than navigating away. It does not reset an existing title's watch progress, duplicate its watch record, or add an unrelated previously viewed title.

### Save your own watch websites

Open **Settings → Watch sites → Add watch site**. Supply a name and website address. Commercial services, smaller websites, and personal media servers are supported; there is no provider allowlist for user bookmarks.

A bare domain is normalized to HTTPS. Local HTTP servers require an explicit address, for example `http://localhost:8096`. Site names do not affect the actual destination shown to the user.

An optional search address can contain `{title}` exactly once, such as `https://example.com/search?q={title}`. Whats Next inserts the URL-encoded show name. The search address must stay on the saved site's origin. When no search address exists, the button opens the homepage instead.

Choose a preferred site, then open a title's details to use **Where to watch**. A direct title-page link overrides that site's generic search/homepage for that title. Direct links follow the canonical title across playlists and duplicate reconciliation. They must use the selected site's origin; add another watch site for a different domain. Removing a site removes its direct links after confirmation but leaves titles, playlists, and watch history intact.

These are personal bookmarks, not verified streaming availability. Whats Next does not fetch website previews, credentials, favicons, or page contents. No saved site is contacted just because it appears on screen. A site is opened only through a link activated by the user. Opening it does not mark a title watched or advance progress. Use the external browser's normal sign-in; do not put passwords or access tokens in saved URLs.

### Clearer copy and safer editing

Dialogs use task names: **New playlist**, **Edit playlist**, **Add to playlists**, **Add custom title**, and **Settings**. Catalog metadata sources and user-selected watch sites are described separately. Required and optional fields, immediate playlist saves, and manual progress saves are explicit.

A progress edit now asks before being discarded by Close, Escape, the backdrop, Manage playlists, or duplicate linking. The warning keeps keyboard focus in the dialog. Fields are read-only or aria-disabled while a progress save is pending; focus remains stable. Logging a positive episode count or paused minute from a planned title selects Watching; completion remains explicit. This guard covers progress edits, not every unsaved settings or site form, and is not a protection against an operating-system force quit.

## Storage and security

Sites and direct links use the existing IndexedDB transaction and cross-window notification path, not a second localStorage database. Site actions update individual IDs against the latest saved state to avoid overwriting unrelated simultaneous changes.

Version 1 libraries and backups without `watchSites` remain readable and normalize to an empty collection. New backups include sites, preference, and direct links. They remain unencrypted JSON. Older application builds reject the additional backup field rather than silently discarding it; use the updated build when restoring these backups.

Imports and writes validate object shapes, IDs, limits, duplicates, supported URL schemes, credentials, site origins, and title references. The limits are 100 sites and 20,000 direct links. Imported data never grants native permission to launch a site.

The Electron renderer remains sandboxed. The preload bridge is limited to backup status, configure, and save. There is no remote embedded browser. Existing catalog/source links keep their narrow allowlist. Other HTTP/HTTPS targets use a native confirmation dialog showing the destination; Cancel is the default. The user may allow the exact origin for the current app session. That consent is held only in main-process memory and never included in a backup. Executable/custom OS schemes, file URLs, and URLs with embedded usernames/passwords are rejected. Redirects and arbitrary in-app navigation remain blocked.

The browser build uses ordinary user-activated external links. Websites can redirect after opening in the user's browser; the app does not guarantee their safety, content, or availability.

## Validation scope

Added unit regressions cover URL normalization and unsafe schemes, search substitution, atomic playlist creation, shared progress, old/new backup compatibility, invalid imports, canonical link merging, concurrent persistence, and native consent behavior with mocked Electron services.

Added browser workflows cover custom-site setup, preferred selection, encoded search links, direct-link persistence, external opening without progress changes, backup restore, local HTTP addresses, invalid links, narrow screens, and unsaved-progress handling. Existing workflows are updated for the clearer labels and inline playlist creation.

Local dependency-independent validation passed a strict core TypeScript check, TS/TSX syntax transpilation, Node syntax checks, and 35 direct runtime assertions against the real core/URL/backup modules and injected native-dialog mocks. Full application type checking, Vitest, Playwright, and Windows packaging are recorded by the pull request's existing CI, not implied by those local checks. Native consent tests do not substitute for a real installed Windows interaction test.

## Further improvements identified (not implemented in the original note)

The five items below shipped in later versions. This list is the original note, not the current backlog.

1. Undo the last progress edit or list removal, with conflict checks so Undo does not overwrite a newer change from another window.
2. Bulk-select library/search results and add them to a playlist in one action, preserving canonical identities.
3. A Continue watching view that combines the saved episode/time bookmark with the preferred-site action.
4. Optional automatic local backup scheduling with a visible last-backup time, before any cloud-sync or account feature.
5. Per-episode checklists, specials, and separate rewatch sessions without losing the current global history model.

The existing episode +1 shortcut, random unfinished-title selection, and shared progress are retained rather than duplicated.


## Catalog browsing continuity

Movies, TV and anime use native wheel, trackpad, touch and keyboard scrolling.
Discover retains its current search, revealed cards and scroll position while
visiting another view; returning does not replay a completed provider page.
Changing filters intentionally starts fresh. Connecting, replacing or removing a
TMDB token clears the retained catalog and its cursor.

As of the November 2 usability correction, Discover automatically reveals cached
cards and fetches the next provider page as the viewport approaches the end.
There is no Show more button or artificial 1,000-title browsing cap. Requests are
paced, stale queries are canceled, and errors or repeated provider pages stop
loading until explicit retry. Finite source results still end normally. Automatic
loads never steal keyboard focus. Locally sorted insertions preserve the visible
anchor only if the user has not scrolled in the meantime. Saved library, playlist,
and Continue watching lists reveal their next batch automatically too.

Poster regions use fixed geometry, lazy images, and content visibility to reduce
rendering work. This is not full virtualization or a guarantee of bounded DOM or
memory in arbitrarily long sessions. The prior explicit-pagination/1,000-title
policy recorded in the historical phase-E evidence is superseded by this user
request; the old evidence remains historical.

Dialogs contain their own scrolling, lock the background and restore focus
without scrolling the catalog on close. Stable scrollbar space prevents width
shifts. No custom wheel interception, automatic poster movement, forced smooth
scrolling or background provider fetch while another view or dialog is open is introduced.

## Current labels

Use **Playlists**, **Add custom title**, and **Settings** throughout navigation and dialogs. In **Where to watch**, expand **Title link**, enter the title’s page on the selected site, and choose **Save title link**. The Windows sidebar provides Watch history, Milestones, and Settings directly, including in its compact rail. The phone-style More menu is removed per the owner’s 2026-11-02 desktop-only correction. Page headings name their task; empty states and celebrations retain the warmer tone.

## Picker and watchlist recovery

Choose for me explicitly selects all saved titles, the active watchlist, or already
loaded Discover titles. Hidden parent search filters never silently narrow the
picker. Genre choices describe that source and type; they are not a claim of
complete global catalog coverage. Empty combinations have reset, source-change,
and browse recovery. Picker actions do not change watch history.

Selected saved titles can be removed from a chosen playlist from My library, and
individual playlist cards expose Remove from list. Confirmation names the list
and affected count; records, progress and other memberships remain. Undo remains
revision guarded. The footer Settings duplicate and mood/obsession copy are removed.


## Desktop catalog and Settings simplification — 2026-11-03

Browsing is the primary first-run task. The introductory hero and list-import/create
help remain under **Getting started** below the catalog, not above the posters.
Search, title type, and sort share a compact desktop toolbar. **Categories** opens
the existing common checkboxes and **Show more categories**; closing it keeps the
selected count, matching rule, and up to three removable names visible. Additional
selected categories remain one click away; this is not a selection limit. Provider
controls, manual addition, and Random pick remain under **Options**. Loaded-result
scope and scan pause/resume remain visible rather than claiming global counts.

Settings uses plain **Appearance / Watch sites / Catalogs / Files / About** labels.
Appearance presents Theme, Accent color, Poster size, and Reduce motion as rows;
optional confetti and sound are under **Milestone effects**. All preferences,
contextual task entry, session-only token handling, import preview/cancellation,
and native portable-folder-first guidance are unchanged. This is Windows desktop
layout work, not a mobile interface or a data/schema migration.

The long-catalog regression still loads five realistic provider pages, verifies
1,005 distinct titles, exact page requests and exhaustion, and rejects pagination
buttons within the same 60-second budget. Count advancement now waits in the
browser instead of repeatedly crossing the test-process boundary near 1,000 cards.
This addresses observed harness overhead, not evidence of an application loading
failure; new exact-head CI and native results must be recorded separately.
