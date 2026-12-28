# Sync architecture, event handling and store update rules

## Scope

`packages/ui/src/sync` owns renderer-side session state. It covers the event
pipeline that talks to the in-process Pi host through `lib/pi`, the directory
stores, message loading, selection and drafts, the global session list, live
status, background shells and images, catalog refreshes, and the hooks the UI
reads.

`sync-context.tsx` composes the provider. It creates `ChildStoreManager` and
`SessionMessageLoader`, owns the routing index and location release, starts the
event pipeline and the watchdog, and subscribes to admission, folder, draft,
permission and control streams. Runtime identity lives in
`sync-runtime-context.ts`. `viewed-sessions.ts` keeps view tracking private and
exposes reads through accessors.

`session-folders-sync.ts` 在订阅时启动当前运行时的文件夹同步，取消订阅时停止。首次读取独立于事件流，连接恢复和窗口重新可见时再刷新。重试和本地队列由 [文件夹存储](../stores/DOCUMENTATION.md#会话文件夹为什么在订阅时才同步) 管理。

## Event flow

`piClient` connects to `/api/pi/ws`. `pi-event-pipeline.ts` receives the pushes
and turns each one into one or more `SyncEvent` values from `lib/pi/events`.

| Push channel | Handling |
|---|---|
| `server.welcome` | Records the host instance, resets session reducers, ecosystem state, the background command index and `background-subagents` when the host changed, reports reconnect details, then hydrates session states, ecosystem state, resources of sessions with background work, and idle `backgroundWork` turn start times. |
| `pi.event` | Queued into `createPiSessionEventBatcher`, then reduced by `pi-session-reducer.ts`. |
| `session.created` | Emits `session.created` with a projected summary. |
| `session.deleted` | Drops the session reducer, drops the session's background commands and hidden subagents and ignores late resource snapshots for it, then emits `session.deleted`. |
| `session.state` | Patches the session record's `completion`, applies the session's pending Pi question, clears `background-subagents` when `backgroundWork` is false, emits `session.status` and, when settled, `session.idle` with an outcome. |
| `provider.changed` | Emits `catalog.updated` with kind `provider`. |
| `session.resourcesChanged` | Replaces the tracked background commands of that session, keyed by the `background_command` source, keeps a stopped, failed or exited command in the ended list with its code and end time, and updates `background-subagents` with whether the session has any `running` or `queued` hidden subagent. |

`createPiSessionEventBatcher` coalesces frames for 32 ms or 128 frames and
flushes one ordered slice per session. The reducer is stateful per session. It
tracks the current assistant message id so tool execution events attach to the
message being streamed, the current compaction message id so a compaction keeps
one record from start to end, an observed live `firstToken` timestamp across
text, reasoning and tool-call updates when `WireAssistantMessage.firstTokenMs` is
absent, and per-block start and end times for the active assistant message
(`thinking_start`/`thinking_end`, `text_start`/`text_end`, any subsequent content
block when intermediate frames were coalesced away, and `message_end`/`turn_end`
clamped to Pi's `durationMs` window using elapsed time from `message_start`
relative to `message.timestamp`).

`turn_end.entryId` 是助手消息持久化条目的唯一来源；`message_end` 早于
`appendMessage` 派发，`getLeafId()` 仍指向上一条消息，工具调用后还可能指向
`toolResult`，所以不能在 `message_end` 推断。reducer 在 `turn_end` 时把它回填到
`message.info.entryID`（`message.updated`），可视化帧据此发起 `/resolve`；事件没有
`entryId` 时保持缺省，流式中的卡片只能用会话工作目录里的文件预览，正式解析仍然只认
`turn_end.entryId`，拿不到时保持骨架而不是猜测一个相邻条目。

成功落盘的 `compaction_end` 同样携带持久化 `entryId`。reducer 用它把运行中的临时压缩占位原地替换为持久化条目 ID，保留压缩开始时的位置并在后续历史合并时对齐到服务端时间戳。历史快照合并会识别仍未携带 `entryID` 的临时压缩占位：断网错过 `compaction_end` 时由新落盘的压缩记录取代旧运行占位，连着旧宿主或乱序到达时按同摘要收敛，往前翻老页时跳过该收敛以免误伤正在运行的压缩；`markHistoryStale` 选断连锚点时也会跳过无 `entryID` 的临时压缩。

`pi-state-hydration.ts` calls `session.stateList` after `server.welcome`. It
returns execution state, completion record and unread flag per session. The
pipeline emits the same `session.patched`, `session.status` and `session.idle`
events the live channel produces. For running sessions, it converts the host's
turn start into the renderer's clock using the live record's publication time
or the snapshot's server time. `hydratePiEcosystem` then rebuilds pending
extension dialogs and `ask_user_question` forms from `state.needsInput`. The
session list projects the same record, so a state push and a listed summary
never disagree about a receipt.

`sync-event-dispatch.ts` routes each event. Routing resolves the directory from
the routing index, the event payload and the child stores. Events for a
directory with no store still update global status, blocking requests, session
moves and navigation state, and they schedule a catalog reload where needed.

`event-reducer.ts` owns the decision whether a delta changes state. Directory
stores and the global sessions store apply `session.patched` through one shared
function (`applySessionPatch`), so a restore event (`time.archived: null`)
clears the archive stamp consistently across stores. A full part
snapshot separates deltas queued before it from those queued after it. A text
snapshot that extends streamed text marks the next delta for overlap removal.
An ended text or reasoning snapshot keeps the start time that was already
streamed; its own `start` names the end.

## Invariants

- 切换会话分支后，以新分支的历史替换切换前已加载的消息。读取失败时保留原缓存，并向调用者报告失败。
- `queued-compaction.ts` 在 `session.idle` 批次状态与阻塞请求发布完成后（以及 `/compact` 入队时若会话已空闲）检查会话空闲、无待处理阻塞请求且宿主普通消息队列为空后，原子取出一条本地 `action: 'compact'` 条目并按入队时捕获的模型配置与指令调用 `compactSession`，失败时提示错误而不自动重新入队。
- `draft-selection.ts` 按 `workDraftId` 和 runtime 在 `useSelectionStore` 中保存未发送草稿的手动模型与推理强度选择。切换草稿、关闭草稿、切换 runtime 或触发 `pagehide` 时仅在 `activeDirectoryKey` 仍属于该草稿目录时落盘；重新打开同一草稿或切换回 runtime 时优先恢复已保存的手动选择，未手动选择过的草稿继续跟随默认模型。worktree 草稿解析起始目录期间若用户已手动选择，激活目录时保留该选择。
- The pipeline translates and coalesces wire events without reading store
  state. The reducer sees the state produced by every preceding event, so it
  owns snapshot-versus-delta decisions.
- Welcome hydration is generation-guarded. A disconnect, a host change or a
  newer welcome invalidates an in-flight `session.stateList` read, and its
  result cannot publish.
- 在应用实时 `session.state` 或欢迎快照之前，先处理队列里的 Pi 事件。这样上一轮结束事件会先清除旧计时，下一轮状态再写入新起点。
- `pi-ecosystem-actions.ts` owns extension dialogs and `ask_user_question`
  forms. It never stores transcript messages. Question hydration re-checks the
  runtime epoch, the active hydration revision, the closed-question set and a
  fresh `session.stateList` before it restores a form. A failed state read
  restores nothing, so an answered question cannot reappear.
- `pi-pending-questions.ts` owns the waiting `ask_user_question` call the
  sidebar and tray read. Its authority is `SessionState.needsInput` on
  `session.state` and on the welcome `session.stateList`; the question text is
  a title remembered from the tool call. The sidebar marks the question before
  the transcript is read, so a slow message load never hides the wait. A
  snapshot never raises a notification, and it cannot overwrite a session that
  pushed a newer state while the snapshot was in flight. A question the
  snapshot no longer waits on closes its form as well as its mark, because an
  answer from another client must not leave an orphaned form. The in-app toast
  uses the directory on the state push, so an uncached session still notifies,
  and it opens only while the window has focus; a background window relies on
  the server's system notification.
- A session-create event that repeats an existing id keeps title and usage
  learned since the first event.
- Session-list trimming preserves sessions with pending permissions or forms
  and excludes them from the limit. Eviction uses creation time.
- A session's resource snapshot is authoritative for its background commands.
  A command absent from the snapshot has ended with an unknown reason, commands
  of other sessions keep their state, and a snapshot never reaches a deleted
  session. A command carries the directory it started in; an older host that
  omits it falls back to the session directory from the authoritative state.
- A resource read is discarded when the host changed, the session's resource
  revision moved, or the answer names another session. A reconnect and a stop
  reread start a new request instead of reusing one issued on the old
  connection. A failed session leaves its last state alone while the other
  sessions apply their answers.
- 用户的停止请求和后续状态核对优先于排队的后台恢复读取。面板和卡片共享同一个命令的等待状态，一批请求按会话各核对一次。当前连接断开或命令仍在运行时提示重试。已换宿主的请求结束时不打扰新会话。
- 展开卡片获得单条命令的状态时，仅更新该命令。已知终态不能被迟到的运行中结果覆盖。宿主明确告知记录不存在时移除对应运行项，瞬时读取错误保留现状。
- A terminal command seen for the first time is recorded as ended, so its tool
  card can still read the host's bounded log. A live push without a command
  directory falls back to the session directory from the session state or the
  global session store. A deleted session and a replaced host drop both the
  running entry and the cached card log.
- `noteCompletionReceipt` records only an unread, non-cancelled completion. A
  later read with no completion or with a cancelled outcome clears the receipt.
  The session record's `completion` follows the same rule, and a cancelled turn
  removes it.
- 未归档的会话在 `completion.unread` 为真或元数据有手动未读标记时显示未读。
  子会话使用自己的完成回执，父会话是否自动续跑独立判断。工作流代理及其后代、
  已归档分支下的子会话不参与列表的未读提示。打开会话立即确认它的完成回执，
  即使恢复的位置在聊天记录中间。会话在前台完成时，聊天视图在记录
  末尾确认回执。「标记为已读」和「全部标记为已读」直接确认回执。在当前窗口
  手动标记未读后，标记会保留到用户离开该会话。
- A service-sent user message confirms the oldest optimistic user message for
  that session after the event batch publishes. The optimistic id never reaches
  the host, so the confirmation cannot match on id.
- Stop hands the messages the host had not delivered back as queue rows, and
  drops as many oldest optimistic user messages as it restored rows, stopping
  early once the transcript has no optimistic copy left. A direct steer, a
  queue-row send and a prompt the host parked while inputs were held each leave
  one optimistic copy in the transcript until the host delivers it; a stop ends
  the run before that delivery, so without the drop the transcript kept a ghost
  copy next to the row the user resends. Rows added to the local queue never had
  a copy, so a stop can restore more rows than copies exist.
- An optimistic send remembers the status object it writes and the status it
  replaced. When the request is rejected, the rollback restores the first
  authoritative status behind that chain: a turn that was running stays
  running, a leftover optimistic `busy` from an earlier send falls back to the
  real status, and only an idle session becomes idle.
- Directory-scoped stores are lazily created. The global sessions store is the
  cold source for archived pages and directories this client never opened.

## Decisions

### 桌面附件为什么保留原文件路径

连接本机服务时，桌面端把 PDF、超出内联大小限制的文件和无法转换的二进制附件作为路径说明发送，供智能体按需读取。Pi 的消息只接收文本和图片，直接附上 PDF 会在发送时丢失。纯文本模型也会收到本机图片的原路径，支持图片的模型仍收到图片。Electron 只能从用户选中的原始 `File` 取得路径，给同名附件编号时要保留这个对象。HAR 和笔记本只发送处理过的内容，避免通过原文件路径绕过脱敏。停止后留在队列里的路径附件取回输入框时，用路径说明恢复发送正文，重新发送仍只附带一份说明。

### Why a starving session switch commits after 300 ms

The chat column renders the session `useDeferredValue` last settled on. While another session streams, every store update is urgent and restarts the interruptible transition, so React only commits the target when its own expiration fires, about five seconds later. The column measures how long the deferred value has been behind and returns the target once that reaches 300 ms, which the same render path cannot be interrupted. A quiet switch settles well inside the window, so it keeps the smooth transition; a cleared selection is never forced, because the empty column has nothing to protect.

### Why the pipeline batches events before the reducer runs

A streaming turn produces many small Pi events. Reducing each one separately
would publish a store update per delta. The batcher groups one session's events
into a single ordered slice, so the reducer walks them once and the directory
batch publishes once.

### 原位工具卡片何时更新聊天列表

流式消息的普通内容由已挂载的行直接读取。原位工具卡片的顺序或成员变化时，消息快照也要发布更新，因为聊天列表需要据此创建或移除独立行。等待回答的页面在工具开始执行时就需要这条独立行，否则会话已经在等用户，聊天区却没有卡片可答。

### Why hydration is discarded after a disconnect

The host keeps running while the WebSocket drops. A `session.stateList` answer
that arrives after the drop describes a moment before the reconnect, and the
next welcome reads again. Publishing the stale answer would restore a question
the user answered in another client between the two reads. The generation
counter makes that answer a no-op.

### Why question hydration reads the transcript after the state list

`state.needsInput` names a pending tool call, but it does not carry the
question text. The text lives in the assistant tool call. Hydration reads up to
200 messages, skips the question when a tool result already exists, then reads
the live state list again. Only a question that is still named there becomes a
form. This costs two reads per pending question and prevents a stale form.

### Why the sidebar reads Pi questions from the state push

An `ask_user_question` call is a Pi tool, so it never produces the host's
`form.created` event. The directory stores therefore hold nothing for it, and
a row that read only those stores showed a running mark while the agent was
waiting. The question is written to the cross-directory index from
`needsInput` instead, which needs no transcript read and reaches folders this
client never opened. `pi-pending-questions.ts` keeps that entry across the two
sources: a live push raises one in-app notification while the window has
focus, and a welcome snapshot restores markers without notifying and closes a
form the snapshot no longer waits on. The form body still comes from
`pi-ecosystem-actions.ts`, which fills the title in when the tool call arrives.
Tool events and state pushes arrive in either order, so the title is kept by
tool call id and applied whenever the question shows up.

### Why the completion receipt lives outside the session stores

The host reports a completion once, with a completion id and an unread flag.
The receipt must survive store rebuilds, directory eviction and a reload of the
transcript, and it must be clearable by one acknowledgement. A separate
module-level map with subscribers keeps that lifecycle independent of any
directory store. `useCompletionAck` acknowledges only while the document is
visible, focused and at the transcript's end, and clears the receipt only if
the runtime is still the one that captured it. Opening or focusing a session
acknowledges its unread completion immediately: a restored transcript can sit
anywhere in its history, and waiting for the end left a long session unread
after the user opened and left it. The end-of-transcript acknowledgement stays
for a turn that settles while the session is open. The sidebar, the tray and the
dock badge read `completion.unread` on the global session record instead, which
comes from the list and from `session.state` pushes. Both views derive from one
host record, so an acknowledgement clears them together: the host pushes the
new state, and the receipt map is cleared by the acknowledger.

### Why catalog reloads only re-read config and projects

The child directory store only holds the full config snapshot and the project
list. `sync-catalog-refresh.ts` therefore re-reads `getConfig(directory)` for
kind `config` and `listProjects()` for kind `project`. Every kind still marks
the provider or model catalog stale in `useConfigStore`, so the feature
store that needs it performs one trailing read. Re-reading every catalog in the
sync layer would start work for pages that are not open and would duplicate the
store's own request coalescing.

### Why the live aggregate moves replaced records instead of sorting again

A live usage report replaces one record in one directory's list. Sorting
thousands of sessions for each report was the largest cost of a flush with
several agents streaming. When the changed list keeps its ids in the same
positions, `aggregateLiveSessions` removes each replaced record and inserts the
winner by binary search. A list that gained, lost or reordered ids, or one with
more than 64 replacements, rebuilds the aggregate.

### Why eviction waits for render pins

Rows take their store during render and pin it after commit. One coalesced
eviction microtask plus the recent-access grace lets those pins settle.
Enforcing the count immediately can dispose a store that is still rendering
and restart its bootstrap.

### Why the release schedule remains when the host does not release

`location-release.ts` still schedules a release after the selected directory
moves away: 30 seconds for a chat, 5 minutes for a worktree and 15 minutes for
a project. `sync-context.tsx` calls `piClient.releaseLocation`, which is an
explicit no-op with the Pi host. The schedule stays because the runtime key,
the current-directory check and the busy check are still correct, and a host
that gains a release route can use them. Nothing in the UI waits for the
release.

## 输入框模型选择

主聊天从选中的会话解析下一次发送的模型。宿主记录变化时，会话选择随记录更新。
用户为下一次发送所作的选择由会话保存，思考级别还与模型绑定。发送确认只结算对应的手动选择。
宿主的模型和思考级别从会话摘要与模型变更事件同步。模型目录负责校验可用性，刷新期间仍保留会话的模型 ID。

## Session data scopes

The UI has two session scopes.

1. Directory-scoped sync stores, owned by `ChildStoreManager`. They hold
   sessions, messages, parts, permissions, forms, config, VCS state and live
   status for one directory. They are created lazily and evicted after an idle
   period or when the store count exceeds `MAX_DIR_STORES`. The hooks are
   `useSessions`, `useSession`, `useDirectorySync`, `useSessionMessages` and
   their selector variants.
2. The global sessions store in `stores/useGlobalSessionsStore.ts`. It holds
   active and archived entities, the parent and directory indexes, and the
   persisted snapshot used for cold startup. The Sessions sidebar, session
   search and retention settings read it. Each entity carries the host's
   archive stamp and completion receipt, which decide where it is listed and
   whether it is unread.

A directory bootstrap publishes session pages incrementally. A partial page
adds or updates records and leaves `sessionListSource` unchanged. Live
mutations newer than the load's baseline revision win on every page. Only the
final complete list sets authoritative coverage, removes missing sessions and
updates the root total. A later-page failure keeps the pages already published
and does not claim a complete snapshot.

`SessionMessageLoader` owns message windows. It loads an initial page of 100
messages, or 50 on mobile, extends backwards by pages,
and trims the retained window around the newest user turns. Optimistic records
stay shadowed until an authoritative page confirms them. `markHistoryStale`
retires in-flight reads and makes the next view refresh. Cache retention keeps
viewed and active sessions and releases derived caches for the rest. 预取覆盖记录仅保存分页游标和条数提示，不包含消息本体；因此据此新建的加载器条目保持未解析状态，首次打开会话时仍会拉取历史，避免仓库重建后仅收到单条实时助手消息就被误判为完整记录。

流式状态判定把 `retry` 视为仍在当前回合内：当提供方调用失败触发自动重试时，尾部未完成助手消息继续保留流式标记，聊天列也保持 `data-live-tail` 状态，防止流式指示器闪烁中断。

## Catalog changes apply live

The live push channel currently emits kind `provider`. `scheduleCatalogReload`
accepts every `CatalogKind` and batches the kinds a caller supplies for 250 ms,
then:

| Kind | Sync work |
|---|---|
| `config` | Clears the client config cache, re-reads `getConfig(directory)`, writes it into each affected child store and emits `emitSyncConfigChanged`. |
| `project` | Re-reads the project list into the global sync store. |
| provider, model, credential | Marks the matching catalog stale in `useConfigStore`; no sync read. |

The batch belongs to the runtime and client instance that received it. A
runtime switch drops pending kinds, and a response from an older runtime
cannot publish. A re-read that returns an identical config keeps the objects
already in the store, so nothing re-renders.

## Session lists and admission

`session-admission.ts` admits host sessions whose folder sits outside the
registered project and worktree topology. A folder is registered in two cases:
the user opens a session there, or this client sees the host move a session
from an admitted folder into it. Sessions already in unknown folders stay
hidden. A failed registration retries at 1, 2 and 4 seconds. A runtime switch
invalidates retries.

`useProjectsStore.adoptSessionProject` performs the registration through the
active server. It answers with the folder the server confirmed, which can be
the canonical spelling of a symlinked path. The sidebar list stays the only
owner of worktree topology; admission never publishes it.

Subsessions in an unadmitted folder are read through their nearest admitted
ancestor. `session-admission-rule.ts` resolves that ancestor up to 8 levels.
The session's own folder is never registered, and its chat is read-only
because a prompt runs in the session's own folder.

## 删除带子会话的会话

宿主在 `session.delete` 遇到有子会话的会话时要求确认（`DELETE_CONFIRMATION_REQUIRED`）。`session-deletion.ts` 负责这一段的客户端流程：`previewSessionDeletion` 读取范围，`confirmSessionDeletion` 提交预览版本，`retrySessionDeletion` 和 `cancelSessionDeletion` 续删或取消宿主上的批次。确认的结果是五种之一：全部删除、部分删除、范围已变、宿主拒绝、失败。

单独删除先照旧发一次 `session.delete`，所以独立会话保持一次往返。不会在后台静默预览并确认整棵子树：只要本地已知存在子会话，或宿主对 `session.delete` 返回 `DELETE_CONFIRMATION_REQUIRED`，界面都会打开确认对话框，向用户展示宿主预览清单并由用户显式确认。宿主确认删除的每个 ID 都走 `session-actions.ts` 的收尾（从会话库、选中会话和持久化状态里移除，清理聊天目录）。

对话框的“打开时预览、确认时提交版本、范围变了重新预览、预览失败可重试”是不依赖 React 的流程对象 `createDeletionFlow`（`components/session/sidebar/sessions/sessionSubtreeActions.ts`）。

### 为什么确认逻辑不放进 session-actions

`session-actions.ts` 和 `session-ui-store.ts` 都已超过 1000 行上限，不能再加行。新流程放在 `session-deletion.ts`，`session-actions.ts` 只导出原有的收尾函数供其复用。代价：删除逻辑分散在两个 sync 模块里。停止当前运行出于同一原因放在 `abort-current-operation.ts`，`session-actions.ts` 只 re-export 它，调用方的 import 不变。

### 为什么单独删除不总是预览

独立会话的删除是最高频的路径，多一次往返只换来一个“没有子会话”的答案。宿主始终在树锁内校验范围；遇到有子会话的会话返回 `DELETE_CONFIRMATION_REQUIRED`，由界面转入确认对话框，确保用户看到完整子会话清单后才确认级联删除。

## Forking

`forkAfterMessage` forks at the named completed assistant reply, so the fork
keeps that answer and drops every later turn. It sends the reply's own persisted
`entryID`; when the cached transcript lacks it, the action refreshes the
authoritative messages once and then fails loudly if the entry is still missing,
so a fork never guesses a nearby boundary. `isCompletedAssistantReply` in
`transcript-cut.ts` owns that rule for the message-tail button: a `tool-calls`
step and an unfinished reply are not fork points, while a persisted terminal
`finish` counts as complete even though history carries no `time.completed`.
`/btw` uses the host's safe fork point. If the leaf contains unanswered tool
calls, the host chooses the nearest preceding entry that has no unanswered calls.
The running step reaches the first question as synthetic context. It then records the parent-and-child link in session
metadata, which `session.updateMetadata` writes and the session summary carries
back. The panel finds its own session through the parent's `btwSessionID`, so a
link that never arrives leaves the panel with nothing to show. Metadata writes
compare the snapshot against the host's current record and recompute on conflict.
A metadata-read failure retains known metadata, marks it unavailable, and blocks
writes until a successful read.

`forkCurrentBranch` runs `/fork` and `/clone`. It reads the fork point from the
host's session tree on every call: `session.getTree` returns `leafId`, and that
entry goes to `session.fork`. The message cache is a projection and drops the
entries that are not messages, so a rename, a compaction record or a shell run
that follows the last reply would otherwise be lost. A branch with no entry
throws `NothingToForkError`, and the host refuses a leaf that ends in an
unanswered tool call; the composer shows both.

### Why the branch leaf also while a turn runs

The entry being streamed is not persisted until it ends, so while a turn runs
the leaf is the last settled entry, which is the same point Pi's `/clone` takes.
The action does not read the session status at all, so a status that has not
reached the store yet cannot move the fork point. A step that waits for a tool
result is settled with its tool calls unanswered, and the host's refusal covers
it. Going back to the last completed reply instead, as the action once did,
made `/fork` and the message-tail button agree, but it copied a fork point Pi
never offers.

## Ownership map

| Module | Owns |
|---|---|
| `pi-event-pipeline.ts` | WebSocket push handling, welcome hydration, session event batching and reducer dispatch |
| `pi-session-reducer.ts` | `PiEvent` to `SyncEvent` translation per session |
| `pi-state-hydration.ts` | `session.stateList` reads |
| `pi-ecosystem-actions.ts` | Extension dialogs, `ask_user_question` forms and their answers |
| `completion-receipts.ts`, `use-completion-ack.ts` | Unread completion records and acknowledgement at the end of the transcript |
| `session-unread.ts` | The unread rule, manual unread marks in session metadata, and the acknowledgement "Mark as read" sends |
| `sync-event-dispatch.ts` | Directory resolution, global effects and child-store delivery |
| `event-reducer.ts` | Session, message and part state transitions |
| `child-store.ts` | Lazy per-directory stores, eviction, blocking-request subscriptions |
| `session-message-loader.ts` | Message paging, optimistic reconciliation, history invalidation and cache retention |
| `session-actions.ts` | Session create, send, archive, delete, permission and form actions |
| `abort-current-operation.ts` | Stop: the abort request, the queue rows the host hands back, and the optimistic copies they replace |
| `optimistic-user-message.ts` | The oldest optimistic user message of a session and the one operation on it: dropping it once the host delivered or restored its text |
| `directory-event-batch.ts` | One batched publication per directory event, including the optimistic user confirmation a delivery triggers |
| `session-fork.ts` | Fork at a completed reply, at the branch leaf or at HEAD, fork draft restore and inherited fork state |
| `session-ui-store.ts` | Selection, drafts, abort prompts, worktree metadata and send entrypoints |
| `slash-invocation.ts` | 首行 `/` 命令与技能的大小写兼容解析：先查精确匹配，再按目录拉取实时命令与技能列表解析唯一不区分大小写变体（冲突时保持原文不误路由，技能拉取失败时仅放行精确命令匹配） |
| `global-session-status.ts` | Live status index and active session ids |
| `session-ordering.ts` | Lifecycle rank used by user-visible session lists; it moves when a session starts working, not when a turn ends |
| `session-activity-timing.ts` | Turn start and elapsed time |
| `background-shells.ts`, `background-command-actions.ts`, `background-images.ts` | Session-owned background commands, their stop requests and image jobs |
| `sync-catalog-refresh.ts` | Config and project reloads after catalog events |
| `persist-cache.ts` | Per-directory and global session cache in storage |
| `attachment-files.ts`, `document-attachments.ts` | Attachment normalization, audio/video acceptance, path-note helpers (`PATH_NOTE_MEDIA_TYPE`), and Office/OpenDocument extraction |
| `text-model-images.ts` | 发送与入队前将 Pi 无法直传的附件（纯文本模型的图片、`application/pdf`、`audio/*`、`video/*`、非 PNG/JPEG/GIF/WebP 图片）转为宿主临时文件或磁盘路径说明（`File saved on disk: [name](path)`）；支持 `PATH_NOTE_MEDIA_TYPE` 防重复转存，并在队列行以 `<id>-saved-copy` 伴生记录承载副本说明 |

### 为什么 `attachmentSaveMode: 'all'` 基于待发送附件保存副本

当用户在设置中选择「所有附件」时，Send 和 Queue 会把可直读的 `data:` 附件保存到运行 Pialo 的主机临时目录，并附带 `File saved on disk: [name](path)` 伴生说明，让智能体工具也能通过路径访问这些文件。保存准备后的待发送字节可以保留 HAR 脱敏与文档转换结果；`file://` 引用、已带路径说明的附件或正文里已有本地链接 `[name](/path)` 的粘贴图片不会重复写入副本。该选项默认关闭（`none`），旧版 `savePastedImagesAsFiles` 会迁移为 `pasted-images` 或 `none`，并在持久化时继续回写兼容字段供旧版本读取。
| `input-store.ts`, `selection-store.ts`, `viewport-store.ts` | Composer input, model picks, scroll anchors |
| `user-message-history.ts` | 会话内输入框上下键历史回溯，仅收录用户自己输入的提问（过滤带 `metadata.pialo.promptedBy` 的跨会话投递消息）与回退边界之前的记录 |

`event-pipeline.ts` still contains the old HTTP/SSE transport and its
translator. Only `classifyStreamPayload` is used, from
`lib/pialoEvents.ts`, to read Pialo control events. The WebSocket path used
by the provider is `pi-event-pipeline.ts`.

## Testing

Focused suites live beside the modules and under `sync/__tests__`. Run them
with:

```sh
bun test packages/ui/src/sync
```

The pipeline and hydration behavior is covered by `pi-event-pipeline.test.js`,
`pi-session-reducer.test.ts`, `pi-ecosystem-actions.test.ts` and
`__tests__/pi-ext-ui.test.ts`. Reducer and dispatch behavior is covered by
`event-reducer.test.ts`, `__tests__/sync-context-session-events.test.ts`,
`__tests__/session-moved-event.test.ts` and
`__tests__/session-status-snapshot.test.ts`. Completion acknowledgement is
covered by `use-completion-ack.test.tsx`. Session actions, message loading,
cache retention and location release have their own colocated suites.

Use a test that fails without the change. For a behavior that only appears in
the running app, start a dev instance and open the scenario there before
reporting it fixed.


## Session retention by days of use

### Ownership

`session-retention.ts` owns the candidate rule, the active-use record and the cutoff. `hooks/useSessionAutoCleanup.ts` decides when an automatic run may start.

### Invariants

- Each automatic run counts one day of use. A gap longer than a day is stored as an absence in its own `localStorage` key; the cutoff moves back by the recorded absence so days when the app stayed closed do not age sessions.
- The usage record is read, merged and written on every run, so a tab with an older memory cannot drop an absence another tab recorded. Absences that ended before the cutoff are trimmed.
- Auto-cleanup starts on startup or on the first real interaction after the cooldown. An idle page, a hidden window, loading sessions and a run already in flight do not start one.
- A manual run does not count as a day of use.

### Why interaction, not a timer

A timer deletes sessions while nobody is looking, and a hidden window may be a background tab the user forgot. Requiring an interaction proves someone is using the app, which is the same unit the setting is written in.
