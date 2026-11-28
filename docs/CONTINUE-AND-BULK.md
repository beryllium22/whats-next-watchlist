# Continue watching, multi-title additions, and progress Undo

## 0.3.0 additions (supersedes older scope notes below)

Schema version 2 adds saved smart filters, exact-revision bulk status/membership previews and Undo, episode checklists, independent rewatches and an optional new-episode inbox. **Choose for me** now offers time/type/genre and on-hold controls. Original +1 remains a manual aggregate count, never an inferred episode identity. See [0.3.0 release notes](releases/v0.3.0.md) for migration and backup cautions. Statements below describing the original implementation's lack of these features are historical, not the current feature inventory.

## Continue watching

Use **Continue watching** in the main navigation, or **View all** in Discover's recent-watching section. This view lists only titles marked Watching, ordered by their most recent progress update. Search by title, open the progress editor, or open your preferred watch site. Results render in groups of 24.

Cards distinguish the manually saved season/episode bookmark from the logged episode count. A saved minute is shown when present. A direct title link takes priority over a site's search template and homepage. These are external browser shortcuts, not verified availability or player controls; they do not automatically seek or update progress. No watch site is contacted merely by displaying a card.

**+1 episode** adds one to the logged count. It does not guess season boundaries, change the episode bookmark, or clear a paused minute. The increment now reads the latest counter inside the database transaction, avoiding lost increments when two windows act simultaneously. A stale shortcut cannot reopen an already completed title.

## Add several titles at once

In Discover, My library, or an individual playlist, choose **Select titles**. Select cards individually or choose **Select [number] shown titles**, then **Add to playlist**. Choose an existing playlist or create a new one with only a name. Up to 200 titles may be selected per operation. Automatic scrolling preserves selection; changing views, filters, search, or sorting clears it explicitly.

Playlist creation, new library entries, and memberships commit together. A malformed title or missing destination aborts the entire save, including any newly created playlist. Existing provider identities and verified aliases are reused; saved progress and history are never reset just because a title is added again. Cancellation preserves selection so another destination can be chosen.

## Undo the last progress edit

After saving progress and closing the title dialog, or using a +1 shortcut, **Undo progress** restores that edit's previous status, count, season/episode, paused minute, notes, rating, and completion date. The correction adds a history entry; it does not erase past actions or revoke already unlocked milestones. Undo is single-step, session-only, and is not part of a backup.

Undo is deliberately conservative: *any* newer library write invalidates it, including a change in another window, importing a backup, linking titles, or changing settings. The revision check happens inside the same write transaction as the correction, so a delayed broadcast cannot permit a stale undo. Open Edit progress to make a new correction after Undo has become unavailable.

## Implementation and verification

No new packages, account services, metadata providers, network permissions, or storage-version changes are introduced. The existing local database, canonical identities, site confirmation policy, and backup validation are reused.

`src/core/workflows.ts` contains pure selectors and composed operations. `src/core/store.ts` commits those operations and exposes a stable snapshot including an ephemeral undo receipt. This follows React's requirement for cached external-store snapshots and IndexedDB's serialized, atomic read/write transaction model:

- https://react.dev/reference/react/useSyncExternalStore
- https://www.w3.org/TR/IndexedDB/

New tests cover bulk rollback, verified duplicates, unchanged progress, cross-window batches and increments, stale undo rejection, backup isolation, completion-date restoration, and bookmark/site selection. Browser tests exercise the new view, selection flows, and Undo. Full results and portable-folder status are recorded on the pull request. Syntax-only local checks are not a substitute for CI or installed-app testing.

Automatic backups, per-episode checklists, separate rewatch sessions, undoing playlist deletion, and cloud synchronization remain outside this change.
