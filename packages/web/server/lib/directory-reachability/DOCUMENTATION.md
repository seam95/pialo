# Directory reachability

## Ownership

This module decides whether a project directory answers at all before the server spends a long filesystem or Git operation on it. `index.ts` owns the cached result and the shared runtime, `probe-process.ts` owns the isolated probe, `gate.ts` owns the refusal contract and `while-reachable.ts` owns waiting for an offline mount to return. Directory behavior itself stays in the owning feature; this module only reports reachable, missing or unreachable.

## Invariants

- A probe runs in a separate child process with `fs.promises.open` and `close`. A hung network mount therefore cannot hold the server's libuv pool, and Windows never reaches `fs.opendir`.
- The child exits 0 for reachable, 2 for a missing path and any other code or a timeout for unreachable. Missing is not a failure: the caller's own ENOENT behavior remains in charge.
- A reachable result is cached for 30 seconds by default. An unreachable result is cached briefly (5 seconds by default) to coalesce concurrent probe storms on offline mounts while still allowing quick recovery on retry.
- `widenThreadPool` is called before the server or Electron touches the filesystem, because `UV_THREADPOOL_SIZE` is read once when the pool starts.
- `waitForDirectoryReachable` returns on reachable or missing, honours an AbortSignal and stops at its timeout with the last unreachable result.

## Decisions

### Why a child process and not an in-process open

An open on a disconnected SMB mount can block inside the kernel for minutes. Running it in a child lets the server kill the probe and continue with healthy projects; the in-process helper exists for tests and platforms where a bounded open is enough.

### Why missing is reported separately from unreachable

A project whose folder was deleted is a normal state the feature can explain or drop. A project on an offline disk must keep its record and wait. Collapsing both into "unreachable" would either hide a deleted project or make a deleted folder look like a transient failure forever.
