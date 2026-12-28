# Onboarding

## Ownership

This module owns the desktop connection recovery flow, the local setup screen it
can open, the remote connection form used by recovery, and the localized
first-run product tour (`tour.ts`, `TourDialog.tsx`, `TourPreview.tsx`,
`ProductTour.tsx`). Host persistence, probing, pairing import and server update
belong to `lib/desktopHosts`; the desktop shell owns the boot outcome and the
restart call; `useProductTour` coordinates tour scheduling and policy loading.

## Invariants

- The tour completion mark (`pialo.tour.seen`) lives only in browser-local
  storage and is never written to shared `settings.json`.
- Automatic tour presentation requires all three gates simultaneously: server
  projects snapshot loaded without failure, enterprise policy status `known`
  for the active runtime, and no blocking screen or Settings dialog open.
- `PIALO_SKIP_ONBOARDING=1` (defaulted on in dev/HMR launch scripts unless
  overridden with `0`) suppresses automatic opening only. Manual replay from
  Settings > About or the `pialo:replay-tour` event ignores both
  `pialo.tour.seen` and `PIALO_SKIP_ONBOARDING`. `canReplayTour` keeps replay
  available on desktop even if policy loading failed, `AboutSettings` checks
  and retries policy loading once per mount or runtime key, and `shouldOpenTour`
  opens a manually requested tour whenever policy loading is not in flight.
- In enterprise mode, provider setup is removed from the tour and remote access
  is removed unless `PIALO_RELAY_URL` is configured.
- The local setup screen polls `/health` every 1.2 seconds and continues by
  itself when the server answers. Check now runs the same read once.
- Recording a choice sets `initialHostChoiceCompleted`. Choosing local in recovery
  also sets `defaultHostId: 'local'`; a successful remote connection or pairing
  import stores that host as the default.
- Recovery offers a server update only for `remote-incompatible` when the boot
  named a saved host that is still in the hosts file and resolves to a direct
  address. A server reached through an environment override has no hosts entry,
  so it gets no update action.
- A server update ends in a state the screen can show: `auth`, `refused` with the
  server error, `timeout`, or a restart. A restart that fails returns the state to
  idle, where Retry stays available and restarts the app as well.
- The remote form opens only on an explicit user action from recovery.
  `remote-wrong-service` does not prefill the URL or label it already knows to be
  wrong.
- `resolveRecoveryNextStep` decides what "use local" does: `local-unavailable`
  enters local setup without reloading or persisting a choice, every other
  variant switches the stored default to local and then restarts or reloads.
- A successful probe renders its own success panel with latency. The probe
  message table covers only advisory and failure statuses, so `ok` returns null
  there.

## Decisions

### Why first launch opens the app instead of a host chooser

A boot outcome of `not-configured` or `local unreachable` renders the main app
when a local runtime exists, so a first launch goes straight to the local host.
The chooser was removed because the local server is already reachable when the
shell paints, and its `/health` watch made the screen dismiss itself after 1.2
seconds. Without a local runtime the same outcomes render `local-unavailable`
recovery instead: the main app cannot initialize from an empty origin, and that
recovery screen keeps the remote connection form reachable. Connecting to a
remote host belongs to the remote instances page.

### Why local setup waits on `/health` instead of a CLI path

The server is either reachable at the app's own origin or it is not. A path
field could describe an installation the app cannot start, and applying one
needed a restart to learn the same answer. The health read is the readiness the
next screen needs, and it also covers a server started outside the app.

### Why a derived mode and not a local-setup branch inside recovery

Recovery mode returns early. Entering local setup from recovery sets a flag that
the derived `effectiveMode` reads, so the screen falls through to the same
local-setup branch as the rest of the app. Duplicating that branch behind the
recovery return would leave the two paths to drift apart.

### Why the recovery subflow resets on prop changes

The local-setup and remote-form views belong to one recovery target.
`OnboardingScreen` clears both when mode, variant, host URL or host label
changes, so a subflow left open for one target cannot stay on screen for
another.

### Why the tour previews share one bug-fix thread

Replacing generic capability checklists with one continuous `fix/token-refresh`
scenario keeps every step concrete and avoids abstract placeholder bars.
Filenames, branches, commands, and diff snippets stay literal per
`locale-ui-patterns`, so all 15 locales keep stable line wrapping while only
prose and short status badges translate.
