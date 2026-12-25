# Desktop server service

## Ownership

`packages/electron/server-service/` runs Pialo's embedded Pi-hosting server as a standalone child process for a single Electron profile (`userData`). Unlike multi-binary layouts, `service.mjs` directly loads `@pialo/web/server/index.js` and invokes `startWebUiServer` without launching a separate agent sidecar.

- `protocol.mjs`: control endpoint derivation, HMAC-SHA256 mutual handshake, Zod message framing, and RPC request helpers.
- `control-server.mjs`: profile-exclusive endpoint lock and server side of the control channel.
- `client.mjs`: Electron main-process connection manager, build-id replacement, and fail-closed idle-status querying.
- `launch.mjs`: transient `PIALO_SERVICE_*` environment serialization and one-shot `0600` login-shell snapshot transfer.
- `build-id.mjs`: service build fingerprint computed from version, entry digest, and optional `server-build.json`.
- `inherited-descriptors.mjs`: Linux inheritable-FD discovery and cleanup before startup.
- `oom-scope.mjs`: Linux `systemd-run --user --scope` wrapper with `OOMPolicy=continue` and uncached dynamic probing for `--expand-environment=no`.
- `background.mjs`: `desktopKeepServerRunning` state helper (off by default) and IPC command adapter.
- `desktop.mjs`: Electron main-process adapter that manages spawning, reattaching, request gating during restarts, install-bound `buildId` and `app.asar`/executable identity checks, and `PIALO_DESKTOP_SERVICE` overrides.
- `login-agent.mjs`: macOS `SMAppService` helper (`server-agent.json` stored at `0600`) that keeps login items synchronized with `desktopKeepServerRunning` without double registration. `createMacLoginAgent` stays inactive until packaged builds ship the corresponding `*.server.plist` and helper entrypoint.
- `detached-update.mjs`: read-only release manifest check used by `service.mjs` when no desktop window is attached; honors `PIALO_DISABLE_UPDATER=1` and invalid feed fail-closed rules, and reports `installBlocked: 'desktop-host'`.
- `probe.mjs`: observer-role handshake reader for inspecting a running service without disrupting attached windows.
- `service.mjs`: daemon entrypoint that hosts `startWebUiServer` and honors lease-grace shutdown when keep-running is off.

## Invariants

- Each Electron profile allows at most one running server service. Binding the Unix socket (or Windows named pipe) under an atomic PID-checked bind lock provides mutual exclusion; losing starters exit cleanly.
- Every connection completes mutual HMAC-SHA256 authentication against `<userData>/run/server.key` (POSIX `0600`) before any RPC or event message is accepted.
- Observer connections never join the attached-main set and never trigger attach or detach hooks.
- `desktopKeepServerRunning` defaults to `false`: unless the user explicitly sets `desktopKeepServerRunning: true` and the runtime is not an AppImage, closing the last window stops the service after `leaseGraceMs`.
- AppImage builds keep the server inside the Electron process because closing the AppImage unmounts its FUSE volume; startup stops any leftover standalone service for the same profile before booting the embedded server.
- `getUpdateIdleStatus()` fails closed: control-channel errors, timeouts, or unrecognized payloads report `{ state: 'busy', reasons: ['unreachable'] }` so updates never kill active work.
- Linux `systemd-run` probes are never cached on failure, so transient user-bus unavailability does not permanently disable OOM isolation.
- When `desktopKeepServerRunning` is off or a stop is requested, the main process refuses to skip `getQuitRiskStatus` confirmation and stops the service before exiting.
- When `desktopKeepServerRunning` is on and a downloaded update exists at quit time, the main process checks `getUpdateIdleStatus()` and defers installation (leaving the service running and writing `<userData>/deferred-update`) whenever the service is busy or unreachable.
- Pialo has no enterprise mode; this directory never checks enterprise-mode flags or policy files.
- Packaged desktop launches fold the installed `app.asar` and main executable stat fingerprint (`dev:ino:mtimeMs`) into the service `buildId` (`<buildId>@<12-hex>`), so overwriting or re-signing the app bundle on disk forces the newly launched app to replace any leftover background `service.mjs` still running from the old binary.

## Decisions

### Why the packaged service `buildId` includes the installed app and executable fingerprint

`service.mjs` content hashes alone stay identical when an app bundle is rebuilt or re-signed with the same bundle bytes, and `app.asar` alone does not change when only the main executable is re-signed. Reusing a background `service.mjs` spawned from an unlinked binary leaves macOS TCC comparing the live process against a different on-disk binary, triggering repeated signing-info errors (`-67034`) and permission prompts. Folding both `app.asar` and `process.execPath` stat identities into the packaged `buildId` makes the existing build-id replacement path cleanly swap out stale services on relaunch.
