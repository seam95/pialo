# Desktop host work state

## Ownership

`work.ts` reports whether the local server currently has active work so the Electron desktop shell can hold system sleep during `working` and `working-or-plugged` keep-awake modes. `packages/electron/keep-awake.mjs` owns the mode policy, grace timers, power-source events and blocker lifecycle.

## Invariants

- Active work is true when a scheduled task is running or when a Pi session either has `backgroundWork === true` or has `execution === 'running' && needsInput === null`. A session blocked waiting for user approval or form input without background subagents or commands does not prevent sleep.
- `GET /api/desktop/work` is registered only when desktop runtime configuration is present or `PIALO_ELECTRON_DEV === '1'`. Every request must arrive from loopback without relay provenance and pass `isAuthorized`; failures return `403`.
- The binary stream emits `1` when working, `0` when idle and `3` every 5 seconds as a heartbeat so the desktop stream watchdog does not treat an idle host as disconnected.
- Electron prefers the in-process `subscribeLocalWork` handle when available and falls back to the loopback stream when connected to an external dev HMR API server.
- `computeUpdateIdleStatus` and `getUpdateIdleStatus` classify whether restarting the server for a desktop update would interrupt active work, failing closed to `busy` with deduplicated reasons (`running-session`, `background-work`, `pending-input`, `scheduled-task`, `relay-client`, `relay-unreachable`, and `active-tunnel`). Relay status read failures map to `relay-unreachable` rather than `0`.
