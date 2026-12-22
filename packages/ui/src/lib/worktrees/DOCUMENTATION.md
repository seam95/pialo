# Worktrees

## Ownership

This module owns worktree topology, creation and bootstrap, archive recovery, removal, and session relocation through runtime APIs. The sidebar owns discovery publication into the session stores; the topology refresh helper also publishes for surfaces without separate raw topology. Runtime Git implementations own filesystem operations and archive snapshots.

## Invariants

- A worktree list belongs to the instance where it started. An instance change stops it before another request or cache write, including a return to the original instance.
- A root-branch lookup checks its instance owner after resolving the root and before reading that root's status.
- A topology invalidation within the same instance may retry the list, bounded by the existing convergence limit. Same-instance transport changes keep that behavior.
- Failed or retired lists reject. They cannot stand in for an authoritative empty worktree list.
- A move into a newly created worktree seeds its task title from the session's current title. Explicit `workTitle.by: 'user'` retains user ownership; every other title is agent-owned so `work.name` may replace it.

### Topology and caches

- Prunable worktrees remain in topology as `missing`, so their sessions keep a sidebar group and remain available for relocation.
- A repository's topology belongs to its configured primary checkout, or its first configured checkout when the primary is absent. Configured checkouts and checkouts containing configured project folders stay out of removable worktree lists, because deleting them deletes the project's folder.
- Discovery equality compares metadata values because every read creates fresh objects. Branch, task title and pin changes must trigger publication even when paths stay unchanged; status changes are compared too.
- Repository refreshes replace every bucket for that repository together. A failed project listing retains its published topology and does not block successful listings for other projects.
- Client-tracked `pending` and `invalid` statuses survive a Git listing that reports `ready`, because registration does not prove population or setup has finished.
- Root and listing caches reduce repeated Git calls. Creation and removal invalidate root resolutions because topology changes can change a directory's primary root. Invalidation retires in-flight root entries and prevents their results from reseeding the cache; recency updates retain the original expiry time.
- A known branch can answer a root-branch lookup only when the project directory is the primary root. A linked checkout can have a different branch.
- A newly created session's directory proves project ownership only through an exact registered root or known worktree. Mere containment can conceal an undiscovered checkout belonging to another project and requires full discovery.

### Creation and directories

- Checkout roots remain the identity for Git, bootstrap, removal and moves. Projects opened inside a repository start worktree sessions in the corresponding folder, where their project configuration lives. Folder validation waits for checkout population and resolves symlinks to confirm containment; an unknown, missing or unverified folder falls back to the checkout root with a warning. Failed population removes the newly created checkout and local branch, while cleanup failure preserves the original error.
- Path containment helpers require normalized inputs. Nested checkout ownership uses the longest containing checkout; project ownership uses the longest project in that checkout, then the matching folder in the primary checkout. A project surrounding a linked checkout does not own its contents merely through containment. Session moves preserve each session's project folder because several projects can share a checkout.
- Generated branch names retain their generated prefix, including an issue number, so later renaming preserves that context. A change request's title seeds the task title until the agent names it.
- Requests resolved with `keep` retain their destination for drafts that have not submitted yet.

### Removal and session moves

- Removal state is client-local and clears on endpoint changes because different instances can use the same paths. A pending removal stays marked until Git answers, preventing cleanup and repeated actions from racing it.
- 工作树删除与实例生命周期绑定：一旦运行时实例切换（包括切走再切回），删除流程立即终止，不再向新实例发送 teardown、删除请求或回滚会话；若删除已在服务端执行中，晚到的成功或失败不修改新实例的工作树列表、目录选择、草稿、会话标签与移除标记，失败 toast 上的跳过 teardown 重试按钮也仅在原实例生效。
- Session membership includes subdirectories and live-store sessions absent from the global list. The global record wins when both contain the session. Retried removal actions include sessions created since the original attempt.
- Activity checks read the host directly because unused directories can lose their cached statuses. Local activity is read after the host responds so activity started during the request counts. Session activity covers every child store because directory deduplication can omit the store carrying its live status; an unknown read prevents automatic cleanup and moves.
- Tree moves group sessions by source folder and use parent links to move descendants before their root. Remaining source sessions are checked for idleness immediately before each move because setup and earlier moves can take long enough for them to start running.
- A failed tree move rolls back completed members while its runtime remains current. Incomplete rollback reports the sessions left in the destination. Ambiguous transport failures retain a newly created destination because the server may still apply the move; both directories refresh to reconcile their unknown placement. Best-effort refresh failure preserves the direct action's outcome because those updates already reconcile the stores.
- Keeping sessions rejects missing source folders and destinations inside the checkout being deleted, because either would leave sessions behind. Trees completed before another tree fails remain in their projects. After confirmed moves, only newly added session IDs block deletion: a local list refreshed before confirmation can still show moved sessions at the old path.
- Skipping destructive deletion confirmation requires evidence that files and commits are safe; an unknown base comparison for a never-pushed branch requires confirmation. Branch deletion is offered only after reads confirm that the branch is neither a remote default nor held by another checkout, matching server protections. Failed reads offer no branch deletion.
- Teardown runs before session archival so failed or untrusted commands leave sessions untouched across automatic cleanup retries. The snapshot captures the state after teardown. Failed-bootstrap checkouts skip teardown because setup did not run; contributor forks skip project commands before checkout trust passes. Automatic removal rejects untrusted shared commands without prompting.
- Worktree deletion can remove the local branch after teardown. Bypassing teardown requires the explicit failure-toast action and preserves the user's deletion options.

### Archives and recovery

- Repository archive refs are authoritative. Client listings reload on mount and mutation, retain previous entries while loading or on failure, and accept only the newest request for the current runtime so late reads cannot undo a mutation.
- Sessions archive before their folder is removed because session mutations require that folder; reversing the order requires relocation and adds a moved note to each transcript. Failed session archival or worktree removal restores sessions already archived. A partial filesystem removal with a retained server archive keeps sessions archived and still reports the failure.
- 删除确认弹窗（桌面端与移动端）在未提交更改检查完成前保持确认按钮禁用；状态读取失败按失败处理并提示风险与「仍然删除」，不按干净目录放行。桌面端弹窗把读回的状态写回组件状态时仅监听会话列表与工作树路径变化，避免写回触发重复检查。同时经 `submoduleWork.ts` 查询 `GET /api/git/worktrees/submodule-work`（旧服务端 `404`/`405`/HTML 响应降级为空清单），子模块有未提交改动视为 `dirty`，有未推送提交时展示警告；仅当主工作区干净且无未推送子模块提交时传 `discardChanges: false`（`force: false`），让服务端复核子模块安全性后再自动 `--force` 移除干净子模块。
- 归档还原时仅在服务端明确返回未应用（`WORKTREE_ARCHIVE_NOT_APPLIED` / `WORKTREE_ARCHIVE_NOT_FOUND`）时清理新建检出；若网络响应丢失，重新查询归档列表，归档已消失则保留新检出并读取冲突状态，归档仍在或重查失败则保留检出并报错，防止误删唯一副本。
- Archive deletion deletes its still-archived sessions first and stops on failure so the archive explaining them remains. Active sessions and sessions held by another archive are excluded.
- Restored sessions relocate only after the server confirms their source directory missing. Archive restoration takes priority so sessions recover the changes they worked on; failed restoration reports the failure and still permits relocation to an available project root. Project metadata identifies ownership when the missing directory matches no known path. Availability is checked again after restoration because a subsession can already have restored the same worktree. Unknown availability leaves sessions in place, and a shared toast ID prevents duplicate restoration notices.

## Decisions

### Why topology revisions and instance ownership are separate

A topology change requires another read of the same project. An instance change makes that project's path obsolete. Retrying both through one generation check sent the old path to the new instance, so reads now retain an instance predicate separately from the topology revision.

### Why source defaults follow the remote and not an earlier selection

New tasks prefer the bound remote's default branch and its fresher tracking ref so a feature branch checked out at the root does not carry unmerged work into the task. Earlier selections are not remembered because later tasks can silently inherit a branch that has moved on; an explicit branch-on-top action prefers the local branch so it includes unpushed work.

### Why checkout has a deadline and not setup

Checkout uses the server gate's deadline. Setup can take much longer in large repositories, so it waits for the server's completion or failure report; bootstrap subscriptions keep transient checkout files out of change views.

### Why path helpers stay independent of stores

Sync code reached by the manager also needs containment helpers. Keeping those helpers free of store and runtime imports prevents an import cycle; failed-start cleanup loads the manager dynamically for the same reason, because the manager reaches the session store that imports start-directory resolution.

### Why branch search ranks local and remote candidates together

Match quality determines the shared order so exact and prefix matches appear before weaker matches regardless of branch source or alphabetic grouping.

### Why benchmark imports happen before measurement

The benchmark dynamically loads the manager once before measuring calls so subscriber registration and other module-level side effects stay outside the measurements. Warmup lets the runtime optimize the measured code, and the stringify comparison consumes both results to prevent dead-code elimination.

### Keeping a worktree's sessions on delete

Deleting a worktree with "Keep sessions in the project" moves its sessions to their projects, then removes it (`moveSessionsThenRemoveWorktree`, wired in `moveWorktreeSessionsThenRemove`).

- The host answers `session.move` once the move is queued in the session's inbox. A runner of the source folder applies it afterwards, and removing the folder first stopped that runner: the session stayed in the deleted folder, seen live on mobile. The removal waits until a session read places every moved session in its project, and keeps the worktree when that does not happen within ten seconds. The ten seconds hold while reads are in flight: when they pass, outstanding reads are aborted and count as not moved.
- The whole delete belongs to the runtime instance it began on, a switch away and back included. Once that instance is gone, no further status read, move, store write, refresh or rollback goes out, inside a tree's move too, and the worktree stays: those requests would reach the other server, which does not know the sessions.
- The dialog and the mobile sheet offer the option from the same read the run does, the global list and the live stores (`readSessionsInWorktree`): a session only a live store holds yet would otherwise hide the option and fall back to archiving.
- A failed removal leaves the moved sessions in the project, a teardown that stopped it included. Moving them back adds another "moved" note to each transcript, and git may already have removed the folder before failing on the branch.
