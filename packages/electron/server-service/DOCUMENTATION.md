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
- `probe.mjs`: observer-role handshake reader for inspecting a running service without disrupting attached windows.
- `service.mjs`: daemon entrypoint that hosts `startWebUiServer` and honors lease-grace shutdown when keep-running is off.

## Invariants

- Each Electron profile allows at most one running server service. Binding the Unix socket (or Windows named pipe) under an atomic PID-checked bind lock provides mutual exclusion; losing starters exit cleanly.
- Every connection completes mutual HMAC-SHA256 authentication against `<userData>/run/server.key` (POSIX `0600`) before any RPC or event message is accepted.
- Observer connections never join the attached-main set and never trigger attach or detach hooks.
- `desktopKeepServerRunning` defaults to `false`: unless the user explicitly sets `desktopKeepServerRunning: true` and the runtime is not an AppImage, closing the last window stops the service after `leaseGraceMs`.
- `getUpdateIdleStatus()` fails closed: control-channel errors, timeouts, or unrecognized payloads report `{ state: 'busy', reasons: ['unreachable'] }` so updates never kill active work.
- Linux `systemd-run` probes are never cached on failure, so transient user-bus unavailability does not permanently disable OOM isolation.
- Pialo has no enterprise mode; this directory never checks enterprise-mode flags or policy files.
