# Environment

## Purpose

Global environment variables the user gives Pialo for the processes it starts:
Git, the terminal (and the project actions it runs), worktree setup commands
and `/api/fs/exec`. Variables are typed in Settings → General.

## Modules

- `variables.ts`: pure helpers. The name rule (`isVariableName`) refuses
  `__proto__`, which fits the pattern but replaces an object's prototype when
  assigned as a key, and which no tool reads. `overlayEnvironment` puts
  PATH-like values in front of the inherited list (duplicates dropped) and
  replaces everything else. It reuses the inherited spelling of a list
  variable (`Path` on Windows), so the child never gets both `PATH` and `Path`.
- `store.ts`: `<dataDir>/environment.json`, mode 0600, written atomically and
  by one writer at a time in this process. A write goes to a temporary file
  and is renamed, which keeps that file's mode, so a wider file left by an
  older version becomes 0600. The parsed document stays in memory because Git
  reads it on every command, polling included. This module is the file's only
  writer, and a failed read is not kept and is retried on the next call. A file
  that exists but cannot be read or parsed throws `EnvironmentStoreError`; it
  never reads as empty, because a write on top would erase every stored value.
  Patches: a string sets, `null` removes, an absent name stays. Legacy
  `projects` entries left in an older `environment.json` are ignored when
  reading and dropped on the next write.
- `runtime.ts`: `createEnvironmentRuntime` resolves the user variables for
  each spawn. `applyToDirectory(dir, env)` is the overlay consumers call.
- `routes.ts`: `GET` and `PUT /api/environment`. On the JSON-body allowlist in
  `server-frame/common-request-middleware.ts`.

## Who receives what

| Process | Variables | Wired in |
|---|---|---|
| Git commands in `git/service.ts`, hooks included (push, pull and fetch run through `git/network-operations.ts` with its own scrubbed environment and get none) | user; minus the names simple-git refuses and the repository-location names | `git/service.ts` `configureGitEnvironment` / `buildGitEnv(directory)` |
| Terminal, project actions | user | `terminal/runtime.ts` `environmentRuntime` |
| Worktree setup commands | same as Git | `git/service.ts` `runWorktreeStartCommand` |
| `/api/fs/exec` | user | `fs/routes.ts` `environmentRuntime` |

Pi runs inside the server and reads its own `pi-environment.json` through
`../pi/host-env.ts`; variables from this module never reach the agent process.
Pialo's own keys (PATH entries and the host environment) are applied after
the user's variables and win.

## Invariants

- **Values never leave the server.** Routes answer names, never a value.
  Nothing logs a value.
- **A spawn always goes ahead.** `forDirectory` never throws for a broken
  store: it returns `null` and warns once per distinct message.
- **Git keeps its protections.** Names simple-git refuses in an environment
  (EDITOR, PAGER, GIT_SSH_COMMAND, GIT_ASKPASS, GIT_CONFIG_*, ...) are left
  out of the Git overlay, or every Git command would fail. So are the
  repository-location variables (GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, ...):
  Pialo names the repository each command works on.
  `GIT_TERMINAL_PROMPT` stays `0`.
- **Enterprise mode** (`../enterprise-mode.js`): Git, the terminal and exec
  still get the variables; they stay on this machine.

## Runtimes

| Runtime | Behavior |
|---|---|
| Web, hosted mobile, Capacitor | The server route; the General Settings section renders. |
| Electron | Same server, in process. |
| VS Code | No Pialo server: the Settings section is hidden and nothing is applied to the processes the extension host starts. |

## Decisions

### Why runtime errors keep property-access semantics

Store failures read `message` from the thrown value, including inherited
properties and non-Error objects. The runtime's guard permits property access on
every non-nullish value without promising a message type. Null and undefined
still throw a TypeError.

### Why the routes use a local HTTP contract

This workspace has no Express declarations. The routes describe only the HTTP
operations they use, following the other converted route modules. Request bodies
remain `unknown` until the store's exported patch parser validates them. Store
updates also validate their input because JavaScript callers use them directly.

### Why `storeSchema` is not strict

Per-project environment variables and commands were removed, but older
`environment.json` files may still contain a `projects` key. Leaving the top
level non-strict lets existing user variables load without error and clears the
legacy key on the next write.
