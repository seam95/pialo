# Session Archives and Metadata (`server/lib/host-sessions`)

This module owns the two Pialo session stores that outlive the agent runtime,
the archived-session index and per-session metadata such as project context
pins, and the HTTP endpoints that change the archive. Pi transcripts own the
session itself; nothing here opens, attaches, or mutates one.

## Ownership

- `archive-store.ts` owns `sessions-archive.json`: archived sessions map to the
  archive timestamp, an explicit unarchive is `null`, and an absent entry is
  `undefined`. Writes serialize; a failed persist restores the previous entries
  and reports their ids so callers keep the old state visible. The Pi host's
  session list reads the same index through `load()` and `getAll()`, so the
  archive is the one source for the archive page, search and the host's own
  listing.
- `session-metadata-store.ts` owns `session-metadata.json` (mode `0600`). It
  merges patches key by key, deletes a key on `null`, and serializes concurrent
  patches so two writers cannot lose each other. `remove` drops a deleted
  session's record, so the file cannot only grow.
- `session-title-store.ts` owns the title source and the flag recording that a
  generated title was written, under `pialo.sessionTitle`. It claims a source
  with compare-and-set, so the first-input title, one generated title, and a
  manual rename cannot overwrite each other out of order.
- Legacy coordination lives here too. `sessions-metadata.json` is read once,
  copied into the new file, and renamed to `.migrated`; a corrupt legacy file is
  moved aside instead of blocking startup.
- `contracts.ts` holds the file-store options and the small guards used by both
  stores.
- `routes.ts` owns the archive HTTP endpoints the UI calls. It validates the
  batch, writes through `archive-store.ts`, and announces each persisted change
  as `pialo:session-archived`. It keeps no archive state of its own.

## Invariants

1. A failed write never becomes an empty success. Archive removal restores the
   previous entries, and metadata rejects an unreadable legacy file rather than
   overwriting newer state.
2. An unknown session reads as `{}` metadata but can still receive a patch.
   Metadata is Pialo state, not a claim that a transcript exists.
3. Files are private: metadata writes use mode `0600`, and the atomic writer
   replaces the file rather than editing it in place.
4. Archive and metadata keys are session ids. No directory is part of the key,
   so a moved session keeps its archive and metadata.
5. The routes answer success only after the store persisted the change. When
   every entry fails, the route answers 500, leaves the previous entries in
   place, and announces nothing. A partial failure answers 200 with those ids
   in `failedIds`, and only persisted entries are announced.
6. A title source moves only forward: `undefined` to `first_input`, either of
   those to `generated`, and anything to `manual`. A claim whose expected source
   no longer matches changes nothing.
7. A failed index read is not an empty archive. `load()` reports `ok: false`
   and the host fails `session.list`; it never answers with every archived
   session listed as active. A file that is present but unparsable is moved
   aside and read as empty, as the legacy metadata file is.

## Decisions

### Why the title source is metadata rather than the transcript

Pi stores the displayed name in one `session_info` entry and has no field for
where that name came from. Without a source, a generated title cannot tell an
untouched first-input title from a name the user deliberately set, and a restart
cannot know that generation already ran. The metadata file carries both facts
and survives `session.dispose`; the transcript keeps only what the UI displays.

### Why metadata is local instead of read from the agent

The Pi transcript has no session metadata field that Pialo can update without
rewriting the transcript. Keeping Pialo metadata in its own file avoids a
second source of truth, survives `session.dispose`, and lets the pin and
notification code read metadata without attaching a cold session.

### Why an unarchive writes null instead of deleting the entry

`null` records that the user restored the session, while an absent entry means
the session was never archived. Both read as not archived, and the explicit
value keeps the history visible in the file. `restore` only writes entries that
are currently archived, so restoring an unknown id leaves the file unchanged.

### Why a reader takes the index from `getAll()` after `load()`

`load()` reads the file once and reports whether it could. Its `entries` is
the snapshot taken at that first read; an `archive` or `restore` updates the
in-memory map without touching it. A reader that stamps listed summaries
from `load().entries` would therefore freeze the archive as it was at the
first list, and a session archived during the server's lifetime would come
back active on the next page reload. `getAll()` returns the current map.

### Why the host session list reads the archive index

The UI used to keep the archive in memory and in a localStorage snapshot that
dropped archived sessions, so a restart put every archived session back in the
active list. The archive already lived in `sessions-archive.json`, so the host
list now carries the stamp from there and the UI keeps no archive state of its
own. The alternative, persisting the client's view, would have made two
owners for one fact and still lost it whenever the snapshot was trimmed.

### Why the archive route keys by session id and ignores the directory

The UI sends the directory as a hint for where the session lives, but the
archive must survive a session move. The store keys entries by session id, so
the route does not read the directory field.

### Why the legacy file is migrated instead of served forever

The old file was a temporary staging area for an upstream write. Serving it
indefinitely would keep two writable sources. One merge into the new store plus
a rename leaves a recoverable backup and a single live file.
