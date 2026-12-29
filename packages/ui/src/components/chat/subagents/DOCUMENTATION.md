# Subagents panel

## Ownership

The context panel's Subagents surface: every subagent of the session on
screen. Rows come from one projection (`useSubagentList` over
`buildSubagentList`): all Pi records (running and historical) plus the
session's live and archived child sessions that are subagents, meaning they
carry a `parentID` and no `kind: 'subsession'` (`isSubagentChildSession`). A
subsession the agent started with `start_session` is a session of its own and
stays out. There is no standalone summary tab or `SubagentsPanel`; tools home
(`ToolsHomeView`) renders the session's subagents group directly with running
rows first, pending request cards, retry on error, stop buttons, and an
in-place "View all" toggle beyond 3 rows. Every row opens its own detail tab
in the right panel. The work-status subagents summary row opens tools home,
while individual work-status rows and the tool-row subtask button open the
detail tab directly.

A Pi record is never duplicated when the host marks it with
`promotedSessionId`: the original history row stays and points at the writable
copy, while the copy adds neither a row nor count or cost. A converted copy
and an independent writable child never enter the list. A failed cold read
keeps the last successful snapshot and reports the current error with a retry;
it is not stored as an empty success.

Pi details use `subagent.transcript` projected by `projectSubagentTranscript`
into the shared chat view. Archived children use the pinned read-only
`ChatView`. Both detail kinds live in the `subagents` tab strip.

## Invariants

- A row and the pane show the subagent's short `name` when the host reports one, and the retained worktree branch or path. The panel row, the detail header and the phone dialog show how long it has run right after the status (`PiSubagentStatusText`: `usePiSubagentDurationLabel` reads the client clock against `startedAt` while it runs and `durationMs` or `endedAt - startedAt` once it settles, and its one-second ticker redraws only that line), then the model and thinking level of its latest execution as `model · thinking` (`subagentModelLabel`: the model is named through its provider catalog and humanized from its id otherwise); the work-status row keeps the duration in its value column instead (`work-status/DOCUMENTATION.md`, *Subagent rows*). A row narrow enough to truncate drops the model before the status; a summary that carries neither shows neither. The stop button sends the execution id the row or pane is showing.
- The detail reads only the child's own execution: the inherited fork prefix stays out of the transcript, target window and search.

- The subagents list lives in tools home (`ToolsHomeView`) rather than a
  standalone summary tab. Tools home hides the `subagents` group when the
  session has neither subagent records nor a load error (or when the user
  toggles it off from the `···` menu). The work-status section's summary row
  opens tools home, and every detail row opens its own `subagents` detail tab.
- The `subagents` tab strip holds detail tabs only; persisted legacy summary
  shells are dropped on load.
- A subagent with a permission request or a question starts open, with the
  request cards above its tile, so the answer takes one click. The summary
  repeats those cards for each child that is waiting, so the panel can answer
  a request without opening its detail. A subsession's cards stay out: the
  sidebar lists it under the parent and its own chat column shows them. The
  user's toggle flips the detail default per subagent.
- The report is the newest `<subagent>` report in the parent: the message
  the host appends for a background run, or the call's own result for a
  foreground one (the Claude agent provider runs them that way). A later
  round of work replaces it when its report arrives.
- The card holds only what the row above it does not: the request cards,
  the report and the task. Who ran it, for how long and what it spent are
  in the row.
- The task is the prompt of the parent's first `subagent` call for the child,
  else the child's own first prompt, read once when the card opens. A prompt
  never changes, so the card does not follow the parent's every part. When
  neither is loaded the Task section is absent.
- The panel's body is mounted only while its zone shows it: from the moment
  it opens until its closing animation ends (`useOpenUntilSettled` in
  `ContextPanel`). A closed zone keeps drawing its last tab under `inert`,
  which for this surface would keep every row's store selectors running for
  nothing on screen.
- The panel exists on web and desktop. The phone has no context panel; its
  work-status rows carry the same second line.
- Pi subagents launched via the `Agent` tool live in the shared
  `usePiSubagentsStore` cache so the work-status section, chat `Agent` rows,
  the context panel's chat tabs and this panel share one `subagent.list` fetch
  and push subscription per parent session. A reconnect refreshes every cached
  parent, so a tab whose child finished while the socket was down stops showing
  running.
- On web and desktop a Pi subagent opens as its own read-only `subagents` tab
  keyed by `pi-subagent:<parent>:<child>` (`openPiSubagentTab`). Several
  details stay open at once; the tab strip titles each one from the live
  description with the stored label as fallback and draws its status icon from
  the shared store. The phone opens
  `PiSubagentTranscriptDialog`.
- `PiSubagentTranscriptView` projects raw `TranscriptMessage[]` through
  `projectPiTranscript` so each `toolCall` and its `toolResult` merge into one
  `ToolPart` row, and renders tools, reasoning, and replies with the shared
  chat part components (`ToolPart`, `ReasoningPart`, `AssistantTextPart`) inside
  the card without a nested `max-h-80` scroll trap. While a subagent runs,
  `usePiSubagentTranscript` refreshes on `session.resourcesChanged` updates. A
  read still in flight survives the effect re-running, so a remounted tab or an
  update that arrives during the read cannot leave it on its loading text.
- A running Pi subagent's Stop sends the `executionId` the detail currently
  shows. An older detail cannot stop the execution that replaced it.
- A finished Pi subagent's record offers "Convert to session" where a running
  one offers Stop (`subagentPromotion.ts`). The request carries the record,
  its parent and the record's own folder. Once the host reports
  `promotedSessionId` on the subagent, the same place shows "Open session",
  the chat it opens is writable, and no second conversion is offered. Both
  buttons ask the host first: "Open session" opens the session the host
  answers with, so it still works after the converted session was deleted
  and the host converts the record again. A refusal shows the reason for the
  host's error code under the status line. The phone dialog has the same two
  buttons, closes once the converted chat opened and stays open on a refusal.

## Decisions

### Why subagents live inside tools home instead of a dedicated summary tab

The dedicated summary tab duplicated the tools launcher and left an extra tab
to open and close alongside detail tabs. Placing the subagents group directly
under tools home next to background tasks lets the user scan active work,
handle pending approvals, stop running children, or jump into a detail tab
from one screen without managing a separate list tab.

### Why the record's buttons stay enabled while a request is in flight

A disabled button drops focus. The phone's back guard reads a dialog that
holds no focus as closed and retires its history entry: the browser back
button would then leave the page under an open dialog, and the popstate that
follows can undo the session switch "Open session" makes. The hook ignores a
click that arrives while a request is pending.

### Why the record tab sends its own folder with a conversion

`useEffectiveDirectory` follows the session selected in the main column, and
a record tab stays open when that selection moves to another folder. The
conversion would then name the wrong folder and the host would refuse it. A
tab is opened for one folder, so `ContextSurfacePanes` passes that folder to
`PiSubagentChatPane`.

### Why a context panel surface and not a dialog

A dialog covers the chat it reports on and closes when the user reads
something else. A panel stays beside the chat while the subagents work, and
the work-status card yields to it as it does to every other surface.

### Why Pi subagents open as their own read-only chat tab

Pi subagent transcripts are stored under `<dataDir>/subagents/<parent>` rather
than the main session store, so a `chat` tab keyed `session:<id>` would fail
with `Unknown session`. The tab therefore carries its own `pi-subagent:` key,
and `ContextSurfacePanes` renders `PiSubagentChatPane` for it, which reads
`subagent.transcript` directly and keeps live updates streaming while the
child runs. Tools home remains the single list view for every subagent of the
session.

### 为什么详情页顶部运行中步骤从 transcript 派生而不是额外订阅进度流

当前 UI 侧没有推送 `SubagentProgress` 的实时步骤流缓存，仅在 `usePiSubagentsStore` 中缓存 `WireSubagentSummary[]`（含 `toolUses` 与基础状态），而详情页打开期间 `usePiSubagentTranscriptResult` 已经随 `session.resourcesChanged` 刷新完整消息列表。吸顶的当前步骤浅凹井直接从已投影的消息记录提取运行中工具或流式文本/思考状态，并用独立叶子组件订阅秒表时钟，既避免臆造未接线的实时通道，也不增加额外网络请求。

### 为什么共享状态标与微动效不使用无限 CSS 动画

仓库的 `infiniteAnimations.test.ts` 禁止新增无限 CSS 动画和 `animate-pulse|ping|bounce`，防止常驻界面的动画持续消耗 GPU 进程与合成器帧预算。`SubagentStatusGlyph` 的运行态复用共享单时钟的 `Spinner`，阻塞态复用 `useWaitingBlink`，完成态使用一次性 SVG `pathLength` 自绘对勾（`.tr-check-draw`），任务块与队列展开使用一次性 `grid-template-rows` 过渡（`.tr-collapse`），并在 `prefers-reduced-motion: reduce` 下关闭过渡与动画。

## 子代理 transcript 中的可视化

子代理 transcript 以 `readOnly` 渲染助手文本：`entryId` 取自持久化消息条目，可视化帧仍按快照展示并支持外链与源码，但不注册 `pageQuoteBridge`、不写跨帧高度缓存，也不参与聊天视口的宽画布计数。子代理视图不能把引用写进主会话的引用列表，否则关闭子代理后主会话会留下无主标记。
