# Diagnostic timeline

## Ownership

This module owns the renderer's in-memory diagnostic timeline. `timeline.ts` holds the buffer, the label map and the text format. `capture.ts` fills the buffer from stores, console calls, renderer errors and server health. `export.ts` builds the report.

`buildDiagnosticLog()` is the report entry point for the About dialog and the Show Diagnostics shortcut. The developer console's app-status JSON remains a separate debugging tool. The server half owns the fixed vocabulary for routes and error messages. See `packages/web/server/lib/diagnostics/DOCUMENTATION.md`.

`feature.ts` holds the switch for continuous renderer diagnostics, the Settings tab and the Settings search entries.

The file is meant to be attached to a bug report, so nothing private may enter it: no session or message IDs, titles, paths, URLs, prompts, raw log lines, console arguments, stacks or response bodies.

## What the file contains

1. A header: Pialo version and runtime, `navigator.userAgent`, the server's `/api/version` values (`runtime`, `pialoVersion`, `piProtocolVersion`) and whether the Pi host reported ready.
2. One current health summary from `/health`. A response without `status`, `piHostReady`, `runtime` and `pialoVersion` counts as unavailable, so an older server reads as unavailable and never as healthy.
3. `Sources`: what was read, missing, filtered or truncated. A missing or filtered source is listed here; it never looks like an empty success.
4. Events from every source, sorted by time.

## Where events come from

- `capture.ts`: `startDiagnosticCapture()` runs once from `App` and keeps a buffer of at most 1,500 events or 24 hours. It records changes to connection, event-stream, session-selection and directory-selection state, renderer exceptions and unhandled rejections, CSP violations, and console calls that carry a known `[tag]` or are warnings or errors. Console capture wraps `console.*`, so it runs only in production builds; a Vite dev build leaves the console alone and DevTools keeps the real call sites. Console arguments are discarded. An uncaught exception also keeps its line and column in a same-origin built JS asset. Server health is sampled at startup, on a runtime switch and on export; there is no polling.
- `export.ts`: on export it probes `/api/version` once (status, content class, elapsed time), adds the recent turn errors and rejected sends from `@/sync/session-error-log` and `@/sync/send-failure-log`, and fetches the server's file and journal events. It reads those over the `desktop_collect_local_diagnostics` IPC in desktop, and over `GET /api/diagnostics/local-files` in a browser on the local instance. A turn error keeps its failure class (`provider.auth`, `tool.execution`) and never its message.
- Sessions, directories and messages appear as `session-1`, `directory-2`, `message-1`. `diagnosticIdentity()` keeps the map from real IDs to labels in memory only, capped at 5,000 entries.

Events from the server cross a process boundary, so `parseFileDiagnostics()` validates each record again against the same fixed vocabulary the server uses. Invalid records are dropped one by one and counted under `Sources`; valid ones around them stay.

## Feature switch

`feature.ts` holds `RENDERER_DIAGNOSTICS_ENABLED`. While it is false, Settings shows no Diagnostics tab or search entry, and `startRendererDiagnosticsHeartbeat()` returns without reading the device setting, so a device that was left with diagnostics on stops reporting. The Electron host holds the same switch in `packages/electron/renderer-diagnostics-host.mjs`, which keeps the watchdog stopped and refuses snapshots and folder opens there; both switches change together. Turning them on restores the tab, the search entries, the heartbeat and the host work.

## Renderer heartbeat

The desktop shell exposes continuous renderer diagnostics as a device setting. `rendererWatchdog.ts` starts a 2-second heartbeat only when that setting is on, the window is the local desktop document, and the endpoint points at this machine. The payload is fixed: document visibility, the view kind, and the V8 used heap and heap limit when the renderer exposes them. It carries no session ID, URL, text or attribution string.

A rejected heartbeat stops the timer. A runtime switch re-reads the setting, so a remote endpoint stops the heartbeat and a return to local starts it again. Stopping clears the timer and ignores late rejections from the previous run.

## Runtimes

- Web and desktop on the local instance: capture and export as above.
- Web or desktop connected to a remote runtime (another machine's server, an SSH host): capture records nothing, and the export reads only that server's `/health` and `/api/version`. Local files, the server journal, the SSH manager, the UI buffer, turn errors and rejected sends are skipped and `Sources` says so. A failed health request or probe appears as `unavailable` or a `probe failed` event.
- A runtime switch while either export is collecting returns an "Export interrupted" file instead of mixing two runtimes; a switch also clears the buffer and the label map.

Everything is process-local: reloading the UI empties the renderer buffer, restarting the server empties the journal.

### Why the heartbeat is a fixed summary and not a console mirror

The watchdog needs to tell a stalled renderer from a hidden one without collecting user content. A fixed schema covers visibility, view kind and the V8 heap, and main binds the sender and receive time itself. Reusing the console and exception listeners would have copied free-form text into a file that is meant to stay safe to attach to a bug report.
