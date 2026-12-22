# Git module documentation

## Purpose
This module provides Git repository operations for the web server runtime, including repository management, branch/worktree operations, status/diff queries, commit handling, and merge/rebase workflows.

## Entrypoints and structure
- `packages/web/server/lib/git/`: Git module directory containing all Git-related functionality.
  - `index.js`: Public API entry point imported by `packages/web/server/index.js`.
  - `routes.js`: Express route registration for `/api/git/*` endpoints.
  - `service.js`: Core Git operations (repository, branch, worktree, commit, merge/rebase, status/diff, log).
  - `log-filter.js`: server-side filters for the all-branch log, plus `GET /api/git/log` parameter parsing and route registration. It validates filter values, resolves query candidates through git, and reports `invalid_argument` (HTTP 400) and `revision_not_found` (HTTP 404).
  - `credentials.js`: Git credentials management.
  - `identity-storage.js`: Git identity profile storage — signature (user.name, user.email, signing) plus the transport (System, anonymous, or managed SSH key).
  - `network-operation-plan.js`: strict, immutable plans for push, fetch, pull, clone, and checkout hydration.
  - `network-operation-registry.js`: bounded process-local operation state, execution joining, progress steps, cancellation, and terminal retention.
  - `network-operations.js`: transport resolution, Git process ownership, redaction, deadlines, clone checkout copying, cleanup, and execution.
  - `local-runtime.js`: assembles network execution, managed SSH inventory, and repository authority from local Git configuration and the selected Git identity.
   - `transport-config.js`: bounded effective Git transport and checkout-hydration configuration hashing for repository authority.
   - `submodule-discovery.js`, `lfs-discovery.js`, and `discovery-endpoint.js`: bounded pure parsers for committed checkout metadata and endpoint resolution.
  - `worktree-creation.js`: worktree creation with the server's checkout bootstrap and hydration. `POST /api/git/worktrees` creates through it.
  - `credential-resolver.js` and `credential-broker.js`: resolve a managed SSH key reference and provide one-operation Git authentication without returning secrets to clients. The resolver takes `lookupManagedSshKey` and verifies the exact key snapshot; System and anonymous transport need no credential lookup.
   - `ssh-host-alias.js`: reads the server user's SSH configuration with `ssh -G`, passing the remote's explicit user through `-l` so `Match user` evaluates the same destination as Git. It answers whether a remote's host reaches an instance's host name, so a remote written with an alias (`forgejo:owner/repo.git`) can be matched to the origin it reaches. Answers are cached for a minute by lowercase host and case-sensitive user; the configuration is only read for hosts that are not already the instance's own. Resolver instances can select an isolated SSH configuration with `configFile`; the server singleton uses the server user's normal configuration.
  - `redaction.js`: bounded Git output and error redaction.
  - `helper-launch.js`: how Git reaches this module's helper scripts through `sh`, telling Electron to run as Node inside the command itself.

## Invariants

- Worktree integration runs in a temporary detached checkout created under `PIALO_INTEGRATE_TMP_DIR` (default `<home>/.config/pialo/tmp`). The target branch ref is advanced with a compare-and-swap `update-ref` only after every cherry-pick succeeds, so a conflict or a target that moved during the run leaves the branch untouched. A target branch checked out elsewhere with local changes refuses the run before any checkout is created.
- The temporary checkout's git admin directory holds `pialo-integrate.json`; worktree listings skip a checkout with that marker, and the marker carries the persisted conflict state (remaining commits, current commit, target base and conflict details) so another client or a restarted server can continue or abort. Removing the checkout clears the marker.
- Abort and continue move every Pi session that was started inside the checkout back to the project root before the checkout is removed, and the target ref is published before removal. A failed session move keeps the checkout instead of deleting its sessions.

- Source TypeScript retains `.js` import specifiers. The Git helper bootstraps
  register the source resolver before loading their runtime modules; emitted
  helpers use ordinary JavaScript resolution.
- Each serial-refresh instance has one request and result type. Runs still
  share one follow-up per key and preserve the widest requested work.
- The submodule control-character expression matches UTF-16 code units 0
  through 31 and 127. Its complement excludes the same units without an inline
  lint suppression.
- Redaction accepts arbitrary input and inspects subprocess output only after
  the existing `Error` check. An error's optional output fields remain
  unchecked until the existing string filter runs. 凭据脱敏除 `encodeURI`/`encodeURIComponent` 外，还通过 `URLSearchParams.toString().slice('value='.length)` 生成将空格编码为 `+` 的变体，避免表单编码日志漏脱敏。
- 托管 Git 网络传输在 `MANAGED_ENV_NAMES` 中剥离宿主 `GIT_ALLOW_PROTOCOL`，并统一注入 `-c protocol.ext.allow=never`。托管 SSH 分支在解析凭证前先检查仓库配置中是否存在 `url.*` 重写（命中时直接抛出 `RUNTIME_UNSUPPORTED` / 501，sync 路径透传该错误码），并将 `GIT_ALLOW_PROTOCOL` 限定为 `ssh`，同时保留宿主 `HOME` 以读取原有 SSH 环境。
- LFS discovery keeps its canonical filter names as a closed key set. The
  executable-config check still rejects inherited names such as `constructor`
  and `__proto__`; duplicate canonical-filter acceptance requires an own name.
  Its control-character expression excludes the same UTF-16 code units as the
  submodule parser.
- `service.ts` passes `spawnOptions: { windowsHide: true }` to simple-git.
  Simple-git 4.0.2 declares `SimpleGitOptions.spawnOptions` as
  `Pick<SpawnOptions, 'uid' | 'gid'>`. The folder-local `simple-git.d.ts`
  adds a factory overload for `windowsHide`, which the spawn plugin accepts at
  runtime. The runtime import and options remain unchanged.
  Its log overload also retains explicit `undefined` values for `from`, `to`
  and `file`: simple-git's parser treats those values as absent and excludes
  these recognized option names from raw Git arguments.
- `service-contracts.ts` owns service inputs, injected callbacks and result
  shapes. Bootstrap error metadata remains unchecked: errors can carry arbitrary
  `hydration` and `errorCode` values, and the durable bootstrap store owns their
  validation. An in-memory state must not promise that validation already ran.
  Rebase-parent JSON likewise retains unchecked fields until the existing
  truthiness checks and string conversion.
- Git subprocess output retains its runtime parsing, including numeric exit-code
  checks, optional upstream fields, quoted patch paths and archive schemas.
  Dictionary lookups retain their original truthiness and undefined tests;
  inherited names do not acquire new acceptance or rejection rules.
- Network planning keeps request fields unchecked until their existing parser
  validates them. The sync internal target retains the original remote and ref
  fields rather than substituting the trimmed public target. Those copied fields
  retain the unchecked JSON domain in its inferred return type.
- The planner's recursive freeze preserves input types through an overload.
  Its implementation still copies arrays and plain objects recursively and
  leaves other values untouched. Matched regex captures and occupied selection
  slots have invariant accessors because the strict checker also models absent
  indexed entries.
- A nonempty integration queue and a matched Git record establish occupied
  array slots. A missing submodule status field still throws instead of
  returning an apparently clean submodule.
- The service's primitive-string predicate and `shared/guards.js` both preserve
  `typeof value === 'string'`. MIME lookup runs only after the image/office-extension
  check, so its closed key set excludes inherited object names.
- Network execution contracts live in `network-execution-contracts.ts`.
  Sync planning copies the original JSON refs and remote record; execution
  narrows those copied values without trimming or replacing them with the
  normalized public target. Non-null field access establishes no promise about
  a response's individual values.
- The operation registry keeps in-memory snapshots separate from validated
  durable snapshots. Runtime identity and transport may be absent before
  persistence validates them, and progress callbacks can return either shape.
  Audit result construction copies the current state without establishing that
  it is terminal; the audit store validates that requirement before writing.
  Registry completion keeps the state-specific optional `has` call and the
  existing plain-object, string and exact-key checks. Its checkout-path
  expression excludes UTF-16 code units 0 through 31 and 127.
- Execution errors retain unchecked metadata and the original thrown value.
  Completion validation remains the registry's responsibility. Redaction
  accepts undefined secret entries because its existing string conversion
  maps them to empty strings and omits them.
- Local integration retains the host line-ending settings and canonical LFS
  clean filter so a clean checkout stays recognizable during rebase.
- Credential subprocess options and resolver dependencies are declared in
  `credential-contracts.ts`; the snapshot implementation exports `SshKeySnapshot`.
  Endpoint parsing keeps the original prototype-inclusive protocol lookup and
  validates the resulting port as an integer before accepting it.
- Credential error metadata remains unchecked until compared with the existing
  error codes. Membership checks read the error's code once, including when the
  field is a getter. Missing passphrase dependencies retain their property-access
  `TypeError` instead of silently omitting passphrase creation, reading or removal.
  A missing snapshot root still fails after reading the key, with Node's path
  argument `TypeError` and `ERR_INVALID_ARG_TYPE` code.
- SSH key verification ignores stdin `EPIPE`: ssh-keygen may close stdin after
  reading the key, and its exit code and verified output remain authoritative.
  Async directory iteration closes its directory before inventory cleanup;
  cleanup ignores only `ERR_DIR_CLOSED` and preserves every other close failure.
  Import cleanup failures still replace a pending result or failure.

- The process-launched Git helper paths stay JavaScript bootstraps with only
  Node builtin static imports. They register source resolution before loading
  their sibling `*-runtime.js` modules. Electron unpacks both halves so helpers
  launched from `app.asar.unpacked` retain their sibling implementation.
- `worktreeBootstrapFailureMessage` performs a prototype-inclusive dictionary
  lookup on an unchecked code. Its result can be an inherited Object member,
  so its runtime contract is broader than a string-or-null return. Scrubbing's
  own-key checks are separate and must remain.

### Identity

- Identity records store transport and signature settings; SSH private keys stay in the managed key store. A disconnected or missing key cannot resolve through a cached secret.
- Identity-file validation establishes only `id`, `userName`, and `userEmail`,
  so `StoredGitIdentityProfile` types every other field, legacy `sshKey`
  included, as `unknown`. Readers narrow a field before use:
  `toPublicGitIdentityProfile` drops what it cannot read, and
  `prepareGuestGitNetwork` in `../guests/clone.ts` treats a non-string `sshKey`
  as no key, so the clone falls back to the host SSH configuration.
- A stored state is a fresh `{ profiles }` object holding the validated
  profile records themselves, so retained migration fields round-trip
  unchanged.
- Reading a legacy identity file makes it private. Earlier releases use the host's umask, so refusing an existing permissive file would discard usable identities.

### Route boundary

- Routes parse request strings before the typed service sees them. A query or
  body field that arrives as a non-string, such as a repeated query
  parameter, counts as absent: a required one gets the route's existing 400,
  and an optional one gets the service default.
- Service inputs that the service validates from raw values keep that
  validation and are declared unchecked: integrate plans and states, commit
  summary SHAs, stash refs and options, revert scope, staged paths, commit
  file lists, snapshot refs, archive ids, titles and session ids, and the
  commit-files hash. The routes pass those fields through unchanged.
- The network planner takes JSON. A missing or non-JSON body reaches it as `null` and is rejected.
- `StatusBatchDirectoryResult` distinguishes the non-repository status the
  batch route returns from a repository's full status.

### Network execution and recovery

- The durable network store exports its validated record and snapshot shapes
  from `network-storage-contracts.ts`. Snapshot scrubbing and JSON cloning stay
  unchecked until the existing record parser validates them. Unknown operation
  names retain their opaque JSON targets instead of acquiring a known-operation
  target type. Error-message replacement still requires an own dictionary key;
  state-specific error-code lookup keeps its existing optional method call.
- Stored nullable timestamps keep JavaScript's numeric-null behavior in
  expiration and eviction arithmetic. Persisted input still passes the original
  boolean, integer, endpoint, exact-key and vocabulary checks.
- Server-generated digests are opaque values, never CLI arguments. Base64url digests may begin with `-`, so option-shaped argument validation does not apply to them.
- Expiring an unstarted operation cancels its durable record before dropping it from memory. Otherwise its persisted `planned` state holds a capacity slot indefinitely.
- Durable recovery identifies the process that claims an operation. Multiple servers can share the data directory, and another live server's operation is still running.
- Structured operation codes and statuses override subprocess details. A subprocess `code` can be an exit status and cannot replace the operation's error code.
- Successful URL-addressed transfers update their local remote-tracking refs explicitly because Git does not update a named remote's refs for those transfers. A bookkeeping failure leaves a stale badge until Fetch and preserves the transfer's success.
- Sync skips publication when its fetch reads the exact push endpoint and ref and that ref already holds the resulting commit. This avoids an unnecessary authenticated connection.
- After Sync integrates, push authority refreshes the HEAD-dependent transport revision while preserving every other planned authority check. Changed submodule, LFS and attribute content can be the integration's own result.
- An existing submodule checkout has its own `.git` entry. Running Git in an uninitialized gitlink's empty directory would resolve the parent's HEAD.
- LFS evidence excludes staged gitlinks because they have no blob content and are outside the committed submodule manifest. Discovery failure inside a newly cloned child leaves that child incompletely hydrated.
- LFS upload interruption alone cannot make Git ref publication `outcome-unknown`; uploading objects does not publish a ref.

### Local mutations and checkout state

- A failed project create command still marks any worktree it leaves behind. A tool-created locked checkout remains removable after that failure.
- Branch metadata writes retry bounded config-lock conflicts because background worktree creation writes the same shared Git configuration concurrently.
- Stash application first restores the saved index with `--index`, preserving the staged/unstaged split, and falls back to plain application when the index cannot be reinstated.
- Batch staging retries unmatched paths individually and skips paths already staged by an earlier queued mutation. One stale selection must not abort every other file in the batch.
- Bootstrap storage persists fixed failure sentences because raw Git messages can contain paths and endpoints. A repaired checkout releases its cached sessions before its failed gate opens, so the next request discovers complete files.
- The proxy checkout gate loads persisted state once per folder and then reads memory to avoid a cross-process lock on every request. A failed initial store read warns and retains the memory answer; the explicit bootstrap-status read still inspects recovery and fails closed on an unreadable store. A bootstrap started during the load takes precedence over the older persisted state.
- Rebase continuation checks for an empty commit before conflict hints. Skipping that commit may reach another conflict, and merge continuation can finish with nothing to commit when resolution selects one side entirely.

## Public API

Extension user IDs may be non-empty strings up to 256 characters. Git identity profiles keep their transport, SSH key reference, and signature settings. SSH credential references encode and decode the key ID without trimming it; key ID and endpoint validation retain their existing rules.

The following functions are exported and used by the web server:

### Repository Operations
- `isGitRepository(directory, { strict, failOnGitError })`: Check if a directory is a Git repository. With `failOnGitError: true`, only Git's own "not a git repository", a missing directory or an unsupported root answers `false`; a Git that could not answer (not startable, a refused `safe.directory`, the 30 s timeout) throws `GIT_REPOSITORY_UNREADABLE` with Git's own message (`LC_ALL=C`, so the message is recognised in any locale). `strict: true` implies it and also throws for a missing/inaccessible directory; scheduled tasks use strict mode to prevent an isolation failure from dispatching into the project checkout. `GET /api/git/check`, `GET /api/git/status` (500 `{ error, code }`) and `POST /api/git/projects` (a per-entry `{ directory, error, code }`) use `failOnGitError`, so the client shows "Git couldn't read this folder" with Git's words and a retry instead of "not a repository" and "Initialize Git"; the VS Code bridge's own probe follows the same rule. Other callers keep the default best-effort probe. A repository whose root is the home directory or a filesystem root (`C:\`, `/`) answers `false` (`unsupportedRepositoryRootReason`): such a repository covers the whole disk, every status read would walk it, and it is nearly always an accidental `git init`. All Git surfaces then show the non-repository state for that directory.
- `repository-root.js` owns that home/disk-root rule (`unsupportedRepositoryRootReason`) and `vcsInitRefusal`, which the Pialo routes and the VS Code bridge use to refuse `POST /api/vcs/init` in those places. It has no Git dependency so the VS Code extension can import it.
- `getGlobalIdentity()`: Get global Git user.name, user.email, and core.sshCommand.
- `getCurrentIdentity(directory)`: Get local Git identity (fallback to global if not set locally).
- `hasLocalIdentity(directory)`: Check that both repository-local `user.name` and `user.email` are configured.
- `setLocalIdentity(directory, profile)`: Set repository-local `user.name` and `user.email`. Explicit SSH commit signing also sets `gpg.format`, `user.signingkey`, and `commit.gpgsign` when `signCommits` is true and `signingKey` is non-empty. Other signing settings remain unchanged.
- `getRemoteUrl(directory, remoteName)`: Get URL for a specific remote.
- `resolveRepositoryGitPaths(directory)`: Resolve the absolute Git directory, shared common directory, and bare-repository state without collapsing linked worktrees into separate repositories.
- `getRepositoryRemoteUrls(directory)`: Read fetch and push URLs through Git for worktree and bare repositories. A remote with no fetch URL, such as a git-annex special remote, is left out: Git reads its name as the URL, and that name would reach repository identity as an endpoint that fails validation. Callers must redact these values before returning them to clients.

Author-profile application never sets or unsets `core.sshCommand` or `credential.helper`. This includes legacy SSH/token/HTTPS fields. Applying the `global` profile is `clearLocalIdentity(directory)`: it unsets repository-local `user.name`, `user.email`, `user.signingkey`, `commit.gpgsign`, and `gpg.format` so the repository falls back to the person's own Git configuration, which Pialo reads but never writes. It succeeds on a machine that has no author of its own — "no override applies here" is true either way — and answers with the author it found, or with `profile: null`. Legacy `authType`, `sshKey`, and `host` values may remain in private profile records for migration, but profile routes reject those fields in client input and strip them from every response. Public edits merge into the private record so retained migration data is neither deleted nor accepted back from a client. VS Code `setGitIdentity` enforces the same author-and-signing boundary through both its Git extension API and raw-Git fallback. Web, Electron, hosted mobile, and Capacitor mobile use the server implementation.

An identity is one repository's complete answer: signature (`user.name`, `user.email`, signing) and transport (`system`, `anonymous`, or `ssh` with `sshCredentialId`). A managed SSH identity requires an existing key reference; any other transport must not name one. Records written before this contract that carry `account` or the old `account` transport are still read, but the account field is ignored and an unknown transport falls back to `system`. The public profile DTO contains only `id`, `name`, `userName`, `userEmail`, `transport`, `sshCredentialId`, `signCommits`, `signingKey`, `color`, and `icon`. Renderer Git summary routes expose only author name/email, and remote routes expose redacted display URLs. Raw `core.sshCommand` values and remote credentials, query parameters, and fragments remain server-internal.

### Status and Diff Operations

- `POST /api/git/status/batch` accepts `{ directories, mode? }` with 1 to 200 paths and optional `mode: 'light'`. It streams `application/x-ndjson` entries in completion order: `{ directory, isGitRepository, status }` or `{ directory, error, code }`. Up to four directories run at once, using the shared Git service's global status limit. Disconnecting stops admission of remaining directories; already running shared reads finish normally. Backpressure pauses workers, and no-transform disables response buffering through compression. One failed directory leaves other results valid. The shared HTTP adapter coalesces command-palette and background reads into this route; the single-directory GET remains supported.
- `getStatus(directory, { mode })`: Get comprehensive Git status including current branch, tracking, ahead/behind, file changes, diff stats, merge/rebase state. A rename or copy row carries the source path as `previousPath`, which the per-file diff reads need. `mode: 'light'` skips the diff stats. A read asks Git each question once: in the desktop app every Git process is forked from the Electron main process, which carries Chromium's open profile files into each fork, and endpoint security scanners rescan those files at every fork (#5481). One `rev-parse --git-dir --show-toplevel` answers both whether the directory is a supported repository and where its root is (`isGitRepository` uses the same probe), and one `rev-parse --git-path` locates `MERGE_HEAD`, `MERGE_MSG`, `rebase-merge` and `rebase-apply`, which are then checked as files; `MERGE_HEAD` is resolved only when its file exists. A `rev-parse --verify --quiet` probe through simple-git cannot replace that file check: simple-git reports its silent exit 1 as success. `unborn` is true when the branch has no commit yet (`rev-parse --verify --quiet HEAD` exits 1, probed alongside `git status`); Git otherwise reports such a branch like an empty one, and clients keep repositories nested under such a root reachable. One read runs per directory at a time and at most four run across directories (`serial-refresh.js`): a call made while a read is running waits for one follow-up read that starts after the call, so no caller gets a snapshot older than its request, and every caller that arrives during one read shares that single follow-up at the widest mode any of them asked for. Clients refresh after every completed agent tool call and from several surfaces at once; on a large repository (a status read is half a dozen or more Git processes walking the working tree) this bound is what keeps identical `git status` processes from piling up side by side. A slot is held only while the read is alive: every process the read spawns is killed after two minutes without output (one minute for the untracked-directory listing, thirty seconds for the repository probe), so a Git process that hangs, which happens on Windows, fails that read instead of holding a slot until someone kills it by hand. On Windows the listing is ended with `taskkill /T`, because the spawned `git.exe` is Git for Windows' launcher and killing it alone leaves the real `git` child walking the tree as an orphan. Untracked files are listed with `-unormal` and each new directory is then expanded to its files with a bounded `ls-files` listing (`UNTRACKED_DIRECTORY_EXPANSION_LIMIT`, 1000): up to that many files the result equals `-uall`; beyond it the directory stays one `dir/` entry, because `-uall` would walk a forgotten build or dependency directory in full on every read. A nested repository stays a `dir/` entry as before. A status read never writes the index (#2229): its commands run with `GIT_OPTIONAL_LOCKS=0`, and the working-tree stats come from `git diff-files -M --numstat`, because `git diff` rewrites a stale index even with that variable set. Otherwise each read holds `.git/index.lock` for as long as refreshing the index takes, and a `git commit` the user runs in a terminal at that moment fails with "index.lock: File exists". The cost is that the server never refreshes stale index timestamps itself, so after many files are touched without changes each read compares their contents until a command the user runs refreshes the index.
- `getTrackingBranch(directory)`: Upstream of the checked-out branch as `remote/branch` (the same value as `status.tracking`, including an upstream whose remote ref is gone), or `null` when HEAD is detached or unborn or no upstream is configured. Reads refs and config only. Callers that need just the tracking name (GitHub PR status polling, PR creation) use this instead of `getStatus`.
- `getPathsWithoutChanges(directory, paths)`: Named paths with no uncommitted changes or which Git cannot resolve. Each path is checked literally with `status --porcelain --untracked-files=all` in the supplied directory, including staged, unstaged, deleted and untracked files.
- `isAncestorOfHead(directory, sha)`: Check whether a commit is reachable from the checked-out `HEAD`.
- `getDiff(directory, { path, staged, contextLines, previousPath })`: Get diff output for files or entire working tree with full Git blob identities. Untracked symbolic links are represented as link entries without following their targets. `previousPath` names a rename's source; see the pathspec note below.
- `getPathDiff(directory, { path, staged, contextLines, previousPath })`: `getDiff` for one path, returning `{ diff, submodule }`. `submodule` is `null` for ordinary paths. For a gitlink it is `{ headCommit, indexCommit, worktreeCommit, hasTrackedChanges, hasUntrackedFiles, hasConflict }`, because a submodule that only gained untracked files shows as modified in status while its patch is empty. `worktreeCommit` is `null` when the submodule is not checked out. An unmerged gitlink has no single index commit, so it reports `hasConflict: true` with `indexCommit: null`. Exposed as `GET /api/git/diff`.
- `getPathDiffs(directory, { paths, staged, contextLines, concurrency })`: `getPathDiff` for many paths of one side, resolving the repository once and running a bounded number of reads at a time. Returns one entry per input path in order, `{ path, diff, submodule }` or `{ path, error, code }` with `code` one of the path error codes below or `null`; one failed path never fails the others. Exposed as `POST /api/git/diffs` (body `{ paths, staged, context }`, at most 1000 paths per request), which the Changes find bar uses to read a working-tree changeset in one request.
- Paths come from an earlier status listing and can stop resolving. Per-path operations reject with `error.code`: `path_not_found` when the path is absent from the working tree, index, and HEAD (for example, a file removed after the listing), `nested_repository` when the path is a directory holding its own `.git` that is not a submodule (status lists it as `dir/`), and `untracked_directory` when the path is a directory status kept as one `dir/` entry because it holds more untracked files than the expansion bound. `GET /api/git/diff` and `GET /api/git/file-diff` answer these with 404, 422 and 422 and a `{ error, code }` body instead of 500. Entry existence is read from `ls-files --stage` and `ls-tree` modes, not `cat-file -e`: a gitlink's commit is not in the parent's object store, and simple-git reports that silent exit 1 as success.
- `GET /api/git/diff`, `GET /api/git/file-diff`, and `POST /api/git/diffs` answer a non-repository directory with HTTP 409 and `{ code: 'not_repository', error: 'This directory is not a Git repository.' }`, without warnings or errors in the server log. This applies both to plain folders and repositories whose `.git` disappeared. Request validation still runs first; unrelated Git failures remain 500. The HTTP adapter rejects these reads with the server message, which existing desktop/web and mobile diff error views display. A failed batch has no successful per-path entries.

- `getRangeDiff(directory, { base, head, path, contextLines, includeWorkingTree, previousPath })`: Compare the merge base of the exact selected refs with `head`. With `includeWorkingTree: true`, compare with the checked-out branch's current files instead, including committed, staged, unstaged, and untracked work in one net diff. This mode rejects a head that is not the checked-out branch. Exposed as `GET /api/git/range-diff`; omit `path` for the whole comparison.
- `getRangeFiles(directory, { base, head, includeWorkingTree })`: List changed paths using the same comparison as `getRangeDiff`. A successful empty list means the final files match the merge base, even if staging and working-tree changes cancel each other out. With `includeWorkingTree: true` each entry also carries `revision`: the merge base plus the file's `lstat` signature (size, mtime and ctime in ns, mode, inode; `missing` for a deleted file). It moves exactly when that file's patch can change, so the Changes view re-reads a patch only after the merge base moved or the file was written. A same-size edit with the same line counts still moves it; a status refresh that wrote nothing does not.
- `getRangeFileVersions(directory, { base, head, path, previousPath, includeWorkingTree })`: Both versions of one file as `data:` URLs, for documents the viewer compares itself. Exposed as `GET /api/git/range-file-versions`. `previousPath` names a renamed file on the base side, as it does in `getCommitFileDiff`.
- Both range operations honor refs literally. A local `main` is never replaced with `origin/main`, and an unavailable ref fails rather than choosing a different remote. The UI picker sends qualified refs to distinguish local and remote branches with matching display names.
- A rename is read only when both of its paths are named: Git filters the pathspec first and detects renames among what survives, so the destination alone comes back as a whole new file. Status rows carry the source as `previousPath`; every per-file read above accepts it. Both paths are file names, never patterns: `readDiff` marks each `:(literal)`, and `getRangeDiff` runs every Git command of the read with `--literal-pathspecs` (its temporary-index pass also under `GIT_LITERAL_PATHSPECS`), so a source such as `a[1].txt` never pulls in `a1.txt`. `getFileDiff` takes the old side from where its patch starts: `HEAD:<source>` when staged; otherwise the index entry, which a rename can hold at either path, and `HEAD:<source>` only when the index has no merged entry (a conflict), so an unstaged read never shows what is already staged.
- Working-tree comparisons use the real index read-only. When untracked paths exist, a temporary copy of the index receives intent-to-add entries so Git computes additions, deletions, recreations, and renames together. Current contents come from the working tree, symlinks remain links, ignored files stay excluded, and temporary files are removed on success or failure.
- `getFileDiff(directory, { path, staged, previousPath })`: Get original and modified file contents for a single file (handles images as data URLs and symbolic links as their link-target text). For a submodule, both sides are Git's `Subproject commit <sha>` text (HEAD against the worktree checkout, or against the index when `staged`) and the result carries the same `submodule` state as `getPathDiff`; other paths return no `submodule`, which the route sends as `null`.
- `listUntrackedPaths(directory)`: List individual untracked file paths honoring ignore rules. Much cheaper than `getStatus` when that is all a caller needs. Deliberately not `--directory`: collapsed directory entries end in a slash and are rejected by the per-file diff helpers, so a caller would silently lose every file inside a new directory.
- `getUntrackedDiffs(directory, filePaths, { concurrency, contextLines })`: Diffs for untracked files against an empty tree. Resolves the repository context once instead of per file (`getDiff` re-resolves every call, costing an extra `rev-parse` each time) and bounds how many diff processes run at once. Returns one entry per input path in order; unreadable paths yield `''` rather than failing the batch.
- `collectDiffs(directory, files)`: Collect diff output for multiple files.
- `revertFile(directory, filePath, options)`: Revert a file. Default scope `all` discards staged and working-tree changes; scope `working` discards only unstaged/working-tree changes.
- `stageFile(directory, filePath)`: Add one file path to the index.
- `unstageFile(directory, filePath)`: Remove one file path from the index while preserving working-tree content.
- 撤销、暂存、取消暂存与提交均以 `:(literal)<path>` 向 Git 声明精确路径，避免文件名中的 `[`、`*`、`?`、`\` 或前导 `:` 被当成通配符；`toGitPath` 仅在 Windows 上把 `\` 规范为 `/`；`buildGitEnv` 移除继承的 `GIT_LITERAL_PATHSPECS`，防止 `:(literal)` 前缀失效同时不污染用户 pre-commit 钩子。带 `stageFiles` 的部分提交通过 `index-snapshot.ts` 备份并经 `update-index -z --index-info` stdin 恢复其余已暂存条目的原始模式与 blob，超过 64 条路径时改用整树列表再由服务端过滤，并在路径含 NUL、U+FFFD 或未命中索引与 HEAD 时立即中止提交。
- `applyHunk(directory, filePath, options)`: Apply a single-hunk patch via `git apply`. `options.action` is `stage` (`git apply --cached`), `unstage` (`git apply --cached --reverse`), or `discard` (`git apply --reverse` in the working tree). Inside the index mutation queue, the server verifies that the complete patch exactly matches one current three-context-line hunk for that file and scope, then runs `--check` before applying. Applicability alone cannot prove an unstaged change: old staged or committed hunks can reverse cleanly too. Stale, historical and multi-file patches fail with a refresh error. Temporary patch files are removed on success and failure; hunk content retains CRLF bytes.

#### Why non-repository diffs fail explicitly

A stale status row can outlive its repository. Returning empty contents would replace a real comparison with an apparently successful empty diff and poison the client cache. A quiet 409 preserves the distinction and lets the existing error views explain why the comparison is unavailable.

### Branch Operations
- `getBranchBase(directory, branch)`: The branch's recorded parent, `branch.<name>.gh-merge-base` (the key `gh pr create` also reads as its default base), while it still names a ref; else a named creation source from the reflog. `createWorktree` records the parent when a new branch starts from another branch, and `rebase` records the branch it lands on (a local or remote-tracking branch; a commit, the branch's own remote copy or a detached HEAD leave the record alone), so a stacked branch keeps its lower layer as its base through a rebase. Either answer moves up to a nearer stack layer when one exists (see *Why a stale parent moves up to the nearest stack layer*). After a rebase with no such layer, the creation source is no longer a current parent record, so return `null` and let the user choose a base. A source that is the branch's own remote copy (`git switch feat` records `Created from refs/remotes/origin/feat`) is not a parent either and also returns `null`. Explicit per-runtime, directory, and branch choices in the shared UI outrank detection.
- `getBranches(directory, { remote })`: Get local branches and remote branches. The default answers from local refs alone, as `git branch -a` does. `remote: 'live'` (route `?remote=live`) also asks each remote with `ls-remote --heads`, described under the branch list below, and runs only when the person asks for it. On a detached HEAD, git's `(HEAD detached at <ref>)` line is left out of `all` and `branches`: listed under the tag or commit name, it looked like a branch, and picking it checked out the same ref again. `current` still carries that name.
- Commit integration is local-only: it may fast-forward to an existing local upstream ref, but never fetches implicitly. Refresh remote-tracking refs through an explicit planned Fetch operation before integration when current remote state is required.
- Ordinary worktree validation and creation from a remote branch that has no local remote-tracking ref fetch that single branch first (`git fetch <remote> +refs/heads/<branch>:refs/remotes/<remote>/<branch>`), because the branch list offers never-fetched remote branches. A failed fetch reports `Remote branch not found`. Upstream setup is local-only.
- `getUnpushedBranchCounts(directory, branchNames)`: Count commits ahead of each locally known upstream for up to five supplied local branches. This reads local refs only and omits branches without an upstream.
- `createBranch(directory, branchName, options)`: Create and checkout a new branch.
- `checkoutBranch(directory, branchName)`: Checkout an existing branch. A remote-tracking name (`origin/main`, or the `remotes/`-prefixed form) resolves to the local branch of that name, created with `--track` when it does not exist yet, because the branch selector offers remote branches as places to work rather than commits to inspect — a literal checkout of the remote ref would detach HEAD. A local branch whose own name looks like a remote ref wins over that resolution. 其余分支名拒绝以 `-` 开头并通过 `git checkout <name> --` 强制按引用解析，避免不存在的分支名撞上同名文件或目录时静默还原工作区修改。The returned `branch` is the branch that was actually checked out, which callers should report instead of the requested name.
- `deleteBranch(directory, branch, options)`: Delete a branch (supports force flag). 删除前先拒绝空串、NUL、前导 `-` 并通过 `git check-ref-format refs/heads/<name>` 校验字面本地分支名，避免 `@{-1}` 等缩写或选项参数误删其他分支；非法分支名以 `statusCode: 400` 拒绝，探测超时或启动失败保持服务端错误。Scheduled cleanup uses `ifExists: true` so recovery after a completed branch deletion succeeds; only a confirmed missing ref is ignored, while operational Git failures still throw.
- `renameBranch(directory, oldName, newName)`: Rename a branch and preserve upstream tracking.
- `getRemotes(directory)`: Get list of configured remotes.

#### Why a stale parent moves up to the nearest stack layer

The parent record is written once, when Pialo makes or rebases the branch. A stack rearranged by hand (`git rebase` in a terminal, an agent's restack) keeps the old record, and comparing against a lower layer shows the middle layer's commits as the branch's own. Rewriting the record on every terminal rebase is impossible, so `findNearerStackLayer` reads the stack from the commits: the nearest local branch whose tip sits on the branch's first-parent line above the recorded (or created-from) parent. It only looks above a named parent, so a branch made on the default branch never picks up an unrelated branch. A branch merged in from the side is off the first-parent line and does not count. A candidate must itself have been made below the branch. Its recorded parent, or a reflog creation source naming another local or remote-tracking branch, says so. A candidate made from `HEAD` (`git checkout -b` on the layer below, the usual way to stack) or a revision such as `HEAD~1` counts only when the commit it started at, the oldest entry of its reflog, is at or below the lower parent, or is a tip the lower parent's own reflog remembers (the whole stack moved onto a newer base rewrites that tip); a backup or a child of the branch started on the branch's own commits above it. Two such names at the nearest commit answer nothing new, and the record stands. Trusting the record alone was the rejected alternative; it was right until the first manual restack. Reading the topology alone, without the record, was rejected too: after Pialo moves a branch onto a sibling stack, no layer sits above the old parent, so only the record knows it.

`rebase` records its destination only once the rebase finishes. A rebase stopped on a conflict keeps the pending parent in a file inside git's own `rebase-merge`/`rebase-apply` folder, which `continueRebase` reads; git deletes that folder on finish or abort, so a rebase finished or aborted in a terminal leaves no stale record behind.

### Worktree Operations
- `resolveWorktreeTopLevel(directory)`: `{ root, prefix }` from one `git rev-parse --show-toplevel --show-prefix`: the checkout root and where `directory` sits inside it (`''` at the root, `ai` for `<root>/ai`). When git fails the answer is `{ root: directory }` without `prefix`, so a failed read is never taken for "at the repository root"; `GET /api/git/toplevel` passes that through and callers of `prefix` treat its absence as unknown.
- `getWorktrees(directory)`: List all git worktrees for a repository. A directory outside any repository (or one that does not exist) is an authoritative empty list; any other git failure throws so callers keep their last known topology instead of clearing it. `GET /api/git/worktrees` answers such a failure with 500. A bare repository has no `--show-toplevel` answer, so the listing runs from the directory itself; the bare entry git lists for the repository's own directory is not a checkout and is left out of the result.
- Task titles: a worktree's task title is its branch's description (`branch.<name>.description`, the first line, at most 120 characters), so every client reads it, `git branch -m` carries it and deleting the branch drops it. `getWorktrees` 通过 `readBranchConfigRecords` 读取标题配置：无匹配键（退出码 1）视为空，其他读取失败会直接抛出，让客户端保留上一份拓扑。`setWorktreeTaskTitle(directory, { title, by })` writes it (`readWorktreeBranchName` 在 rebase/bisect 临时分离 HEAD 时也会恢复目标分支名): `by: 'user'` always (an empty title clears it) and forgets the agent's copy; `by: 'agent'` only while the description is empty or still the one the agent set (`branch.<name>.pialoAgentTitle`), otherwise it answers `applied: false` with the user's title. A detached worktree has no branch and is refused with 409. A worktree made for a pull request or an issue starts with that item's title: `POST /api/git/worktrees` takes it as `taskTitle` and, once the worktree exists, `seedBranchTaskTitle` writes it as the agent's (so the agent may replace it with a short name, and a user's title is never overwritten). A write publishes a topology change so clients list again. `PUT /api/git/worktrees/title` is the user's rename.
- Pinned worktrees: the user pins a worktree's task to the top of the sidebar, kept beside its title in the branch's config (`branch.<name>.pialoPinned`, the time it was pinned), for the same reasons. `getWorktrees` 通过 `worktree-branch.ts` 中的 `readBranchConfigRecords` 读取置顶与标题配置：仅将 Git 退出码 1（无匹配键）视为空结果，其他读取失败会直接抛出，让客户端保留上一份拓扑而不会把已置顶的 worktree 全部掉出置顶列表。rebase 或 bisect 导致 HEAD 临时分离时，`readWorktreeOwnBranches`、`setWorktreePinned`、`setWorktreeTaskTitle` 与 `isWorktreeDirectoryPinned` 会从 worktree 自身的 `rebase-merge/head-name`、`rebase-apply/head-name` 或 `BISECT_START` 恢复目标分支名用于查找标题、置顶、改名及取消置顶（返回的 `branch` 字段仍与 Git 一致为空）。A pin filed in one of the user's pin lists stores the list's id after the time (`<at> <list>`) and is returned as `pinList`; a build that knows no lists reads that value as no pin, so the worktree stays in its project there. `setWorktreePinned(directory, pinned, list)` (`PUT /api/git/worktrees/pin`, body `{ pinned, list? }`) writes or clears it and publishes the topology change; pinning a pinned worktree, or moving it to another list, keeps the first time. A detached worktree is refused with 409.
- `observeWorktreeTopology(directory)`: Compare the repository's registered linked-worktree set with the last one seen for it and notify `subscribeWorktreeTopologyChanges` listeners when it changed. The set is fingerprinted from the `worktrees` directory under the common Git directory (mtime, entry names and each entry's HEAD, so renaming a checked-out branch from a terminal counts as a change), so the check is a stat and a readdir; the common directory is resolved with `git rev-parse --git-common-dir` once per requested directory and cached. The first observation only records a baseline. Never throws.
- `subscribeWorktreeTopologyChanges(listener)`: Listener receives `{ directories, at }`, where `directories` are every directory of that repository the server has observed, so clients can map them onto registered projects. Returns an unsubscribe function.
- `validateWorktreeCreate(directory, input)`: Validate worktree creation parameters (mode, branchName, startRef, upstream config).
- `waitForActiveWorktreeBootstrap(directory)`: Join this process's tracked checkout, hydration, and setup tasks. It awaits the existing promises, including tasks registered by early-return creation, without polling status. With no tracked task it returns immediately; callers still check `getWorktreeBootstrapStatus` to distinguish success from failure or interrupted recovery. Completion says nothing about the Pi host attaching the checkout.
- A new branch made from a named branch (`mode: 'new'` with a local or remote-tracking `startRef`) records that branch as its parent in `branch.<name>.gh-merge-base`. A write that fails leaves the reflog to answer and never fails the creation; deleting the branch removes the key with the rest of its config.
- `createWorktree(directory, input)`: Create from a new or existing branch and optionally set upstream tracking. Population disables hooks and executable filters. The checkout then runs hydration and the configured project setup. When a remote-tracking ref is refreshed and the fetch fails, the current tracked branch can fall back to its local version with `sourceFetchFailed`. Other remote start refs need an existing local ref.
- `removeWorktree(directory, input)`: Remove a worktree (optionally delete local branch). The local branch is kept, and the removal still succeeds, when another checkout holds it or a remote's `refs/remotes/<remote>/HEAD` names it as the default branch; the delete dialogs (`canDeleteWorktreeBranch`, `packages/ui/src/lib/worktrees/worktreeStatus.ts`) do not offer the branch toggles for such a branch. `--force` discards uncommitted work, so callers that must keep it snapshot first. A directory that is not a registered worktree is deleted only when it sits inside the data-dir worktree root (`<pialo data>/worktree/<projectID>`), never inside a configured `worktree.directory`, which can be shared with other projects (`".."`); inside a configured folder only a registered worktree that git failed to delete is removed. A registered linked worktree is released through the caller-injected `input.disposeInstance` hook after the match is confirmed and before `git worktree remove`, while the directory path still resolves. `DELETE /api/git/worktrees` builds that hook from Pi's `disposeDirectoryTree`, which stops every live session in the tree with a bounded wait; a failed or timed-out release aborts removal instead of deleting a tree Pi still serves. The primary workspace and the orphan fallback never dispose, because neither is a registered linked worktree. From the release until the removal settles the worktree counts as being removed, and a busy failure releases the sessions again before the next attempt. A failed `git worktree remove` (run with `-c core.longpaths=true`) that got as far as deleting is followed by a registration check: git drops the registration once it starts deleting, whatever stops it then, a busy folder or a path too long for git even with long paths on (#5734). A worktree git no longer registers is finished as an orphan through `fs.rm`, which handles paths past git's limit; only a still-registered worktree with a busy failure is retried. A refusal before any deletion (a locked worktree) exits 128, as every git `die` does, and is reported as it is without the check: a registration that vanished meanwhile for another reason must not get the untouched folder deleted.
- `waitForWorktreeRemoval(directory)`: resolves once no removal of a worktree holding `directory` is in progress, at once when none is. Directory-scoped readers await it before opening a transcript.
- `snapshotWorktree(directory, { ref })` (`POST /api/git/worktrees/snapshot`): Record the worktree's complete state (HEAD plus staged, unstaged and untracked-but-not-ignored files) as a commit whose parent is HEAD, stored at `ref`. Only `refs/pialo/runs/<group>/<session>` refs are accepted, so snapshots never appear as branches or tags. A throwaway index (`GIT_INDEX_FILE`) keeps the real index, HEAD, branch and files untouched; the commit uses a fixed Pialo identity. Returns `{ ref, commit, head }`. Used by multi-run Keep and code fusion (`packages/ui/src/lib/multirun/DOCUMENTATION.md`); VS Code implements it in the bridge git runtime.
- `isLinkedWorktree(directory)`: Check if directory is a linked worktree (not primary).

### Worktree create command

A project's personal `createWorktreeCommand` (`../projects/DOCUMENTATION.md`)
reaches `createWorktree` as `input.createCommand` and replaces
`git worktree add --no-checkout` plus the background populate
(`createWorktreeWithCommand`).

- The branch is made first, the way `worktree add -b`/`-B` would make it
  (`git branch [--no-track] <branch> <start>`), so every command does one
  thing: check out the existing `$WORKTREE_BRANCH` at `$WORKTREE_PATH`, which
  does not exist yet. It runs from the primary checkout through the setup
  command runner (stdin closed, own process group), stopped after 10 minutes.
- A failure throws `WORKTREE_CREATE_COMMAND_FAILED` with the end of the
  command's output. A branch this attempt made and no checkout holds is
  deleted again.
- Success requires a registered worktree of this repository on that branch at
  the path's real location. A tool that keeps the checkout in its own store and
  leaves a symlink at the path is adopted at the store path, and that is the
  path the response, the bootstrap record and the client use.
- The command populates the checkout itself, hooks and filters included, so
  the bootstrap skips `populateWorktreeWithLockRecovery`. Hydration, upstream
  setup and setup commands run as usual.
- The worktree's admin folder (`<common dir>/worktrees/<id>`) gets an
  `pialo-created-by-command` mark. `removeWorktree` passes git's second
  `--force` for a locked worktree only when it carries the mark. The mark holds
  the path the command was given when the tool left a symlink there; removal
  deletes that symlink while it still names the removed worktree, so the name
  is free for the next worktree.

#### Why the request waits for the command

`returnAfterDirectoryCreated` makes the folder before git runs, so the client
can open the session at once. A command needs the path free, and a tool may put
the checkout elsewhere, so the path is not known until it finishes. With a
create command the request waits and answers with the real path; the VS Code
webview sends that request without the bridge's 30 second timeout.

#### Why the lock is overridden only for marked worktrees

Copy-on-write tools lock their worktrees, and `git worktree remove --force`
refuses a locked one, so a worktree made this way could not be deleted from
the app. A lock anyone else set means "do not remove", and removal keeps
refusing it; the mark tells the two apart without reading the lock reason,
which every tool words differently.

### Worktree location
- New worktrees go under Pialo's `worktreeDirectory` setting when it is set: relative paths resolve against the project's canonical checkout, absolute paths are used as-is, and a leading `~` means the user's home directory. Pialo appends the worktree name to that folder, so only the name is added.
- Both runtimes use `readWorktreeDirectorySetting` in `packages/web/server/lib/git/service.js`, which reads `<PIALO_DATA_DIR>/settings.json`. Relative directories resolve against the canonical checkout, and a linked worktree sees the same saved value.
- When the setting is absent, or names no usable directory, worktrees keep landing in Pialo's data-dir folder keyed by project ID. Changing the setting only affects worktrees created afterwards; nothing is moved.
- `removeWorktree` deletes an unregistered leftover only under the data-dir root, so worktrees created before the setting was set stay removable while a shared configured folder such as `".."` can never make a sibling project eligible for deletion; a config read failure there falls back to the data-dir root instead of blocking the removal. Creation still fails loudly on an unreadable config so a worktree is never created in an unchosen folder.
- The same Pialo setting applies in both runtimes; a checkout cannot carry a repository-owned worktree root.

#### Why preview and creation resolve the parent after creating it

Preview and creation return the filesystem-resolved path Git lists, including when home, `XDG_DATA_HOME` or `worktree.directory` contains a symlink. The parent can be absent for the first worktree, so these operations create it before calling `realpath`. The resolved parent also owns candidate selection and failed-create cleanup. Context resolution leaves the worktree parent untouched. A resolution failure rejects the operation before a candidate is created.

Existing sessions keep their stored directory. Pi does not move a session's directory in this stage; open the real worktree path as a project instead.

### Worktree teardown commands

`DELETE /api/git/worktrees` takes an optional `teardownCommand`: the project's
`teardownWorktree` list joined with `&&`, after the client's trust prompt
(`resolveWorktreeTeardownCommands` in
`packages/ui/src/lib/sharedTrustConfirmation.ts`). `POST
/api/git/worktrees/teardown` runs it alone and removes nothing
(`teardownWorktree`). An archive uses that route before it archives any session,
so a failing teardown leaves the sessions alone, and `POST
/api/git/worktrees/archives` then snapshots what the teardown left; a delete
with a remote branch uses it the same way before the remote delete. It runs through the same shell runner as the setup
commands, with the worktree as working directory, stdin closed, and the
project's current environment (both routes are user actions). The request
waits for it, so it is stopped after 5 minutes and the removal fails as for any
other failing command.

- It runs before anything is touched: before the bootstrap record is cleared,
  the Pi sessions released and `git worktree remove` runs.
- A failing command throws `Worktree teardown command failed, so the worktree
  was kept: <output>` with `code: 'WORKTREE_TEARDOWN_FAILED'` and leaves the
  worktree, its instance and its branch as they were; `<output>` keeps only the
  last 2000 characters. The routes answer 500 with that text and the code. The
  delete toasts (the delete dialogs, mobile and the overview) then offer
  "Delete without teardown", which repeats that delete with the same options
  and no teardown command, and stay until answered or closed. Only that click
  skips a teardown.
- A registered worktree whose folder is already gone skips the teardown, so a
  folder deleted outside the app stays removable. So does a worktree whose
  bootstrap failed: its setup commands never ran, and the teardown would run
  against a checkout that may not have landed. An unregistered leftover never
  runs it.
- The client prompts for trust before a shared teardown command. Concurrent deletes in one project share the answer. Server-side cleanups for scheduled tasks and failed session moves carry no teardown command.
- A delete that also removes the remote branch checks that the remote is
  ready, then runs the teardown alone, then plans and runs the remote delete,
  then removes the worktree without a teardown command
  (`runBoundRemoteBranchDelete`'s `beforePlan`). A remote that refuses stops
  nothing, and a failing teardown never reaches the remote delete.

#### Why a failed teardown keeps the worktree

The commands exist to stop what lives in the folder (a Docker stack, a dev
server). Deleting it anyway leaves that process running against a folder that is
gone, or fails `git worktree remove` halfway. A failed removal already restores
the sessions archived for it (`packages/ui/src/lib/worktrees/worktreeRemovalFlow.ts`),
so keeping the worktree fits the existing failure path. The command list is
shared with the whole team, so one broken command must not block a delete:
"Delete without teardown" lets the user go on, and only by hand.

#### Why the client's rollbacks still run teardown

A worktree removed because session creation, a session move or an archive
restore failed right after creating it has run its setup commands, which may
have started what the teardown stops. Skipping the teardown there would leave
that running with nothing on screen; a failing teardown leaves a worktree the
user sees and can delete. A worktree whose bootstrap failed is the exception
above.

### Worktree removal with .git directory symlinks

Server removal supports the `.git` directory symlinks used by git-annex. Only a
registered, non-primary worktree qualifies. The resolved target must be a direct
child of this repository's common Git directory's `worktrees` directory. Its
`commondir` must resolve to that common directory, and its `gitdir` backlink must
name this worktree's `.git` entry, not another entry resolving to the same target.

After instance disposal and immediately before native removal, the server saves
the exact link target and writes a complete temporary `gitdir: <metadata>` file.
It atomically moves `.git` to a unique recovery name, then verifies the claimed
entry's identity and target bytes and rechecks the original directories. Only
then does it install the gitdir file by exclusive hardlink creation. A newer
`.git` entry cannot be overwritten. This is not one atomic swap: `.git` is briefly
absent between claiming and installation. The target directory is not written
into. Git performs removal through the existing busy-retry path. Validation
failures never trigger recursive deletion, and branch deletion runs only after
successful removal.

If preparation fails after claiming `.git`, cleanup restores the captured entry
with an exclusive operation while the original directories survive. An unexpected
concurrent file or symlink is preserved rather than replaced with the older link.
Unsupported entry kinds, a newer `.git` entry and failed restoration leave the
claim at its recovery name, which the server logs. Preparation handles this
cleanup itself because it has not yet returned the native-removal rollback hook.

If removal fails, rollback checks the worktree and metadata directory identities
and the temporary file's identity and contents. It then moves `.git` to a unique
recovery name and inspects the claimed entry again. If `.git` disappeared before
that move, rollback leaves it missing. The original symlink is created directly
with an exclusive operation, so a newer `.git` entry cannot be overwritten.
A concurrently changed regular file is put back by exclusive hardlink creation.
A claimed symlink is recreated from its saved target. POSIX preserves the exact
target bytes; Node normalizes Windows separators and absolute-path prefixes.
The symlink's inode, ownership and timestamps are not preserved. The claim is
removed only after rechecking its identity and target bytes. Node detects the
Windows link type from the target, defaulting to a file link if that probe fails.
Unsupported entry kinds and unsafe or failed restorations keep the claim under
its recovery name, and the server logs that path. If original-symlink creation
fails, rollback puts back the gitdir file when safe and keeps the native removal
error as the reported failure. Ordinary successful rollback leaves no recovery
entry behind.

Preparation and rollback recheck directory identities after claiming `.git` and
never create worktree or metadata directories. These safeguards cover changes through
the `.git` path; they are not a filesystem transaction. Writes through file
descriptors opened before the claim, changes to private recovery entries after
the final ownership check, and metadata deletion after the final directory check
are outside this guarantee.

### Worktree archives

An archived worktree is gone from disk but restorable. `archiveWorktree` records
the checkout under `refs/pialo/archive/<id>`: a snapshot commit of every
change git does not ignore (the run snapshot's throwaway index, so the real
index is untouched), whose parent is the commit the branch stood on and whose
message is `Pialo worktree archive` followed by a JSON record (old path,
branch, task title, time, the session ids the client archived with it). It
first waits for the checkout's background population, since a snapshot taken
before the files land records them as deleted, and refuses a checkout whose
files never all landed. A checkout that failed only while fetching submodules
or LFS objects (its bootstrap record carries `hydration`) has every file and
archives like any other. Then the worktree is removed as `removeWorktree` removes it,
keeping the branch. A removal that fails deletes the ref again only when the
worktree is provably whole (still registered, on disk, in the snapshot's very
state): `git worktree remove --force` deletes files before it gives up on a
busy one, so otherwise the archive is kept and the call fails with
`WORKTREE_ARCHIVE_PARTIAL`, the snapshot being the only copy of what went.
Its message says to restore once nothing holds the folder only when the
folder is busy; any other leftover is named by its path with the error that
stopped its deletion.
Only a linked worktree git registers for this repository is archived, never
the primary checkout or a stray folder, and one worktree is archived once at a
time (`WORKTREE_ARCHIVE_IN_PROGRESS` for a second call). A worktree whose folder
was deleted outside the app (git reports it prunable and the folder is absent)
has nothing to record: its snapshot equals the commit it stood on, the removal
drops its registration, and restoring it brings back the branch. A folder that
lost only its `.git` file is prunable too, but its files are still there, so
that archive fails and leaves no ref.

`listWorktreeArchives` reads the refs (`GET /api/git/worktrees/archives`).
`restoreWorktreeArchive` runs in a new checkout of the archive's branch (or of
its head commit, when the branch is gone) that the client created through the
normal worktree creation, so setup commands run. It first waits for that
checkout's background population (`waitForActiveWorktreeBootstrap`) and refuses
a failed one: changes applied while git still fills the folder raced the
checkout. It then `cherry-pick --no-commit`s the snapshot, which applies it on
top of whatever the branch gained since, and unstages it, and deletes the ref.
A conflict leaves git's conflict state, which holds both sides, and deletes
the ref too: kept, the archive would still claim sessions that are back at
work. When git refuses to apply anything (files the setup commands wrote would
be overwritten), the ref stays and the call fails with
`WORKTREE_ARCHIVE_NOT_APPLIED`; the client then removes the checkout it made,
so a retry finds the branch free. `deleteWorktreeArchive` deletes the ref and, with `deleteBranch`, the
local branch unless a checkout uses it again.

#### Why the ref is the record

The repository is the only store: every client of it sees the same archives,
nothing can drift from git when branches are cleaned up by hand, and the ref
keeps the snapshot from `gc` until the archive is deleted. `git stash` was the
obvious alternative and was rejected: the stash stack is shared by every
worktree of the repository, so another session could pop or drop the entry.
Files git ignores (`node_modules`, `.env`) and nobody staged are not kept; the
project's setup commands bring them back on restore.

#### 暂存区第二父提交与子模块归档设计

- **暂存区第二父提交（`worktree-snapshot.ts`）**：当工作树索引与 `HEAD` 树不同时，归档快照会以第二父提交保存当前索引树，并把暂存但被 `.gitignore` 忽略的文件与暂存删除但仍在磁盘的文件纳入快照；冲突中的工作树（索引含 unmerged 条目）直接拒绝归档。还原时对含第二父提交的快照优先执行 `git -c apply.whitespace=nowarn stash apply --index`；若无法直接应用，仅在磁盘文件已完整承载全部暂存内容时退回 `cherry-pick -m 1 --no-commit` 并重新暂存被 Git 忽略或磁盘无法表达的索引条目（如 `ignore = all` 的子模块指针或 `core.fileMode=false` 下的可执行位）；否则返回 `WORKTREE_ARCHIVE_NOT_APPLIED` 并保留归档。
- **子模块独立裸仓库归档（`worktree-archive-submodules.ts`）**：子模块未推送提交、分支、标签、stash、暂存与工作区更改以及嵌套子模块会复制到 `<git common dir>/pialo-archives/<id>` 的独立裸仓库（避开 `.git/pialo` 项目 ID 文件），元数据写入归档提交消息的 `submodules` 字段（不污染主仓库对象库或 `git log --all`）。若子模块存在其他未推送自定义引用导致无法完整保存，归档以 `WORKTREE_ARCHIVE_SUBMODULE`（HTTP 409）失败且不删除任何内容；还原或删除归档后连同清理该目录。
- **还原前错误码语义**：`restoreWorktreeArchive` 在删除归档引用前的任何失败统一携带 `WORKTREE_ARCHIVE_NOT_FOUND` 或 `WORKTREE_ARCHIVE_NOT_APPLIED`，便于客户端区分“未应用可安全清理新检出”与“响应丢失需保留新检出”。
- **建分支归属与回滚隔离**：`createWorktree` 通过 `branchCreated` 明确告知调用方本次是否新建了本地分支；`removeWorktree` 支持 `createdBranch` 指定待删分支，避免初始化脚本切走分支后回滚误删用户已有分支。
- **非英文 Git 与启动告警隔离（`startup-warnings.ts`）**：`probeRepository` 在 `failOnGitError` 下强制设置 `LC_ALL=C` 并关闭 `GIT_TRACE*`，先剥离启动 `warning:` 行再判定 `not a git repository`；`getWorktrees` 复用该探测区分非 Git 目录与损坏仓库。
- **合并冲突文件的 Diff 与 Hunk 保护（`conflict-diff.ts`）**：`readDiff` 对返回组合 `diff --cc` 或 `* Unmerged path` 的冲突路径改为相对 `HEAD` 读取工作区统一补丁（保留冲突标记）；`applyHunk` 对未合并路径直接拒绝，避免误写回冲突前版本。
- **新建工作树源分支拉取限时**：`fetchRemoteBranchRef` 增加 30 秒超时，避免交互式 SSH agent 或凭据弹窗无限期阻塞创建流程，超时后走既有回退逻辑。
- **远端已删上游分支的提交计数**：当分支 `tracking` 存在且 `ahead === 0 && behind === 0` 时，完整 `getStatus` 通过 `@{upstream}^{commit}` 识别远端已删分支（保持 `tracking` 原值），按无上游逻辑统计未推送提交数并填充 `aheadBase`；统计失败时直接报错，不伪报 `ahead: 0`。
- **SSH 别名下划线与 Git LFS 过滤器加固**：所有 SCP 端点校验器允许 SSH Config 主机别名包含下划线；LFS 发现要求存在指针（或扫描未覆盖全量）时必须配置 `filter.lfs.clean`，缺失时在拉取前返回 `GIT_LFS_CLIENT_MISSING`（并保留安全 `endpoint` 供克隆修复）；非系统传输执行 `git lfs checkout` 时在命令行注入规范的 `filter.lfs.clean`（无 `lfs.extension.*` 时）。

### Worktree topology change tracking
There is no filesystem watcher and no polling. The server notices worktree changes in two ways, and both scale with what users are doing rather than with the number of registered projects:
- Its own `createWorktree` and `removeWorktree` publish a change right after `git worktree add` / `git worktree remove` succeed (creation notifies before background population and setup scripts run).
- `GET /api/git/status` for a repository, `GET /api/git/worktrees` with a non-empty listing, and the batched reads `POST /api/git/projects` when it reads status and `POST /api/git/project-worktrees` (worktree list) with a non-empty listing call `observeWorktreeTopology` beside the response. `POST /api/git/projects` always answers the repository check and reads `status` and `root` (primary worktree root) only when the body's `fields` names them, because a status read costs half a dozen or more Git processes and most callers only ask whether a directory is a repository or where its primary root is. The client batches each field separately, so a repository check never waits on a status read. Each batch route reads up to 200 directories and isolates a per-directory failure so one project's error does not erase the others; they are the reads the startup burst uses instead of one request per project. Clients request status while they work in a repository, and a completed agent tool call already triggers a status refresh, so a worktree added by an agent or from a terminal is noticed on the next such request; nothing runs while the app is idle.

`feature-routes-runtime.js` forwards each change to connected control-event clients as `pialo:worktree-changed` with `{ directories, at }`. A repository nobody sends status or listing requests for is not observed until the next ordinary listing. `git worktree move` rewrites files inside an entry without touching the `worktrees` directory and is not detected. Tracking state is bounded: 500 directory-to-repository entries, 200 repositories, 100 directories per repository, least recently used dropped first.

### Worktree creation from a GitHub pull request
The UI provisions `pr-<owner>` via `ensureRemoteName`/`ensureRemoteUrl`
(HTTPS clone URL preferred over SSH) and checks out
`remotes/pr-<owner>/<head>`. A missing head URL or unreachable fork fails with
a clear error before a worktree is kept. PR worktree requests also carry the
provider's exact head revision; validation and creation reject a local or
remote branch that does not resolve to that revision. A new local PR branch is
created from that immutable revision rather than the mutable remote-tracking ref,
and creation verifies the attached worktree HEAD before bootstrap, removing the
worktree and any branch created by that attempt on mismatch. A local branch of
the same name that an earlier, since removed worktree left behind is reused and
moved to the head (`git worktree add -B`) when it is not checked out elsewhere.
When it only trails the head nothing else happens; when it diverged, because the
head was force-pushed, its old tip is first kept in `<branch>-backup-<short sha>`
and the create result names it in `branchBackup`, which the UI shows in a toast.
A failed attempt puts a moved branch back on its old tip. The head transfer
fetches with a forced refspec, so a force-pushed head replaces the stale
remote-tracking ref instead of failing as non-fast-forward. Failed creation removes
a remote added by that attempt. An existing remote is reused only when its endpoint
is byte-for-byte equal; a different endpoint returns `CONTRIBUTOR_REMOTE_COLLISION`
and no `remote set-url` command runs. Pialo
serializes worktree remote provisioning per repository and remote name so concurrent
creation attempts cannot overwrite each other's rollback. If upstream fetch fails during
bootstrap, tracking is left unset rather than writing `branch.*.remote` /
`branch.*.merge` for a ref that was never fetched.

Worktree creation accepts local and remote-tracking branches. Requests using removed change-request fields return HTTP 400 before Git runs.

The agent tool's `session.moveToWorktree` makes a plain branch worktree
through `createWorktree` for a session that already exists
(`../host-sessions/worktree-move.js`): a new branch, or with
`existingBranch` an `existing`-mode checkout of a local or remote branch. It
checks every named carry path for uncommitted changes in the session's directory
before creating anything, rejecting unchanged or unresolvable paths with 400. It
then moves the uncommitted changes of the files the agent named over with
`stashPush` (`paths`, resolved against the session directory to absolute literal pathspecs),
`stashApply` by commit hash and `stashDrop`, and removes the worktree again
with `removeWorktree` when a later step fails, deleting the local branch only
when the move made it.

### Commit and Remote Operations
- `commit(directory, message, options)`: Create a commit from the current index. An applied identity writes the repository's own `user.name` and `user.email`, and those decide. A repository on the System identity has none on purpose — it says no override applies — so the machine's own author answers, the way Git itself resolves it, and the panel names that author before the commit. With no author anywhere the commit is refused with the two ways to set one. `options.stageFiles` may be provided with `options.files` by older callers to stage only selected unstaged rows before committing, but the shared Git panel now stages/unstages explicitly before commit.
- `removeRemote(directory, options)`: Remove a configured remote (except `origin`).
- `deleteRemoteBranch(directory, options)`: Delete a remote branch.

## Network operation architecture

`createNetworkOperations` is in the Pialo server runtime authoritative for Git network execution. The service owns planning, operation state, credential resolution, every Git transfer process, cancellation, redaction, and cleanup. Its HTTP lifecycle is:

- `GET /api/git/network-context?directory=<path>` reads the repository ID and configuration revision, and returns the redacted fetch and push endpoints and their transport modes. The plan protocol still carries `bindingRevision: 0` for client compatibility.
- `POST /api/git/network-operations` validates an exact operation schema, rejects unknown fields, stores an immutable internal plan, and returns the immutable public plan with `201`.
- `POST /api/git/network-operations/:id/execute` accepts an empty body and starts or joins execution.
- `GET /api/git/network-operations/:id` returns the current snapshot.
- `POST /api/git/network-operations/:id/cancel` accepts an empty body and requests idempotent cancellation.

Applying an identity through `/api/git/set-identity` saves its ID in repository-local `pialo.identityProfile` alongside the signature settings. Linked worktrees share that configuration. System Git remains the default and uses the person's Git configuration and credential helpers. An SSH identity selects its managed key for SSH endpoints and leaves HTTPS to System Git. Anonymous identities can read HTTPS endpoints. Checkout hydration can inherit System Git from the selected parent remote. Managed SSH and anonymous hydration may inherit only within the same protocol, hostname and port. Clone hydration uses exactly its explicit auxiliary grants.

Public snapshots contain `operationId`, `runtimeIdentity`, transport verification and optional verified actor, the redacted target, completed steps, state, and a stable redacted terminal error when applicable. A manual checkout-hydration plan retains the established parent-source transport shape for client compatibility, but that field proves only the selected source authority and is not child-transfer attribution. The internal automatic checkout-hydration operation uses `null` for operation-level transport because its child transfers use independent auxiliary grants; callers receive its bounded hydration result rather than the operation snapshot. Hydration audit records ignore parent transport metadata and use only exact child grant references. URL display endpoints contain no userinfo, query, or fragment; strict SCP displays remain supported. Endpoint fingerprints still cover the normalized transport authority, including query and fragment data when present in repository configuration, without exposing that data. Raw endpoints, repository and temporary paths, credential IDs, and pinned SHAs stay in the process-local internal plan. The default registry holds at most 256 records, expires unstarted plans after 15 minutes, retains terminal records for one hour, and evicts only terminal records for capacity. Restarting the server drops that process-local registry, but `network-operation-storage.js` keeps a bounded durable copy of each public snapshot, without the optional verified actor, in `git-network-operations.json` under `PIALO_DATA_DIR`. After a restart the same-ID read returns the persisted terminal snapshot; a `planned` record recovers as `cancelled`, a `running` record recovers as `outcome-unknown` with a restart message and never expires, and other terminal records expire after the configured durable retention window. A record naming an operation this build does not plan is kept rather than invalidating the file, with one warning per record and store instance, for as long as the record stays in the file, naming what could not be read; the warning prints only the operation, step and error-code names the parser validated as bounded names, never values from the target. Its snapshot envelope, lifecycle state and public-value bounds are still validated. Its completed steps and every terminal error code, including those of ordered sync results, may be bounded names instead of known ones; the ordered sync results themselves still have to be exactly `fetch`, `pull` and `push`. Its target is checked for opaque bounded content rather than for this build's shape rules, so no endpoint, absolute path, credential or process output rides in on a name it does not know. It resolves through the same restart rule and is never resumed. Claiming and updating stay strict, so this build writes no operation, step or error code it does not plan. The local VS Code extension never reads this file or the audit log: its webview sends Git and worktree requests through the extension host bridge (`bridge-git-runtime.ts`) to its own `gitService.ts`.

### Exact-ref transport authority

Push, fetch, pull, remote-branch deletion, and sync accept only full refs. Sources are `refs/heads/*` or `refs/tags/*`; push destinations are heads or tags, deletion destinations are heads, fetch destinations are remote refs, heads, or tags, and pull destinations are heads. Sync narrows its fetch destination to `refs/remotes/*`, names its checked-out pull destination, and requires that destination to equal the exact push source. Planning accepts authoritative HTTPS, `ssh://`, and strict SCP endpoints only, under the same endpoint rule as Clone. Plain HTTP is refused everywhere, including a loopback host. Anonymous transport stays HTTPS-only. A refused push's error leads with the remote's `! [remote rejected]` and `remote: error` lines, redacted, without the progress and hints around them. An `ssh://` endpoint may name its login user, and so may an HTTP(S) endpoint of a repository on System transport (*Why an HTTPS name passes only on System transport*); any other HTTP(S) userinfo, any password, and query or fragment data fail before plan registration or Git argv construction. A repository remote refused for userinfo on a non-SSH URL answers with its own public code, `REMOTE_URL_USERINFO`, so the client can tell the user to remove the name before `@`; the message never repeats the userinfo, which may be a token. Every other refused endpoint keeps the generic `INVALID_REQUEST` reason. The SSH user stays in the internal raw endpoint: display URLs and fingerprints drop it, and URL display endpoints with userinfo fail. Planning validates the repository ID, binding and config revisions, remote, redacted endpoint fingerprint and display URL, and transport mode before resolving refs. Execution repeats authority validation before any subprocess or credential resolution and again immediately before each transfer Git process starts. It also compares a server-internal transport revision derived from effective system, global, local, worktree, and included Git configuration. The revision covers credential helpers and URL-scoped credential settings, SSH commands, URL rewrites, HTTP settings, and remote proxies. Values and origin paths never enter public plans or errors.

Push resolves and stores the source commit SHA while planning, rechecks it during both execution authority passes, and sends exactly `<pinned-sha>:<destination-ref>`. New-branch publication can request local upstream configuration; only after push success does the executor write the exact branch remote and merge ref, and a local configuration failure returns `partial`. An optional force lease is exactly `--force-with-lease=<destination-ref>:<expected-remote-sha>`. Remote deletion sends exactly `:<destination-ref>` and has the same uncertain-outcome rules as push. Fetch sends exactly `<source-ref>:<destination-ref>` with `--no-tags`. Pull pins the checked-out full HEAD ref and its commit SHA during planning, rechecks both before authentication, before fetch, and before merge, fetches to `refs/pialo/network/<operationId>`, merges the fetched SHA with `--no-edit --no-verify`, then deletes the temporary ref. Remote names select authority; Git receives only the server-resolved raw endpoint.

Remote-branch deletion never deletes the remote's default branch. Right before the push, the executor asks the remote with `ls-remote --symref <endpoint> HEAD` through the same transport, and refuses with `INVALID_REQUEST` when HEAD names the destination. Some hosts refuse that deletion and some carry it out, so the check cannot be left to the remote. A worktree can end up on `main`, and deleting its branch would then delete main.

### Why a status read asks one layout question and not five

A status read used to run `rev-parse --git-dir --show-toplevel`, a separate `--verify HEAD`, and a third call for the merge and rebase paths. `status-layout.ts` asks all of it in one `rev-parse --path-format=absolute --show-toplevel --git-path MERGE_HEAD --git-path MERGE_MSG --git-path rebase-merge --git-path rebase-apply --verify HEAD`. The result is trusted only when the exit code is 0, 1 or 128, the output holds five or six lines, and every path is absolute; otherwise the read falls back to the separate probes, so a Git older than 2.31 keeps working. A repository with no commit skips the unpublished-base lookup, which would otherwise run up to six more `git` processes to find a base that cannot exist.

### Why the remote is asked and not `refs/remotes/<remote>/HEAD`

The local symref is written by clone and by fetch on recent git only, and it goes stale when the remote changes its default. A deletion that trusted it could take the real default branch. Worktree removal keeps the local branch on the local symref alone: it runs offline, and a deleted local branch can be fetched back.

### Why an HTTPS name passes only on System transport

Git hands the name before `@` to the credential helper, which picks the stored credential by it. Azure DevOps puts the organization there for that reason, and a person with one token per organization cannot authenticate without it. On System transport the person's own Git and helpers authenticate, so the planner passes the URL as the repository has it: `https://org@host/path`, the name limited to the characters an SSH user may have. Refusing every HTTP(S) name, the earlier rule, made Pull and Sync unusable for such a repository and protected nothing: the URL already sits in the repository's config, display URLs and fingerprints drop the name, and Git's output is redacted before it reaches a client, so a token pasted there does not surface. Managed and anonymous transport keep the refusal: there Pialo supplies the credential or none, and a name in the URL would compete with it. A password is refused on every transport. Checkout hydration reads the same remote as the parent of submodules and LFS: discovery (`discovery-endpoint.js`, `ownRemote`) accepts the name on the repository's own remote and drops it, so a relative submodule URL and the derived LFS endpoint never inherit it and a child transfer on managed or anonymous transport stays name-free. A name on an endpoint the checkout's content names is still refused.

Sync is one server-owned execution and one absolute deadline. Its immutable plan has separate fetch and push remote targets, endpoint metadata, transport modes, credentials, source refs, and destination refs. Planning rejects a detached HEAD, a missing target, or a pull destination that differs from the push source. It never reads upstream configuration, chooses `origin`, or chooses the first remote. Execution fetches the exact fetch refspec, merges that fetched commit into the pinned checked-out branch, then resolves and pins the resulting local commit immediately before sending the exact push refspec. It revalidates fetch authority before fetch and push authority before push, so a successful local integration followed by stale or failed push authority remains visible rather than switching targets.

Managed SSH disables system and global Git configuration for transfers. A private config retains the server user's `safe.directory` entries for repositories Git would otherwise reject. System HTTPS uses the server user's Git credential helpers and TLS configuration. Anonymous HTTPS suppresses ambient credentials.

Managed SSH records live separately in mode-`0600` `git-ssh-credentials.json` under `PIALO_DATA_DIR`. A record contains an ID, absolute private-key path, SHA-256 fingerprint, and optional `passphraseCredentialId`. Credential resolution realpaths the selected key, opens it with `O_NOFOLLOW`, copies bytes from that handle to the exclusive operation-owned `git-ssh-operation-keys/<operationId>.key`, sets mode `0600`, derives its public key, and verifies the stored fingerprint. Existing version-1 records remain readable, including operator-provisioned records outside the managed key directory. Git invokes `ssh-wrapper.js`; the key path stays in `PIALO_GIT_SSH_KEY`. The wrapper uses `-F none`, `IdentityFile=none`, the one verified key, `IdentitiesOnly=yes`, `IdentityAgent=none`, and strict host-key checking. Batch mode is disabled only for a resolved passphrase; password and keyboard-interactive authentication remain disabled. It retains system known-hosts files but has no SSH config, agent, interactive prompt, or alternate-key fallback.

`ssh-passphrase-store.ts` owns passphrases in `<PIALO_DATA_DIR>/git-ssh-passphrases.json` (mode `0600`). The file must be a regular file, not a symlink, and must be owned by the current user with mode `0600`; a wider or foreign file is refused. Writes serialize through one chain, use a same-directory temporary file and rename, and restore the previous bytes when the write fails. A key saved by the previous credential store has a record but no local passphrase, so it reads as unavailable and the UI asks the user to enter it again; the key record itself is preserved. Verification and app transfers use an operation-owned AskPass helper with the secret in the child environment only. Helper files and argv contain no secret, transfer diagnostics redact it, and snapshot cleanup also removes the helper.

### Why passphrases live in a private Pialo file

A managed key already has its own encrypted copy and a record naming its passphrase id. Keeping the passphrase in a dedicated `0600` file avoids a second source of truth in the agent runtime and keeps the Git helpers usable when Pi is not running. Saved passphrases apply only to app-managed Git actions. Terminal and agent-run Git commands use the repository's persistent `core.sshCommand`, which does not retrieve saved passphrases. An encrypted managed key therefore cannot authenticate through that terminal path.

### Why encrypted keys use native Windows OpenSSH

Native Windows OpenSSH starts AskPass through `CreateProcessW`, which cannot execute a `.cmd` file directly. Its command-line support lets an operation-owned `.ps1` run through PowerShell with `-WindowStyle Hidden`; the script reads the passphrase only from its environment and writes UTF-8. Encrypted-key verification and transfers both select `%SystemRoot%/System32/OpenSSH`, because Git for Windows' MSYS OpenSSH does not share that AskPass command-line contract. The Windows OpenSSH client must be installed. Unencrypted keys keep their existing PATH-based behavior.

`credentials.js` owns managed SSH inventory and onboarding through `GitAPI.managedSshCredentials` and `POST /api/git/managed-ssh-credentials`. Explicit `inventory` reads at most 256 store records under a ten-second verification budget. It verifies each actual private key through the same private snapshot verifier as execution, cleans the snapshot, and returns only an opaque credential reference, the safe `SSH` label, stored public fingerprint, and ready/unavailable capability. Missing keys, encrypted or unverifiable keys, and fingerprint mismatches have distinct safe reason codes; one unavailable key does not hide healthy records. Store, inspection infrastructure, deadline, and cleanup failures fail the request rather than returning authoritative empty inventory. Responses use `Cache-Control: no-store`.

Explicit `discover` inspects only immediate entries in the server-approved root, configured by server composition as the server user's `~/.ssh`. It reads at most 128 entries, never recurses, rejects the root and entries when they are symbolic links, and does not parse SSH config, certificates, public-key files, known-hosts files, environment paths, or agent state. Candidate files must be regular, at most 128 KiB, contain a private-key marker, and on POSIX grant no group or other permissions. The operation opens each source with `O_NOFOLLOW`, snapshots bytes from that handle, derives the public key from the actual private key using the optional supplied passphrase, and fingerprints that public key. Keys with missing or incorrect passphrases and permissive keys appear with a safe unavailable reason; unreadable likely filenames may appear without a fingerprint; other unreadable or non-key files are omitted. The public result contains only a safe basename label and, for ready candidates, a random opaque ID plus public fingerprint. It never contains a host path, passphrase, or key content.

Ready candidates live only in the server process and retain no passphrase. The registry holds at most 256 candidates, expires each after five minutes, and may evict the oldest candidate to remain bounded. Restarting the server, expiry, or eviction invalidates the ID. `import` accepts the opaque candidate ID, its exact expected fingerprint, literal `confirmed: true`, and an optional passphrase supplied again by the client. It reopens and re-realpaths the same immediate file, requires the original file identity and timestamps, snapshots and derives the fingerprint again, and rejects changed, expired, unavailable, or mismatched candidates without writing the store. Concurrent reuse of one candidate is rejected. The UI clears the passphrase and candidates after import or a runtime switch; editing it requires new discovery and confirmation.

A successful import exclusively copies the verified operation snapshot to a random operation-owned filename under mode-`0700` `PIALO_DATA_DIR/git-ssh-private-keys`, sets the file to mode `0600`, and appends an opaque version-1 record through the store's cross-process file lock. The new record contains only the managed copy path, never the original host path. A failed pre-commit store append removes the owned copy; cleanup failure fails the request. If the atomic store replacement commits but lock cleanup fails, import retains the copy and passphrase credential so the committed record stays valid and fails the request for operator recovery. Import returns the verified resulting inventory and selected credential, but does not bind a provider, repository, remote, or author profile. Existing records remain compatible. Configure trusted known-hosts records separately; this flow does not alter known-host verification. Agent-only keys require explicit unverified System transport, and managed execution never falls back to it.

After credential resolution, managed SSH snapshots expose `{ kind: "ssh-key", fingerprint }`. System transport has no verified actor and reports `{ status: "unverified", reason: "system-credentials" }` because it inherits the server process's Git and SSH environment.

System push and remote-deletion planning need no separate acknowledgement: System Git is what a repository uses when nothing else was chosen, so the plan records the unverified transport and proceeds. An unconfigured repository pushes, pulls, and fetches exactly as it uses its own Git configuration.

The raw endpoint is an internal transport value. It never appears in public plans or results. Provider account bindings, Git transport credentials, and commit identities remain separate. In particular, `gitIdentityId` configures repository-local `user.name` and `user.email`; it is not a transport credential.

### Remote Fetch

Everyday Fetch uses `operation: 'fetch', fetchScope: 'remote'` with the selected remote, repository/binding/config revisions, endpoint metadata, and transport mode. It accepts no caller-supplied refs, refspecs, force flag, or command options. The shared helper selects this mode before checking current branch or upstream. Detached HEAD, unpublished branches, and remotes unrelated to tracking need no branch picker. A remote needs its own transport grant, not a provider account.

The runtime reads effective `remote.<selected-name>.fetch` values through a bounded, NUL-delimited local config query. It supports exactly one `refs/heads/*:refs/remotes/<selected-name>/*` mapping, optionally prefixed with `+`. Missing, empty, duplicate, negative, single-branch, tag, mirror, and custom-destination mappings fail explicitly. The public target records `fetchScope: 'remote'` and the resolved boolean `force`; the configured refspec stays internal. Planning pins the mapping. Execution rereads it before credentials and immediately before transfer alongside the existing endpoint, revision, and credential checks.

Remote Fetch sends the pinned mapping to the authoritative endpoint with `--atomic --no-tags --no-prune --no-prune-tags --no-recurse-submodules --refmap=`. It refreshes advertised heads into only the selected remote's tracking namespace, including new branches and configured forced updates. It does not prune deleted branches, auto-follow tags, recurse into submodules, integrate commits, or configure upstream. Atomicity covers ref updates; existing lifecycle errors, cancellation, cleanup, and terminal metadata remain in force. Menu rendering and branch listing start no transfer. Planning validates local state only; execution starts the remote transfer after the user selects Fetch.

Exact-ref Fetch also accepts `fetchScope: 'ref'`. Existing callers that omit the field retain the shipped exact-ref schema and must provide both full refs. Remote Fetch operation targets add only the scope and resolved force boolean to the selected remote name and endpoint fingerprint; they contain no raw URL or configured refspec.

### Pull integration

Pull and Sync replay the local branch onto the fetched commit with `git rebase --fork-point --onto <fetched> <tracking ref>`, the way `git pull --rebase` does: only the commits made since the remote copy was last seen (its fork point in the tracking ref's reflog) are replayed. A remote branch its host rewrote, such as GitHub rebasing a stacked branch after the layer below it merged, then lands without its old commits replayed on top of their rewritten selves. With no tracking ref the fetched commit itself is the base, as before.

#### Why the rebase reads line endings from the person's configuration and does not autostash

Before replaying, `git rebase` refuses a working tree with unstaged changes, and it decides that by comparing files with the index under its own configuration. The integration context reads no system file and, of the global one, only the copy of the person's `safe.directory` entries, so on Windows, where Git for Windows sets `core.autocrlf=true` system-wide, and in any repository with LFS files, a tree the person's Git and the panel call clean failed Sync with "cannot rebase: You have unstaged changes" (#5887). Autostash would hide that, and it would also stash and replay real edits the person has not committed, so the rebase keeps `--no-autostash` and gets the settings that decide the comparison instead. Those settings are data or a local hashing filter; credential helpers, proxies and URL rewrites stay out, and the rebase runs after the transfer's credential is revoked. Other custom clean filters stay off, since running an arbitrary configured program is what the context exists to prevent, so a repository that relies on one can still see this refusal.

### Clone

Clone is the one parent raw-endpoint input boundary. It accepts HTTPS URLs, SSH URLs, and SCP-style SSH endpoints only. It rejects other protocols, local paths, remote helpers, option-shaped values, control characters, URL query/fragment data, HTTP(S) userinfo other than a name on System transport, passwords, and unsafe path components. The plan and transfer use exactly the endpoint the caller gave. Planning resolves one absolute destination and an operation-owned sibling temporary directory; both must be absent. Optional auxiliary grants contain only a kind, redacted endpoint metadata, transport mode, and endpoint-specific credential ID. They never contain the discovered raw endpoint.

Every clone intent chooses `transportMode` explicitly. System requires `unverifiedConfirmed: true`. Managed SSH requires a selected existing host `sshCredentialId`, validated against the managed inventory and an SSH endpoint before planning. HTTPS managed clone is unavailable. Anonymous HTTPS clone selects only `transportMode: 'anonymous'`, with no credential or System confirmation. Execution derives the actual key fingerprint again. Parent `credentialId`, tokens, and key paths are not accepted from clients. Author profiles never choose clone transport.

Git clones with `--no-checkout`, hooks disabled, and `GIT_LFS_SKIP_SMUDGE=1` into the temporary directory. The shared UI requires transport selection before planning and sends no operation on cancellation before planning. Closing during planning cancels the returned plan before execution; closing during execution requests cancellation of that operation ID. The older filesystem route remains an explicitly confirmed System compatibility adapter. A selected commit identity is validated before plan registration or spawn, then applied as repository-local `user.name` and `user.email` in that checkout. The host resolves a global author independently of managed transport's isolated Git configuration. The operation performs a filter-disabled forced checkout, attempts bounded submodule and LFS hydration, and then claims the absent destination with an exclusive `mkdir` and copies checkout entries with no-replace operations. Successful or unnecessary hydration returns success. Incomplete non-cancelled hydration publishes the checked-out repository as `partial` so setup can be repaired in place. This is not an atomic rename or atomic publication. Before each publication filesystem mutation it checks cancellation and the operation deadline, then waits for that mutation to settle and records any new ownership before returning a timeout or cancellation result. Directory ownership identifies a pathname by device and inode, plus creation time where the filesystem keeps a real one. The operation establishes that by changing each directory it creates once on purpose and checking that the reported creation time sits still; Node otherwise fills that field from the change time, which every clone moves as it writes its own checkout. Where creation time holds, a directory removed and recreated in place is detected even though Linux reuses the inode number. Where it does not, ownership falls back to device and inode rather than failing every clone. Cleanup mutations run after terminal intent and are also awaited to settlement.

After publication, `bindClonedRepository` resolves the new repository and compares both actual `origin` fetch and push endpoints with the captured approved endpoint, including fingerprints. Only an exact match permits a revision-zero CAS creating binding revision 1 with the selected System grant or exact managed credential reference. The binding also retains only auxiliary grants that matched an endpoint and kind actually discovered during this hydration attempt; unused client grants are discarded. Provider associations remain empty and local authorship stays separate. Persistence is awaited to settlement. Endpoint verification or binding persistence failure returns `partial` with `checked-out`, a redacted finish-setup message, and the completed destination retained. Later cleanup failure also returns partial when checkout is complete. The shared parser rejects partial clone results without `checked-out`; the dialog registers the retained project and opens Git setup with warning feedback, not clone success or full failure. Retry uses setup on that checkout, never another clone into its existing destination. Temporary cleanup still runs, and incomplete publication retains the operation-owned cleanup rules below.

Clone publication creates every directory, file, and symlink exclusively and records each node's identity and content metadata immediately. On failure, cleanup atomically renames the destination root into a fresh same-parent operation-private quarantine before inspection. It recursively deletes only the quarantined tree when the root, complete entry set, identities, and file or link contents match the operation's records. A changed or replacement tree is restored only by an atomic rename from quarantine. If the original path is occupied or rename fails, cleanup leaves the complete tree in quarantine and returns a redacted `UNKNOWN` cleanup failure. Temporary checkout cleanup uses the same rename-first rule and deletes only a quarantined root with the operation-owned identity. No recursive deletion targets the original destination or temporary pathname.

#### Why clone and repository identity share the birthtime probe

`directory-birthtime.js` owns the stability check used by clone ownership and saved repository IDs. Both must reject a positive birthtime that follows ctime, or normal Git writes look like a replaced directory. The probe uses exclusive temporary-directory creation and removes only that empty directory, so existing checkout entries cannot be overwritten or recursively deleted by the check. Clone ownership falls back to device and inode when the probe fails or is inconclusive. Source control permits that fallback only without an established identity record; an uncertain replacement must not regain an old credential grant.

### Why failed secret encoding retains earlier variants

URI encoding can reject an unpaired surrogate. Redaction keeps the raw secret
and every variant encoded before the failure, so a failed encoding cannot
prevent removal of the original secret.

### Why relative discovery URLs treat repositories as directories

Git's relative submodule URL rule resolves against the repository endpoint
itself, including its final path component. Filesystem-style parent resolution
would choose a different repository.

### Anonymous reads

`anonymous` is a distinct credential-free HTTPS read mode for fetch, pull, and clone. Push, remote-branch deletion, and a sync with an anonymous push target fail before plan registration or transfer. A sync may use an anonymous fetch target only with a separately authorized non-anonymous push target. Anonymous requests reject credential references and credential accounts. SSH is unsupported, including public-key or agent fallback.

Anonymous execution uses a credential-free environment, but never calls the credential resolver. It disables credential helpers, AskPass, cookies, delegation, automatic client certificates, redirects, recursive fetches, and non-HTTPS protocols. An isolated home and removal of `NETRC` prevent Curl from finding host credentials outside Git config. Managed SSH keeps the host home. TLS verification stays enabled in production. Repository URL rewrites return `RUNTIME_UNSUPPORTED` rather than redirecting the approved endpoint. On Git/Curl builds that reject an empty client-certificate reset, an existing local client-certificate setting can still make the read fail; there is no retry with ambient authentication.

Public transport is `{ mode: 'anonymous', verification: { status: 'anonymous' } }`, with no actor. Auxiliary endpoints still need independent exact grants, even on the same host. An exact anonymous auxiliary grant may fetch only an HTTPS submodule or LFS endpoint under the same credential-free environment isolation; it never calls the credential resolver. Missing grants remain authorization-required. Explicit managed auxiliary grants cannot replace the parent's anonymous metadata.

The loopback HTTPS canary exercises real clone, fetch, pull and an authentication challenge with test-only self-signed TLS acceptance. It checks local included headers, cookies, helpers, AskPass, netrc, proxy and client-certificate isolation. These tests do not establish native Windows or packaged-runtime behavior.

### Checkout hydration

The operation executor reads `.gitmodules` from the selected commit with `git config --blob --null` and pairs it with mode-`160000` entries from `git ls-tree`. Relative URLs resolve against the exact parent fetch endpoint that produced the checkout. Worktree hydration carries that source from the fetch itself; it never infers one from provider bindings, upstream configuration, `origin`, or remote order. If no exact source can be proved, hydration returns `AUTHENTICATION_REQUIRED` before starting a child process. The executor never invokes `git submodule update`, recursive update, or repository-defined update commands. Children initialize sequentially with `clone --no-checkout`, hooks and LFS smudge disabled, and a forced detached checkout of the exact gitlink. Each child HEAD must equal that gitlink before success is recorded or recursion starts. Recursion, paths, modules, command output, pointer samples, and public results have hard limits.

`checkout-hydration` is an existing-repository planned operation. Planning pins repository ID, binding and config revisions, exact parent remote and endpoint fingerprint, HEAD, and the bounded transfers found through local inspection. Existing exact submodule checkouts are inspected recursively but do not become transfer requirements. The server resolves each transfer-capable endpoint's auxiliary grant during planning and pins only grants that validate against the discovered raw endpoint; missing grants remain authorization failures and a grant added after planning cannot retarget the operation. A child checkout the run clones itself did not exist during planning, so the submodule and LFS endpoints read inside it cannot be pinned; execution checks each of them against the repository authority planning pinned, binding revision included, so a grant added after planning still cannot authorize one. Planning starts no network process. Execution repeats repository, inspection, and exact auxiliary-grant checks before transfer. Public plans and results contain only repository-relative paths and redacted endpoint metadata. Process-local operation recovery stores the operation ID, but restart reconciliation never executes or resumes hydration automatically.

Each submodule endpoint needs an auxiliary grant, either explicit in the plan or inherited from the parent remote. Cross-host children never receive the parent credential. The executor resolves every credential by the child endpoint's own opaque ID, checks the discovered endpoint against the grant before credential resolution and again before spawn, and redacts raw endpoints, paths, credentials, and process errors. One child failure does not erase completed siblings. Cancellation between children prevents later children from starting. Every existing component of a submodule checkout path must be a real directory; symbolic links fail before auxiliary authorization or transfer. After authorization, the executor checks the path components again and creates missing parent directories one level at a time before it creates the child checkout. Repair accepts an already-present child only when its HEAD exactly equals the committed gitlink, then inspects it recursively without another clone. A child directory created by the current failed transfer is quarantined and removed only when its filesystem identity still matches the operation's record.

LFS discovery combines effective attributes, bounded object batches, committed `.lfsconfig`, effective `lfs.url` and remote LFS URLs (Git configuration wins over `.lfsconfig`, and `lfs.url` over `remote.<name>.lfsurl`, as in Git LFS), and executable filter and transfer configuration. It streams gitlinks from the commit tree and stage-zero index entries for LFS object metadata, so their total output has no byte limit. It holds one incomplete record and one file batch at a time. A listing that is not valid UTF-8 or ends mid-record fails under the `invalid` status with `INVALID_REQUEST`. It queries attributes in batches of at most 1,024 paths and resolves the sizes of those entries' object IDs through `cat-file --batch-check`, then reads only pointer-sized blobs through `cat-file --batch`. A complete ordinary repository is not rejected merely for exceeding 256 or 1,024 files, LFS files included: every pointer-sized blob is validated, but the scan keeps at most 256 attribute records and 256 pointer samples as evidence, so memory does not grow with the number of LFS files. `discoverLfs` therefore returns `attributePaths` and `pointers` as bounded samples; hydration reads only whether LFS is needed. Query-output, record, and pointer-byte limits remain enforced. Submodule discovery limits keep `INVALID_REQUEST`. Incomplete or malformed discovery fails closed, never as `not-needed`. Custom transfer agents and non-canonical executable LFS filters fail before LFS execution. When LFS is needed, an SSH Git remote without an explicit LFS endpoint derives the same-host HTTPS endpoint Git LFS falls back to when the server does not answer `git-lfs-authenticate`: the SSH port is dropped, `.git` is added to a repository path that lacks it, and the result must still pass the HTTPS endpoint checks. A remote that reaches its host through an SSH alias, or a server whose authenticate response names another host or path, still needs an explicit `lfs.url`. The effective HTTPS LFS endpoint needs an auxiliary grant of its own under managed SSH, because the parent's SSH key is never lent to it. Hydration runs explicit `git lfs fetch <selected-parent-remote> HEAD` and `git lfs checkout` under registry process ownership. A required missing client returns `GIT_LFS_CLIENT_MISSING` with `client-missing` instead of a generic clone failure.

Local worktree hydration first inspects local content. Git-route and Pialo-session creation both use the server's one durable bootstrap store and always invoke this inspection. A checkout passes its explicit repository authority when the caller has one; otherwise hydration runs without a parent authority and requires an explicit endpoint grant. A checkout needing neither submodule nor LFS transfer requires no parent remote; required hydration without an exact source persists path-specific authorization data rather than choosing `origin` or reporting setup ready. Its operation-private durable marker carries no fabricated repository or remote authority and cannot complete a retained-checkout repair blocker. Managed pull and sync integration use a credential-free local execution context with network protocols, lazy fetching, hooks, content filters, fsmonitor, autostash, and recursive submodule operations disabled. Two things come from the person's own Git configuration as their Git reads it in that repository: the line-ending settings (`core.autocrlf`, `core.eol`, `core.safecrlf`, `core.attributesFile`) and the LFS clean filter when it is the canonical `git-lfs clean -- %f`, no `lfs.extension.*` is configured (git-lfs would run an extension's program), and the repository's own configuration sets no `filter.lfs.process`, because any `process` value, an empty one included, keeps Git from running `clean`. Required post-integration hydration uses explicit grants; failure preserves the completed local update and skips sync publication.

Checkout discovery and publication preparation accept repeated effective Git filter entries only when each value is identical and canonical: `filter.lfs.clean=git-lfs clean -- %f`, `filter.lfs.smudge=git-lfs smudge -- %f`, `filter.lfs.process=git-lfs filter-process`, and `filter.lfs.required=true`. Conflicting values, all other duplicate effective keys, and duplicate committed `.lfsconfig` keys remain invalid.

#### Why endpoints inside a freshly cloned child are checked during execution and not planned in a second pass

Planning reads `.gitmodules` and LFS configuration only from checkouts that exist, and a fresh worktree has no submodule checkouts yet. Refusing every endpoint planning did not pin made a submodule of a submodule, or LFS inside a submodule, fail on every fresh worktree (#6003). A second planned pass per nesting level would need the bootstrap and the client to plan again after each level. Execution validates the pinned repository authority and binding revision, then persists a separate bounded audit record for each newly discovered transfer before spawning it. A failed audit plan or start write prevents that transfer; completed siblings remain intact. The record contains the endpoint kind, fingerprint, and exact validated transport reference, and receives a compact terminal result. Authority is checked again after the audit writes. No client replanning is required.

An in-flight audit start write settles before cancellation or timeout closes the record, so a late write cannot leave it running after hydration stops.

#### Why an SSH Git remote derives its HTTPS LFS endpoint

Git LFS already reads an SSH checkout's objects from the same host over HTTPS; `git lfs pull` works in an SSH clone with no `lfs.url`. Refusing to derive that endpoint made worktree hydration fail with `INVALID_REQUEST` for an ordinary SSH clone, even though the person's own Git LFS could hydrate it. Discovery now builds the endpoint Git LFS falls back to when the server does not answer `git-lfs-authenticate`: same host, SSH port dropped, `.git` added when the repository path lacks it, and each decoded path segment encoded again before the URL parser sees it. The result goes through the same HTTPS checks as an explicit `lfs.url`, so plain HTTP, userinfo, query, fragment, and unsafe paths still fail. A remote-specific or committed LFS endpoint still wins, and an SSH checkout that needs no LFS transfer keeps the unresolved state. An SSH host alias or a server authenticate response naming another host or path still needs an explicit `lfs.url`. Deriving the endpoint does not relax the executable checks: custom transfer agents and non-canonical filters still fail before any transfer.

### Managed LFS publication

LFS uploads use the Git transport selected for publication. Checkout hydration discovers missing objects and resolves their transport separately. An SSH key does not authorize an HTTPS LFS endpoint.

Public hydration results contain one bounded record per discovered submodule and repository LFS scope. Statuses are `succeeded`, `authorization-required`, `invalid`, `client-missing`, `failed`, `cancelled`, or `not-needed`. Records contain only repository-relative paths, redacted endpoint metadata, and stable errors. Successful auxiliary credential resolution and child transfer advance the same durable operation steps as other network operations; a checkout that needs no transfer records neither `authenticated` nor `transferred`. A non-cancelled clone hydration failure publishes the checked-out repository as `partial`; repair reuses it. Worktree bootstrap receives hydration through an injected operation-owned callback, so `service.js` starts no hydration network process. It advances to `git-ready` only after hydration succeeds and retains the stable top-level error code plus bounded hydration result on failure. A later successful `checkout-hydration` operation atomically updates only a retained hydration-owned failure to `ready`/`setup-ready`; unrelated bootstrap failures remain unchanged.

### Results and cancellation

Operation states are `planned`, `running`, `succeeded`, `partial`, `conflicted`, `failed`, `cancelled`, and `outcome-unknown`. Completed steps may include `validated`, `authenticated`, `transferred`, `updated-local-repository`, `checked-out`, and `cleaned-up`. Every terminal sync snapshot also returns ordered `fetch`, `pull`, and `push` step results. Each step is exactly `succeeded`, `skipped`, `conflicted`, `failed`, or `cancelled`; failed or interrupted steps include a redacted structured error, and unstarted downstream steps are `skipped`. Fetch success followed by push failure is `partial`. A pull conflict is `conflicted` and skips push. Cancellation between steps marks the next step `cancelled` and skips later work. If cancellation interrupts a spawned push, the push step is `cancelled` while the operation is `outcome-unknown`, because remote acceptance cannot be proved.

Planning and execution each use one absolute five-minute deadline by default; the deadline does not reset between authority, credential, filesystem, fetch, and integration phases or between child processes. The legacy `cloneRepository` adapter starts one deadline before identity validation and carries it through planning and execution. Duplicate execute requests join the first process-local promise and its deadline.

Cancellation before execution becomes terminal without spawning. Cancellation and timeout terminate every attached process tree, with forced escalation after one second by default. Fetch and clone interruption return `cancelled` with `CANCELLED` or `TIMEOUT`. Once push transfer starts, interruption returns `outcome-unknown` because the remote may have accepted the update. Pull interruption during merge returns `conflicted` when `MERGE_HEAD` remains, otherwise `outcome-unknown` because the local result cannot be proved. Terminal cancellation returns the existing snapshot.

The service revokes managed credential snapshots on terminal paths. A successful operation becomes `failed` if required credential or temporary-ref cleanup fails. Pull temporary-ref deletion gets a fresh bounded five-second cleanup deadline, even when the operation deadline expired or cancellation was requested; no other Git command bypasses cancellation.

### Legacy route gate

`POST /api/git/push`, `POST /api/git/pull`, `POST /api/git/fetch`, and `DELETE /api/git/remote-branches` are fail-closed compatibility routes. They always return `409 GIT_NETWORK_OPERATION_REQUIRED`; they never restore ambient System Git execution. First-party network actions use the planned operation API.

### Runtime parity

Web, Electron and mobile browsers share the connected server's Git runtime. Its identity contains a server-generated `id` and `platform` of `web` or `desktop`. System credentials belong to the server host. Managed SSH supports inventory, bounded discovery, and confirmed import.

### Log Operations
- `getLog(directory, options)`: Get commit history with stats. It supports `maxCount`, `from`, `to`, and `file`; the filters in the next entry require `all=true`. With `from`, it lists `from..to`: only the commits `to` adds, matching the VS Code runtime. A missing target revision reports `revision_not_found`; `/api/git/log` returns it as HTTP 404 without logging a server failure.
- `getLog(directory, { all: true, ...filters })`: List every branch with optional `query`, `ref`, `author`, `path`, `since`, `until`, and `noMerges` filters. Filters require `all=true`: `getLog` throws `invalid_argument`, and `/api/git/log` returns HTTP 400 with `code: 'invalid_argument'`, rather than an unfiltered log. An invalid filter value, a repeated parameter, or a nested parameter reports the same 400. The Express 5 `simple` query parser keeps `query[x]` and `query.x` as raw keys, so a bracketed or dotted spelling of a filter parameter is rejected by its base name instead of being ignored. A filter counts as present when its normalized value is not empty; `path` is judged by its normalized pathspec, so a blank path is not a filter and an unusable one still reports 400. `query` matches subjects and bodies as fixed strings, a 4-40 character hash prefix, and branch or tag names; a hash or ref-name hit must also belong to the selected `ref` history. `ref` replaces `--all` with one resolved commit. An unknown ref reports `revision_not_found` and HTTP 404, except in a repository with no commits, which returns `{ all: [], latest: null, total: 0, hasMore: false }`. `path` rejects NUL and `..` segments. A filtered call adds `hasMore`, which reports commits past `maxCount`. A `query` search runs auxiliary git commands, including one commit resolution and one ancestry probe per hash or ref-name candidate, capped at 50 candidates. `rev-parse --disambiguate` returns every object type, so each candidate is peeled to a commit first; a blob or tree that shares the prefix is dropped instead of failing the ancestry probe.
- 图谱以 `cursor=0:0` 请求第一页。`nextCursor` 记录已读取的引用命中与 Git 日志位置，后续请求沿用相同筛选并传回该值。每页最多返回 500 条。哈希和引用命中排在 Git 拓扑顺序的文本结果前，重复的提交只返回一次。分页结果中的日期与时间筛选统一使用提交者日期。仓库历史变化后，刷新从第一页重新读取。
- `getCommitFiles(directory, commitHash)`: Get file changes for a specific commit relative to its first parent, or the empty tree for a root commit. NUL-delimited paths preserve whitespace; renamed files return their destination in `path` and source in `previousPath`.
- `getCommitDiff(directory, { hash, path, previousPath, contextLines })`: Get the same commit's patch, with optional file filtering and context depth. `previousPath` keeps a rename's old and new paths in the per-file patch. Reads committed objects only, never the working tree. Exposed as `GET /api/git/commit-diff`; an unavailable hash fails rather than returning an empty diff.
- `getCommitFileDiff(directory, hash, filePath, isBinary)`: Get before/after content for a specific file in a commit. Returns `{ original, modified, isBinary }`. Runs `git show <hash>^:<path>` and `git show <hash>:<path>` in parallel; returns empty strings on failure (added/deleted/root-commit edge cases).

### Merge and Rebase Operations
- `rebase(directory, options)`: Start a rebase onto a target branch.
- `abortRebase(directory)`: Abort an in-progress rebase.
- `continueRebase(directory)`: Continue a rebase after conflict resolution.
- `merge(directory, options)`: Merge a branch into current branch.
- `abortMerge(directory)`: Abort an in-progress merge.
- `continueMerge(directory)`: Continue a merge after conflict resolution.
- `getConflictDetails(directory)`: Get detailed conflict information including operation type, unmerged files, and diff.

### Stash Operations
- `listStashes(directory)`: List stash entries with ref, message, relative time, and hash.
- `countStashFiles(directory, refs)`: Batch-count tracked and untracked files for stash refs with bounded concurrency.
  `stash show --include-untracked --name-only` includes the third parent's files
  in the same Git process per ref; the VS Code runtime uses the same command.
- `stashPush(directory, options)`: Stash changes, always including untracked files, with optional message.
- `stashApply(directory, options)`: Apply a stash by ref without removing it.
- `stashPop(directory, options)`: Apply a stash by ref and drop it only after a successful apply.
- `stashDrop(directory, options)`: Drop a stash by ref.
- `stash.ts` 中的 `stashApply`/`stashPop`/`stashDrop` 均支持完整提交哈希定位：同一仓库的所有工作树共享一份储藏列表，弹窗按哈希而非易漂移的 `stash@{N}` 发起操作；若该提交已不在列表或重复出现则直接拒绝；传入空串或畸形 `ref` 返回 400，只有完全省略 `ref` 才默认 `stash@{0}`。`listStashes` 将消息字段放在最后，避免消息内含分隔符破坏哈希解析。单条储藏按哈希删除/弹出时通过 `git update-ref --stdin` 的两阶段 `prepare`/`commit` 锁住 `refs/stash`，在锁内复核列表后再提交删除或执行弹出；多条储藏保留按哈希定位并额外校验 `rev-parse --verify` 与预期哈希一致，不一致时拒绝并提示 `STASH_LIST_CHANGED`。
- 冲突文件列表 `getConflictDetails` 与 `getIntegrateConflictDetails` 改用 `git diff --name-only -z --diff-filter=U` 按 `\0` 分割，保留文件名首尾空格。

## Git from any shell

Planned operations own every transfer Pialo starts, and they run with a
scrubbed environment so no ambient credential can reach them. A `git push`
typed in a terminal or in the agent's shell reads the repository's own
configuration and the machine's credential helpers; Pialo does not
install a credential helper or intercept that process.

## Internal Helpers

The following functions are internal helpers used by exported functions:
- `buildGitEnv(directory)`: Build Git environment with the directory's variables from Settings laid over the inherited environment (`../environment`, wired through `configureGitEnvironment`; the names simple-git refuses, see `createGit`, and the repository-location variables `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, ... are left out of that overlay), SSH_AUTH_SOCK resolution and `GIT_TERMINAL_PROMPT=0` (unless the server was started with it set; a Settings variable cannot turn it back on): the server has no terminal a user could answer, so a Git command that would ask for a username or password fails instead of waiting forever on a console nobody sees. Credential helpers, including GUI ones, still run before Git would prompt. Inside a Linux AppImage it also drops what the AppImage launcher added to `PATH`, `LD_LIBRARY_PATH`, `GSETTINGS_SCHEMA_DIR` and `XDG_DATA_DIRS` (`stripAppImageLauncherEnv`, #4177), so hooks run with the user's values.
- `createGit(directory, { extraEnv })`: Create simple-git instance with the `buildGitEnv(directory)` environment plus `extraEnv` (a temporary `GIT_INDEX_FILE`, for example). simple-git ignores an `env` constructor option, so the env goes through `.env()`, once: simple-git 4 refuses a `GIT_*` name that is not in `allowEnvironment`, so a variable added later with `.env(name, value)` makes the command throw. simple-git 4 passes git only what `allowEnvironment` names among `GIT_*` variables and the variables that run a program (`EDITOR`, `VISUAL`, `PAGER`, `GIT_SSH_COMMAND`, `GIT_ASKPASS`, `SSH_ASKPASS`, `PREFIX`, `GIT_CONFIG_GLOBAL`, ...), and it rejects a command whose env holds a program-running variable unless that variable's `allowUnsafe*` category is on. `simpleGitEnvOptions` names every variable of the built env in `allowEnvironment`, and turns on the category of each program-running variable whose value is the server's own, unchanged: git would inherit it without an explicit env anyway, and users rely on them for custom SSH keys, GUI credential prompts and alternative global config files. A program-running variable Pialo sets or changes keeps its category off and is still refused. Those categories also guard `-c` and other arguments, so a server started with `EDITOR` set accepts `-c core.editor=...` in simple-git arguments; Pialo builds those arguments itself and never passes such a key. A server-inherited `GIT_CONFIG_COUNT` entry whose key simple-git guards (`credential.helper`, `core.sshCommand`, ...) makes simple-git commands fail with simple-git's message; simple-git 3 passed it through. `SIMPLE_GIT_REFUSED_ENV_CATEGORIES` copies the table of program-running names in `@simple-git/argv-parser`; compare it on every simple-git update, because a name missing from the copy makes every simple-git command fail on a machine whose environment sets it. `service.test.js` ("git environment through simple-git") sets every name in the copy except `GIT_CONFIG`, and fails on the first one simple-git refuses. `GIT_CONFIG` stays out because Git then refuses `git config --local` and `--global` ("only one config file at a time"), which breaks the author check before a commit on simple-git 3 and 4 alike.
- `normalizeDirectoryPath(value)`: Normalize directory paths (supports ~ expansion).
- `cleanBranchName(branch)`: Remove refs/heads/ or refs/ prefixes.
- `parseWorktreePorcelain(raw)`: Parse `git worktree list --porcelain` output.
- `resolveWorktreeProjectContext(directory)`: Resolve project context (projectID, requestedDirectory, primaryWorktree, worktreeRoot, legacyWorktreeRoot); `requestedDirectory` is the folder the worktree was requested from, where the project start command is read; `worktreeRoot` honors Pialo's `worktreeDirectory` setting and falls back to the data-dir folder keyed by project ID.
- `resolveCandidateDirectory(...)`: Generate unique worktree directory candidates.
- `resolveBranchForExistingMode(...)`: Resolve branch for existing-mode worktree creation.
- `applyUpstreamConfiguration(...)`: Set upstream tracking for new branches.
- `buildWorktreePopulateCommand(directory)`: Inspect effective content-filter keys and construct the filter-neutral, hook-neutral, no-network reset command used for initial population.
- And various other internal helpers for Git command execution and parsing.

### Why helper commands carry Electron mode and not only a server environment variable

Git launches credential and SSH helpers through `sh`, including commands saved in a repository's config and invoked from another shell. The command carries `ELECTRON_RUN_AS_NODE=1` when Electron hosts the server, so the executable runs the helper without opening another app; the launcher omits `exec` because the leading variable assignment would be interpreted as the executable name.

### Why editor-free continuation uses direct Git and not simple-git

Setting `GIT_EDITOR` through simple-git requires an unsafe-editor category that also permits editor configuration arguments. Direct Git supplies the no-op editor while preserving the full Git environment, including PATH, because NixOS cannot find `true` through the default `/bin:/usr/bin` search.

### Why log bases prefer a local ref and not its origin copy

A supplied log base retains the local ref whenever it resolves, so a stale or divergent remote copy cannot change the requested comparison. An absent local ref may use `origin/<from>`; if neither exists, the original request reaches Git and reports its failure.

### Why an SSH host alias is resolved through `ssh -G` and not compared as written

Gitea and Forgejo accept an SSH alias only when its effective `HostName` directly equals the instance's hostname. `HostKeyAlias` and a shared resolved address do not establish which Git service the remote names, so neither grants a match. `ssh -G` handles `Include`, `Match` and `Host *` rules without opening an SSH connection; parsing the config file directly would miss those rules. Completed answers, including failures, expire after one minute, concurrent callers share a pending read, and the cache holds at most 256 hosts. HTTPS remotes and SSH hosts already equal to the instance's hostname require no lookup. The remote endpoint keeps its original alias. GitHub and GitLab retain exact-host matching because their repository readers do not resolve these aliases.

## Response Contracts

### Status Response
- `current`: Current branch name.
- `tracking`: Upstream branch (e.g., 'origin/main').
- `ahead`: Number of commits ahead of upstream. Without an upstream, a full read counts the commits missing from the base branch instead (`origin/HEAD`, then `origin/main`, `origin/master`, `main`, `master`).
- `behind`: Number of commits behind upstream.
- `aheadBase`: The base ref `ahead` was counted against when there is no upstream; commits already on any remote-tracking branch are not counted either, so a contributor's PR checkout, whose head arrives as a fork remote branch, starts at `ahead: 0`. `null` when no such count was made (an upstream exists, light mode, detached HEAD, or no base ref found), so `ahead: 0` alone never means nothing is unpublished.
- `upstreamComparison`: Optional comparison against `upstream/<current-branch>`, with `{ remote, branch, ahead, behind }`.
- `files`: Array of file objects with `path`, `index`, `working_dir` status codes.
- `isClean`: Boolean indicating if working tree is clean.
- `diffStats`: Scope-aware per-file line stats, `{ staged, working }`. `staged` is HEAD → index (`git diff --cached --numstat -z`), `working` is index → working tree (`git diff-files -M --numstat -z`). A partially staged file appears in both maps with its own scope's counts; the two are never summed together. Untracked and working-tree-added files are counted into `working`; files added to the index are counted into `staged`.
- `mergeInProgress`: Object with `{ head, message }` if merge in progress.
- `rebaseInProgress`: Object with `{ headName, onto }` if rebase in progress.

### Branches Response
- `all`: Local branches plus remote-tracking refs, formatted as `remotes/<remote>/<branch>`. Listing performs no remote query, so a branch deleted on the remote stays listed and a branch pushed elsewhere is absent until a Fetch or a live listing.
- With `remote: 'live'`, `all` is local branches plus every branch each reachable remote reports via `ls-remote --heads`. This is a union: local remote-tracking refs deleted on the remote are pruned, and branches that exist on the remote without a local tracking ref (never fetched) are still included. A remote that fails to answer keeps its locally known branches in the list: "we could not ask" must not be reported as "these branches are gone", because callers use this list to decide whether a base branch exists at all. Each remote's answer is reused for 30 seconds while that remote's local tracking refs are unchanged (a push or fetch from here changes them and reads again), and concurrent listings share one round trip. A remote that did not answer is asked again on the next live listing.
- `current`: Current branch name.
- `branches`: Per-branch detail keyed by branch name, as reported by `git branch`. Remote-only entries in `all`, the branches `ls-remote` reported that were never fetched, have **no** entry here, because `git branch` never saw them. Consumers must treat a missing detail entry as normal and read the name from `all`.
- Never-fetched remote-only branches also have no local ref, so any operation that resolves one locally has to account for that: `checkoutBranch` fetches the single branch (`git fetch <remote> <branch>`) before creating the tracking branch, and the range helpers (`getRangeDiff`, `getRangeFiles`) do the same for an unresolvable `<remote>/<branch>` on a configured remote (the base of a stacked pull request in a fresh worktree is the usual case). A ref still unresolved after that, or one that names no configured remote, is rejected with `Ref "<ref>" is not available locally. Fetch it before comparing.` instead of surfacing git's "ambiguous argument".
- `defaultBranches`: Each remote's locally known default branch, keyed by remote name and read only from the local `remotes/<name>/HEAD` symbolic ref. A remote without that symref is absent rather than triggering an implicit network probe, and consumers fall back to conventional branch names. Omitted entirely by runtimes that do not provide this Git metadata.

### Why listing branches stays local and asks the remotes only on request

The branch list used to ask every remote by default, so a branch a collaborator just pushed showed up without a fetch. Over SSH each ask is a connection the person's key or agent may have to approve: a hardware key asked for its PIN on every new chat and every Git panel open, and again after a cancel, because a failed answer is not cached and closing the PIN window refocuses the app. Reads a person did not ask for now stay local. Live discovery stays on New worktree's "Fetch branches" button, and the Git panel's Fetch updates the refs themselves.

### Runtime availability of range diffs
- `GET /api/git/range-diff` is served by the Pialo web server, so it is available to web, desktop, and mobile clients. The shared `GitAPI.getGitRangeDiff` is therefore optional: web supplies the HTTP implementation, and VS Code does not implement it because the extension host serves Git through its own bridge rather than these routes. Features built on range diffs (currently the AI diff walkthrough) are not offered in VS Code.
- Commit comparison uses the same server boundary through optional `GitAPI.getGitCommitDiff`. Desktop Changes, mobile Changes, and the existing walkthrough surface share branch/commit comparison semantics. Mobile Changes uses the same selectors and `useGitComparison` file-list owner, with a read-only list-to-detail flow. VS Code keeps its existing modes because its Git bridge does not provide these comparison operations. The HTTP operations are available to web, Electron, hosted mobile, and Capacitor clients.

### Staged and unstaged change handling
- Desktop Changes floats a compact action capsule after each hunk's last changed row,
  including single-hunk files. Whole-file controls remain in the Git panel.
  `getPatchHunkAnchors` uses the canonical patch's final changed row and side, so a hunk
  ending in deletions is anchored after those deletions rather than above them.
  Zero-height Pierre annotation slots anchor the capsule over following context
  without a separate band. At EOF the capsule lifts inside the code column;
  a one-line code column has a minimum hit-target height. React controls mount only
  for currently rendered slots and only after their rendered diff and anchor
  identities match the current props. Comment annotations remain independent.
- The canonical three-line-context action patch stays separate from the full-file
  display patch. Their bytes must be identical, or their file headers and full
  blob identities must match, including when reusing a cached action patch.
  Mismatch leaves actions unavailable until Retry obtains a matching pair.
  Successful hunk mutations invalidate
  every mounted view of that path through `sessionEvents.requestGitRefresh`.
  Actions remain unavailable until the refresh succeeds. Last turn, Branch and
  Commit snapshots never expose hunk mutations. Mobile uses its separate Changes
  surface and VS Code does not mount these controls.
- Untracked patches from `getDiff` and `getUntrackedDiffs` use `git diff --no-index` with separate stdout, stderr, and process exit status. Exit codes 0 and 1 return stdout only, so line-ending warnings never become patch text or request failures. Other exits and process failures reject the single-file request; the batch keeps an empty entry for the failed path and preserves the other results.
- Patch-producing calls (`getDiff`, `getPathDiff`, `getRangeDiff`, untracked `--no-index` diffs, conflict summaries, `getCommitDiff`) pass `--no-ext-diff` and `--src-prefix=a/ --dst-prefix=b/`, so an external diff driver configured by the repository or the session (`diff.external`, `GIT_EXTERNAL_DIFF`, difftastic) cannot replace unified patch text with the driver's own format, and `diff.mnemonicPrefix` or `diff.noprefix` cannot alter unified diff header prefixes. The UI parses patches as unified diffs; numstat and name-only queries never run external diffs and need no flag.
- `status.files` exposes both `index` and `working_dir` codes. Shared UI uses these as separate scopes: staged rows are derived from non-empty `index` statuses, while unstaged rows are derived from `working_dir` statuses and untracked files.
- `status.diffStats` follows the same scopes (`staged`, `working`), so a staged row shows HEAD → index counts and an unstaged row shows index → working-tree counts. A file with edits in both scopes reports each part in its own row instead of one combined total.
- `status.diffStats` is keyed by the exact path bytes `status.files[].path` reports. Both numstat reads run with `-z`, so Git keeps path bytes verbatim — no `core.quotepath` quoting for non-ASCII names, none for names with quotes or control characters — and a rename's old and new path arrive as their own fields, with the counts landing on the destination path, the one status reports. `core.quotepath=false` alone would cover neither the always-quoted names nor rename records, so the records are read NUL-terminated instead, the same shape `getCommitFiles` uses.
- A file with both staged and unstaged changes can appear in both UI sections. Staged rows request diffs with `staged: true`; unstaged rows request normal working-tree diffs.
- The shared Git panel exposes explicit staging actions. Unstaged rows use `stageFile`, staged rows use `unstageFile`, and commits operate on the current staged index.
- `stageFiles` remains supported for callers that need to stage a selected unstaged subset as part of commit. In that mode the server temporarily unstages unrelated index entries, stages `stageFiles`, commits from the index, then restores temporarily unstaged entries.
### Worktree Create/Remove Response
- `head`: HEAD commit SHA.
- `name`: Worktree name.
- `branch`: Local branch name.
- `path`: Absolute path to worktree directory.
- `directoryCreated`: Present when create returned after the target directory exists while background Git/bootstrap work continues.
- `bootstrapStatus`: Background setup state. The legacy `status` remains `pending`, `ready`, or `failed`, while `phase` reports `directory-created`, `git-ready`, or `setup-ready`. Fast create starts at `pending`/`directory-created`; filter-neutral population, explicit checkout hydration, and upstream Git completion advance to `pending`/`git-ready` before setup/start scripts; completed setup is `ready`/`setup-ready`. Failed states retain a stable top-level `errorCode` and bounded per-submodule/LFS `hydration` results. A `worktree add -b` that fails while the new name clashes with an existing branch (the same name, one it sits inside, or one inside it) records `BRANCH_NAME_CONFLICT` with its fixed sentence. The clash is read from `for-each-ref`, not from Git's message, because Git translates its diagnostics with the user's locale. Durable state is authoritative. A directory with no record was never populated by this server and reads as `ready`/`setup-ready`, the same rule the Pi checkout gate applies; the Git panel asks this for every open repository, so treating an absent record as a repair blocker refused every ordinary one. A pending record without a matching active process, a crash mid-population, still becomes an `UNKNOWN` repair blocker, and an unreadable store fails closed the same way rather than reading as absent. A worktree whose record was lost, for example to capacity eviction, therefore reads as ready. Clients continue to accept legacy status responses that omit `phase`.
- `bootstrapStatus`: Background setup state. The legacy `status` remains `pending`, `ready`, or `failed`, while `phase` reports `directory-created`, `git-ready`, or `setup-ready`. Fast create starts at `pending`/`directory-created`; population and upstream Git completion advances to `pending`/`git-ready` before setup/start scripts; completed setup is `ready`/`setup-ready`. A missing in-memory state falls back to `ready`/`setup-ready`; clients continue to accept legacy status responses that omit `phase`.
- `sourceFetchFailed`: Present when the automatic source-branch fetch failed and creation fell back to the tracked local branch.
- Fast-create background failures remove temporary bootstrap metadata for directories that never became Git worktrees, and remove the pre-created directory only if it is still empty. User-created files are never recursively deleted by this cleanup.
- Worktree bootstrap storage fingerprints the canonical checkout identity, so symlink and platform path aliases share one durable record. Removal resolves both the requested and canonical checkout paths, then waits for any active create/bootstrap task before listing or deleting the worktree. After the wait it removes durable bootstrap state before filesystem mutation, so storage failure leaves the checkout intact and later filesystem failure cannot leave a removed checkout recorded as ready. This also prevents aliases from bypassing the wait and stops a background Git or setup task from restoring removed state or racing filesystem cleanup. A removal with `cancelSetup: true` (server-side code only; the Git route never sets it) first stops the setup commands, so that wait ends even for a command that never exits. Off Windows each command leads its own process group and the whole group gets `SIGKILL`; on Windows `taskkill /T` ends the tree. A process that left the group by itself, a daemon calling `setsid`, is out of reach. The commands no longer stop with a Ctrl+C in the server's terminal, because they are outside its foreground group.
- Worktree bootstrap retries transient `index.lock` conflicts. If the lock remains byte-for-byte and metadata-identical across the retry window, it is treated as stale, removed, and population continues automatically; changing locks are left untouched and reported as failures.
- Worktree population enables Git `core.longpaths` (local repo config plus `-c core.longpaths=true` on `git reset --hard`) so deeply nested checkouts under the managed data-dir worktree root do not fail on Windows MAX_PATH with "Filename too long". The reset disables hooks, lazy fetch, network protocols, recursive submodules, LFS smudge, and every effective executable content filter before materializing checkout files. Path-component limits that the filesystem itself rejects still fail bootstrap, with a clearer path-length guidance message.

#### Why missing failed checkouts are pruned by path

Failed records protect incomplete checkouts, so capacity eviction keeps them. Fast-create rollback removes the failed attempt's durable record once its empty directory is gone, but keeps that failure in memory: the attempt's watcher and its git-ready and setup-ready waiters must still read `failed`, with the recorded code and sentence, even when rollback finished before their first poll. Reads never prune such a rolled-back failure; the next bootstrap of the path replaces it, and a restart forgets it. Status reads and the first proxy-gate load prune any other failed record when no local bootstrap is active and `lstat` confirms the path is missing (`ENOENT`, or `ENOTDIR` when a parent became a file). The proxy gate applies the same rule to the failure it answers from memory: it stats that folder once, and a folder that is gone never holds the gate. The store checks the current status and path under its write lock; a newer pending record, an existing entry (including a dangling symlink), or a filesystem error preserves the record. Memory is cleared only after durable cleanup succeeds and only if no newer state replaced it.

The store persists path fingerprints, so it cannot scan old records for missing directories at startup. Old failures are reclaimed when their path is read. A directory recreated before that read keeps its repair blocker because its previous checkout cannot be distinguished safely.

### Log Response
- `all`: Array of commit objects with hash, date, message, author info, stats.
- `latest`: Latest commit object or null.
- `total`: Total number of commits.

## Notes for Contributors

### Adding a New Git Operation
1. Add the function to `packages/web/server/lib/git/service.js`.
2. Export the function if it's part of the public API.
3. Use `createGit(directory)` to get a simple-git instance with the correct environment. `directory` is required (`baseDir`); never omit it so commands cannot inherit `process.cwd()`.
4. Use `runGitCommand(cwd, args)` for direct git command execution with better error handling.
5. Use `runGitCommandOrThrow(cwd, args, fallbackMessage)` for commands that must succeed.
6. Return consistent error messages; use `parseGitErrorText(error)` to extract meaningful git errors.
7. Update this file with the new function in the appropriate API section.

### SSH Key Handling
- Managed SSH transport owns key validation and operation-local selection as described under Transport authority. Author profiles do not build SSH commands.
- SSH_AUTH_SOCK is automatically resolved via `resolveSshAuthSock` (`ssh-auth-sock.ts`; checks GPG agent, gpgconf).

### Why a gpg agent launch that leaves no SSH socket is not retried

`buildGitEnv` runs for every Git command. Without `SSH_AUTH_SOCK`, on a machine with GnuPG whose agent does not serve SSH, `gpgconf --launch gpg-agent` took about a second and never produced the socket, so every status, stage and unstage paid it again. The server tries the launch once per socket path; the cheap `--list-dirs` check still runs each time, so an agent the user starts later is found.

### Working directory (simple-git)
- Repository operations always pass an explicit `baseDir` (the opened project/directory path) into simple-git. Omitting `baseDir` would default to `process.cwd()`, which breaks when the server was launched from a neutral directory (e.g. `$HOME`) while the opened project lives elsewhere.
- Global identity reads use the user home directory as `baseDir` (they do not need a repository).
- A `GitError` / non-repository result from status or check must not abort project/session enumeration: routes return a soft non-repo payload and log a warning.

### Worktree Naming
- `PUT /api/git/worktrees/title` accepts optional `by`, defaulting to `user` for existing callers. A session move sends `agent` to seed the new worktree from a generated session title; explicit `workTitle.by: 'user'` carries user ownership. Both cases use `setWorktreeTaskTitle` and its ownership protection.
- Worktree names are slugified via `slugWorktreeName`.
- Random names use adjectives/nouns from `WORKTREE_ADJECTIVES` and `WORKTREE_NOUNS` lists.
- Branches created for new worktrees use `pialo/<worktree-name>` pattern.

### Cross-Platform Considerations
- `GIT_BINARY`, then `PIALO_GIT_BINARY`, picks the Git executable on every platform when it names an executable file; otherwise Git comes from `PATH`, and on Windows from the Git for Windows install folders after that. Windows caches the first answer because the folder search is slow; elsewhere both resolvers read the override on each call, though the push, pull and fetch runtime asks once when the server starts. `resolveGitBinary` in this module is the one choice for Git started by the server (push, pull and fetch, file search, terminal and worktree setup).
- Use `normalizeDirectoryPath` for all directory inputs to handle `~` and path separators.
- Use `canonicalPath` for path comparisons to handle case-insensitive filesystems (Windows).
- MSYS2 Git can return `/c/repos/project` on Windows. Pass Git filesystem-path output through `normalizeGitOutputPath` before resolving it or using it with Node filesystem and process APIs. It converts drive mounts to `C:/repos/project` on Windows and preserves other paths, including POSIX paths on Linux and macOS.
- Apply this conversion to repository roots, Git metadata paths, and worktree list paths. Repository-relative filenames, diff content, and user-supplied paths keep their existing handling. Custom MSYS mount points are outside this conversion.
- On Windows, `buildGitEnv` appends `noglob` to the child process's `MSYS` options so MSYS2 passes revision arguments such as `HEAD^{commit}` and `branch@{upstream}` literally. Other options and the parent environment remain unchanged. Both simple-git and direct Git commands use this environment.
- Git for Windows' `cmd\git.exe` is a launcher that starts the real `mingw64\bin\git.exe`, so each call shows as a pair of processes (each with a hidden conhost). Keep spawning the launcher: calling the mingw binary directly drops `usr/bin` from `PATH` and breaks ssh and hooks, and needs validation on Windows before anyone tries it.
- simple-git commands get the same inherited editor, pager, askpass, SSH-command and Git-config variables as direct Git commands (see `createGit`). Matching of these names is case-insensitive. Only the project overlay from Settings leaves them out.

### Error Handling
- All exported functions should throw errors with descriptive messages.
- Use `console.error` for logging Git operation failures.
- Return structured objects for operations that need partial success reporting (e.g., merge/rebase conflicts).

### Testing
- Run `bun run type-check`, `bun run lint`, and `bun run build` before finalizing changes.
- Consider edge cases: non-Git directories, missing remotes, conflict states, concurrent worktree operations.

## Subagent worktree probes

`headCommit(directory)` and `hasChangesOrCommits(directory, baseCommit)` are the read side the subagent host uses to decide whether a temporary worktree is safe to remove. The second treats any porcelain output, including ignored files, and any commit after the base as work worth keeping. `branchCommit(directory, branch)` gives the host the current branch tip, and `waitForActiveWorktreeBootstrap(directory)` waits for the background checkout population that starts after `createWorktree` returns.

The subagent host reads the bootstrap status after that wait, refuses a `failed` or not-ready checkout before starting a child, and removes an owned checkout through `removeWorktree` with `force: false`. A write that lands after the probe therefore makes Git refuse the removal instead of deleting it. The host checks the branch still points at the recorded base commit before deleting the temporary branch; a moved branch keeps both the checkout and the branch.

## 合并后工作树清理（`integrate-cleanup.ts`）

### 归属

`integrate-cleanup.ts` 位于 `service.ts` 与 `integrate.ts` 之上，统一服务两条路径：手动 Git Integrate 的成功响应，以及模型 `integrate_worktree` 在回合结算后的收尾。`integrate.ts` 只负责执行合并和把用户选择写进冲突标记，不导入清理模块；`service.ts` 也不导入它，依赖方向保持单向。

### 不变式

- **清理绝不回滚已成功的合并。** 任一前置检查不满足时返回 `skipped` 与原因；合并结果和分支都保留。
- **五道检查按顺序执行。** 源路径不是主工作区、不是已配置项目根或其祖先；在 `git worktree list` 中登记且未锁定、检出分支仍是整合的分支（detached HEAD 的空分支名视为不匹配并跳过）；工作区干净（`.gitignore` 忽略的产物不算脏）；已初始化子模块内部也干净；`computeIntegratePlan` 复核为零未合入提交；工作树内没有忙碌会话。
- **先迁会话，再删目录。** 会话迁移失败直接返回 `failed` 并保留工作树。迁移保留 monorepo 子目录相对路径：目标项目下存在同名子目录时迁到对应子目录，否则回退到项目根。
- **删除分两步。** 先 `removeWorktree(..., { deleteLocalBranch: false, teardownCommand })`，成功后单独尝试删除本地分支。远端默认分支、被其他 worktree 检出的分支或删除失败都只把 `branchDeleted` 置为 `false`，不把已删工作树误报成异常。
- **teardown 走项目信任边界。** 清理读取项目 setup 的 `teardownWorktree`；未受信任的仓库只执行个人 teardown，不执行共享脚本。

### 为什么清理不放进 `integrate.ts`

`integrate.ts` 已经依赖 `service.ts` 提供的端口与读写，而清理需要 `removeWorktree`、`deleteBranch` 与项目 setup。放进 `integrate.ts` 会形成 `service -> integrate -> cleanup -> service` 的环。清理独立成模块后，路由和模型过渡器都从上层调用，环消失。

### 为什么 teardown 用路径派生项目 ID

`resolveWorktreeProjectContext` 返回的 `projectID` 是 Git 根提交标识，用于工作树目录命名；个人项目配置存储在 `path_<base64url>` 派生的文件下，共享 `.pialo/project.json` 也需要由路径派生 ID 解析。清理因此用 `createProjectIdFromPath(realpath(primaryWorktree))` 读取 setup，并把项目路径传给 teardown 解析器替换 `$ROOT_PROJECT_PATH` 与 `$ROOT_WORKTREE_PATH`。

### 为什么冲突时把清理选择写进标记

用户勾选「合并后删除工作树」后发生冲突，可能刷新页面或重启，再点继续。把 `cleanupSourceWorktree` 与 `sourceWorktreePath` 同时写进 `pialo-integrate.json` 顶层和 `state`，继续时先读标记、再让请求体覆盖。请求体显式传 `false` 表示用户取消删除，不能被标记里的 `true` 盖回。

### 为什么分支删除用强制删除但仍保留保护

整合使用 cherry-pick，源分支的提交与目标分支的新提交 SHA 不同，`git branch -d` 会把它当成未合并而拒绝。清理先检查远端默认分支，再以 `-D` 删除；Git 仍会拒绝删除当前分支或被其他 worktree 检出的分支，结果如实返回 `branchDeleted: false`。

## SSH LFS 授权、子模块对象复用与安全删除

- `lfs-ssh-authentication.ts` 与 `auxiliary-transfer.ts`：当系统 SSH 通道从 `git-remote` 推导 LFS 端点时，经 `pialo-ssh` 别名调用 `git-lfs-authenticate <path> download` 获取短期 HTTPS 端点与请求头；返回的替代端点必须通过 `currentAuxiliaryAuthority` 授权后才单独申请传输并附加 `extraHeader`，且把密钥值并入 `context.secrets` 供脱敏。
- `submodule-checkout-clone.ts`：子模块首次检出时优先在公共 `.git/modules/<name>` 与同仓库前 16 个已登记 worktree 中查找同源对象库（1 秒探测上限），使用 `--reference-if-able --dissociate`、`fetch.negotiationAlgorithm=noop` 与临时目录暂存克隆并在完成后迁入 `.git`，失败时自动回退常规克隆。
- `worktree-submodule-work.ts` 与 `worktree-git-removal.ts`：提供 `GET /api/git/worktrees/submodule-work`（经导出的 `runGitCommand` 扫描已检出子模块与 `.git/modules` 中存储仓库的未提交改动与未推送提交）；`DELETE /api/git/worktrees` 恢复默认 `force: body?.force !== false` 契约，在 `force: false` 被 Git 以退出码 128 拒绝且非 Windows 占用时复核子模块，全部干净才自动补 `--force` 删除，否则保留工作树并列明子模块路径；当 `overrideLock` 为真时，若 `force: false` 先校验工作区及子模块干净后再传双 `--force` 删除锁定工作树，脏则拒绝删除并保留文件。
