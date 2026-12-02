# Scheduled Tasks (`server/lib/scheduled-tasks`)

Scheduled tasks are project configuration with a Pi executor, a pure schedule
clock, cross-process run claims, and Worktree transactions. The runtime owns
timing and dispatch; the service owns the HTTP-facing contract.

## Ownership

- `service.ts` owns configuration CRUD, loop-file enable/disable, target
  validation, model checks, and status. It is the only layer route handlers use.
- `runtime.ts` owns loop reconciliation, the one-second tick, pause/resume,
  run-now dispatch, and status. It constructs the executor when a Pi host,
  defaults resolver, Worktree bridge, and event publisher are wired.
- `schedule-clock.ts` computes the next run from a schedule and one `now`.
  `pi-executor.ts` claims, creates or reuses sessions, watches settlement, and
  cleans Worktrees. `session-directory.ts` finds a target across project roots,
  chat roots, and persisted state.
- `loops.ts` discovers `.agents/loops/*.md` asynchronously (`fs.promises`) and parses/writes frontmatter.
  A loop whose name or body exceeds the shared task-text limits is skipped with
  a warning; `pi-executor.ts` checks `directoryReachability` before rescanning loop files on dispatch or claim. `events.ts` builds `pialo:scheduled-task-ran`; `worktree-bridge.ts`
  exposes the Git hooks.

- `session-defaults.ts` 解析启用了会话默认设置的任务。优先使用项目默认模型，其次使用 Pi 全局默认模型。Pi 未设置全局模型时，读取旧 Pialo profile 中的默认值。Pi 设置文件读取失败时，依赖全局默认值的任务会报告错误，便于修复文件后重试。

## Invariants

1. A due time reaches the tick. Reads never move an enabled task's future
   `nextRunAt`; only a new task, a schedule change, an enable/disable, or a loop
   change recomputes it. Startup advances missed windows to the next future
   time instead of replaying them.
2. One run per task across processes. Tick and manual run claim through
   `updateScheduledTaskStateIf`; settlement only matches the claimed
   `lastSessionId` while `lastStatus` is `running`.
3. An unapproved repository loop never runs. The executor re-reads loop files,
   refuses `loopApproval`, and a manual run answers `409`.
4. Worktree order is create, identity, cleanup record, session, prompt. If the
   record fails, the new worktree is removed. Cleanup disposes the session tree,
   checks the directory identity, verifies no running sessions, then removes.
5. Chats tasks get a fresh `createChatDirectory`; sessions are created under a
   preallocated `ses_sched_…` id so the claim key exists before execution.
6. A reused target is tracked by the run id that starts after the enqueue. A
   timeout removes only the queued message, and aborts only the run id this task
   owns.
7. `pause()` stops new ticks before the Pi host shuts down; `resume()` resyncs
   and advances stale times. Late watchers whose host generation changed are
   dropped.
8. A task name or prompt over its limit is rejected before target validation,
   model lookup, or storage. The service answers `400`; the Pi tool returns the
   same reason without calling the service.

## Decisions

### Why the schedule clock is pure and separate

Cron, daily, weekly and once schedules all need the same DST rules: a missing
local time moves forward, a repeated local time fires at the earlier occurrence,
and downtime does not replay a backlog. A pure function of `(schedule, now)` is
easier to pin with fixed dates than a tick loop, and the runtime, CRUD sync, and
settlement all call the same computation.

### Why reads do not recompute nextRunAt

Recomputing on every list made a poll at the minute boundary push a due task to
the next minute before the one-second tick could claim it. Reads now preserve a
stored due time. Startup and resume still advance genuinely stale times, which
keeps the no-catch-up rule for downtime.

### Why manual runs use the same claim as ticks

A second process and the UI can run the same task at once. The claim row is the
only shared fact both paths see, so both use the same predicate and write the
preallocated session id before any Pi session is created.

### Why Worktree cleanup has its own record

A crash between creating a worktree and finishing the run would otherwise leave
a directory Git still tracks. The record is written before the session exists
and carries the owner process generation, directory identity, session id and
branch. Recovery finishes it on the next start; a failed release keeps the
record instead of deleting a tree Pi may still serve.
