# Update UI

## Ownership

This module owns update notifications, compatibility recovery, and the release-note presentation shared by Settings > About and the update dialog. The server owns upgrade availability and installation. Runtime transport and desktop readiness belong to the adjacent runtime and Pi host libraries.

## Invariants

- Compatibility checks leave the application mounted while pending or disabled. Only confirmed incompatibility replaces it; failed reads leave connection recovery in charge and preserve any known incompatibility.
- A version read belongs to the runtime that started it. A runtime switch invalidates the old check before it can replace the new endpoint's answer.
- Recovery removes the initial HTML loading overlay because the application cannot finish initializing against an older server.
- A Pialo server older than 2.0 needs update guidance. The notice shows the server version and, when the host cannot update itself, the update command.
- Update availability and installation support are independent. A remote server still receives announcements when the desktop host cannot upgrade it.
- Closing or swiping an update announcement skips that version. Programmatically removing an announcement does not record a user dismissal; mobile dismissal checks that the same update is still available.
- Update event versions are trimmed strings because downstream deduplication compares literal versions. Callers pass normalized versions to the decision helpers.
- A failed upgrade-status read throws so callers cannot mistake it for an authoritative absence of updates.
- Release-note responses use `YYYY-MM-DD` dates, newest-first releases, and non-empty groups in changelog order with Markdown bullets. Unavailable notes return `null`; an empty list means the changelog has no notes for the requested range.
- The Markdown parser accepts the group headings emitted by `packages/web/server/lib/changelog/update-notes.js`. Other formats, including arbitrary GitHub updater notes, remain unparsed.
- Release-note links open in the external browser on desktop as well as web.
- Optional `presentation` vector metadata is validated with Zod (`presentation.ts`)
  against the shared `@pialo/contracts` limits: whitelisted icons, bounded path
  commands and transforms, positive integer `viewBox` dimensions (`32..1024`),
  the five semantic palette tokens, and a `12 KiB` UTF-8 ceiling. Any malformed
  or out-of-range value is dropped silently so the notes fall back to plain
  text without blocking update checks or installs.
- `ReleaseIllustration` renders React SVG nodes directly from validated data
  without raw HTML injection, SVG string concatenation, or external image loads.
- During desktop downloads and web updates, `UpdateDialog` keeps the release
  notes body visible and readable while showing transfer progress in the footer.

## Decisions

### Why pure toast decisions and not effect-driven helpers

Decision helpers accept explicit inputs so they can be tested without a DOM, storage, or React. React callers own storage writes, toast creation, and event listeners; the helper exports are internal testing boundaries rather than a stable consumer API.

### Why prefetch compatibility and not wait for the gate

The compatibility check starts alongside authentication so the gate can use its result immediately on mount. A read that fails before sign-in is retried when the gate consumes it.

### Why update through the connected transport and not a direct host URL

Outdated-server recovery uses the server's update route over the existing transport so relay and tunnel hosts remain reachable. Servers that cannot update themselves receive manual command guidance.
