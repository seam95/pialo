# Work-status panel

这张卡片渲染在对话记录右侧，与上下文面板共用右侧槽位。它报告当前会话的上下文占用、自动压缩预留与高水位压缩操作、轮次统计（回答速度、整个请求速度、耗时、Token 与缓存命中）、Git 工作、子智能体、运行中的后台命令、固定消息、待办计划、已加载/已注入的 Skills 与 MCP 服务器入口。分类明细表、指令文件与 MCP 工具拆解只在右侧上下文面板显示。

## Ownership

This module owns work-status readouts, section composition and the shared row
controls used by the desktop card and phone Status tab. Stores and sync modules
own data fetching and reconciliation; the layout's right slot owns column width.

## Invariants

- 会话区块只展示上下文占用、使用量与上限、费用，不再显示缓存读数。缓存命中放在轮次统计的缓存命中行，同一行带范围前缀显示最近一次回复和本轮累计，任一缺失时只显示存在的一项。费用只在正值时跟在上下文读数旁边。
- Context fill uses the latest reported round trip for a known session and
  directory. Breakdown counters accumulate across round trips in a multi-step
  turn, so summing them would overstate the current window.
- The displayed percentage is computed unrounded. Rounding belongs to the color
  threshold, so the card and the header cannot disagree after a round trip
  reads 33.6%.
- A nonzero context meter keeps a dot-sized minimum fill. Its captions align
  with the meter and icon edge, not the label column.
- Cost formatting keeps 4 decimal places for budget comparisons and drops
  trailing zeros. Recursive cost walks guard against cycles in parent links,
  and the own cost is derived from total minus child costs so the displayed
  split adds up. A subsession the agent started with `start_session` is a
  separate session, so its cost and its descendants' cost stay out of the
  parent's total (`isSubagentChildSession`).
- The Project section reports attention, branch, ahead and behind, a nested
  repository's path, and changed files. Changed files come from Git status, not
  from the session.
- “会话”区块（`WorkStatusSessionSection`）只展示当前最核心的状态与高频入口：标题栏右侧附带直达右侧“上下文”面板的操作按钮（仅桌面端），主体采用紧凑双行布局：第一行复用 `ContextRing` 微环作为前导图标，左侧固定为“上下文”、右侧显示使用率百分比（80% / 90% 分别按警告与错误语义高亮）和 `已用 / 上限`（不再单独渲染占整行的空横条；彩色分段条与图例保留在右侧“上下文”面板中，`WorkStatusSegmentedMeter` 仅供该面板复用），悬停该行可查看距自动压缩余量；桌面端第二行只显示总费用（存在子智能体费用拆分时额外保留一行说明），不再显示剩余空间；手机端不显示这行。当上下文未压缩且占用达到 80% 及以上时，第一行下方露出一行高水位提示（展示距自动压缩余量及一键“压缩”按钮，在忙碌、未就绪或压缩进行中禁用，失败时弹出错误 toast）。上下文窗口分类明细表与指令文件、MCP 工具下钻列表不再放在工作状态卡内，统一在右侧“上下文”面板查看；工作状态卡内的 `skills` 分区只展示已加载技能清单与描述注入来源摘要。`ContextRing` 定义在 `WorkStatusPrimitives.tsx` 并由 `ContextRailUsage.tsx` 继续导出，避免跨目录反向依赖。当会话已加载消息中包含图片（`file` 图片部件、工具 `attachments` 图片或正文中的 `data:image/` 与本地 Markdown 图片）时，区块底部追加默认折叠的“图片 · N”行（`WorkStatusImages`），桌面端复用 `WorkStatusHoverToggleIcon` 在左侧静止显示 `image` 图标并在悬停/聚焦时切换为展开折叠箭头，移动端在行首显示 `image` 图标、行尾显示箭头；切换会话自动折叠；展开后以 `@container` 3/4 列网格按视口懒解码缩略图，左键复用 `ToolOutputDialog` 灯箱画廊（含缩放、缩略图条与批注回传），右键菜单带 `data-work-status-popup` 触发 `requestMessageFocus` 跳回原消息并收起浮层。尚无上下文读数但已有图片时，仅渲染图片画廊行，不显示空的上下文占位行。
- Worktree bootstrap transiently holds setup files that the initial reset
  removes, so changed files stay hidden until the bootstrap settles; the panel
  then forces one status fetch before showing the row.
- Repository readouts follow the Git tab's selected nested repository while the
  project label follows the directory the panel reports about.
- 轮次统计只读已加载记录。运行中订阅消息列表，只对已结束的模型响应按 id 读取部件；进行中的步骤不读取部件，正文增量也不会触发订阅。结算后读取完整记录，末尾是未回复用户消息时保留上一完整轮次并标注“上一轮”。
- 两个速度都只累计一次 Pi 的 `usage.output`（已包含推理），`reasoning` 只用于解释和判断隐藏推理。回答速度逐步累计有效生成时间：有有效首次输出时扣除等待；疑似隐藏推理（推理文本 UTF-16 长度小于上报 token 数）、缺少首次输出、生成窗口非正或单步超过 3,000 tok/s 时，仅该步改用完整模型耗时。整个请求用同一输出总量除以累计模型请求耗时。任一速度超过 5,000 tok/s 时隐藏对应速度。
- 每个工具优先使用投影保存的实测 `reportedDurationMs`。仅靠实测时长的同批并行工具取下界为最大单次耗时、上界为总和；累计后只有上下界按展示精度格式化结果相同才显示，并在提示中说明估算范围。工具缺测、仍在运行，或同一步骤混用可信区间与仅实测时长时隐藏工具耗时；存在独立的模型响应结束戳时工具缺测不影响两项速度。只有没有独立结束戳的旧记录才用可信工具区间从模型耗时中扣除。
- 计时和用量保留真实零值，无法可靠取得的项隐藏对应行，不使用破折号、零或空占位。费用因投影固定写零而隐藏；历史缺少独立的正文首字时间，因此不展示平均首字延迟。小于 50 ms 的有效等待格式化后仍与零区分。
- 展开后为无图标两列，固定顺序为回答速度、整个请求、已用时间、模型耗时、工具耗时、平均首次输出、步骤、Token、缓存命中。缓存命中同一行显示最近一次回复和本轮累计两个带范围前缀的值，任一缺失时只显示存在的一项。悬停或键盘聚焦时显示计时范围和精确数值。运行中耗时由叶子组件读取共享秒钟，结算后切换为用户消息至最后回复完成的时间差。
- Subagent permission and question requests remain visible in the work-status
  section because the parent transcript has no representation of those child
  blockers.
- Subagent rows use the shared one-second ticker inside leaf duration
  components (`PiSubagentStats` and `RunningDuration`) with compact
  `formatCompactElapsed` formatting (`7m 46s`) matching turn telemetry. No
  timer is shown until the activity store has an observed start; blocked,
  settled, and collapsed rows do not mount a running counter.
- 后台命令区块汇总当前会话及其子智能体正在执行的命令和图片任务。遇到独立子会话时停止向上追溯，父会话不能批量停止该子会话及其后代的命令。区块在最后一项结束或宿主切换后消失。
- Pinned-message selectors retain only pinned text. Selecting the entire parts
  map would redraw on every stream update and retain evicted transcript parts
  through render closures.
- Row values keep their width while labels truncate, so long names cannot hide
  the reading. Authored names and titles use automatic direction, branches and
  paths use left-to-right direction, and translated labels follow the interface.
- Row actions sit above a stretched, explicitly named row button. Nested buttons
  are invalid, and a control press must not also navigate the row. Disabled
  controls use a wrapper to keep their tooltip reachable despite row pointer
  filtering.
- Dense rows indicate interactivity through text rather than hover fills, which
  resemble selection at this density. Tooltips open above rows so they leave
  subsequent rows and their actions visible.
- Built-in section ids stay stable because saved order and visibility use them.
  Hidden-state checks test membership of available sections because stale ids
  from removed sections can inflate a count.
- Presence reports clear on section unmount, so an absent section cannot keep the
  card visible. Hidden retained cards are inert so keyboard focus cannot reach
  invisible controls.
- Overlay dismissal listeners run only while visible and ignore the header
  toggle and popups the panel opened. Otherwise a press can be swallowed or
  close and immediately reopen it.
- The card clips its internal scroll shadows to its rounded edge and hides the
  scrollbar, which would consume trailing-value space. Horizontal margins leave
  room for its shadow, and the overlay stays outside flex flow so it cannot push
  the transcript.

## Structure

Every readout is a **labelled row**: icon, name, trailing value. A number
without a name is unreadable at a glance, which is what an unlabelled stream of
values degenerates into.

Rows are grouped into **named sections**, one component each, composed in
order by `WorkStatusSectionList`. They are parted by space alone, no rule. The
gap is a `:not(:first-child)` CSS rule rather than a prop, because every section
renders conditionally; passing "am I first?" down would mean each one tracking
what the sections above it decided to render.

Sections render nothing when they have no rows, so the panel collapses upward
instead of reserving empty space. Turn stats keeps its header for a selected
session even without metrics, so a saved collapsed state can reopen.

## What it is not

It is **not** a context-panel surface. It is not registered in
`lib/surfaces/registry.ts`, has no rail icon, no tab, no persisted width and no
resizer. It is a card inside the chat column — rounded, with the dropdown's
hairline ring (`tr-panel-edge`, shared with the context panel card), a faint
fill and its own margin — rather than a docked pane flush against the window
edge. Opened over the transcript it is a dropdown and takes the dropdown's
full edge, lit top and tight shadows included (`data-edge-floating`).
When it overlays the transcript, it uses the shared `tr-glass-panel` surface;
the inline card keeps its lighter, non-blurred fill instead.

## Placement

`ChatContainer` owns the card's state, but the inline card renders through a
portal into the right slot (`components/layout/rightSlot.ts`): the context
panel's `aside` in `MainLayout`, which holds a right-anchored host for the card
under the panel's content. The slot animates one width for both, from the
card's column (`WORK_STATUS_COLUMN_WIDTH`, the card and its margins) to the
panel's width and back, while the card fades out and the panel fades in over
it. The chat column therefore narrows or widens once, in one direction.

The card tells the slot whether it wants its column through `reserved`:
switched on, room beside the chat (`roomy`), and something to show. It stays
reserved while the context panel covers it, so closing the panel goes straight
back to the card's column instead of to nothing first.

When the chat area also fits the context panel (`roomyBesidePanel`), the card
keeps its column beside the open panel (`besidePanel`). The slot then grows
to the panel plus the card's column, the card's host anchors to the slot's
start and the panel card is offset past it, so the card stays between the
chat and the panel. Opening the panel slides it in from the window's edge
while the card moves with the chat's edge; closing reverses that. The
answer is known while the panel is closed too, so the commit that opens it
already animates to the final width.

The card has the lowest priority in the row: it claims no room from the left
zone and never makes the session sidebar fold. A panel dragged wider stops
where the chat would drop under its own minimum next to the card, and the card
yields once the panel is released wider than it fits beside.

The overlay form stays inside the chat column in `ChatContainer`.

### Why the card docks beside the panel instead of floating over the chat

A pinned card that floats over the transcript while a side panel is open was
weighed against it. Floating covers the transcript it reports on and needs an
opaque surface over moving text plus a rule for narrow windows. Docking uses
room the window already has and adds no setting: where the room is missing,
the card yields exactly as it did before, and the header toggle still offers the
overlay.

## Visibility

`useWorkStatusVisibility` hides the panel when any of these hold:

- the user switched it off;
- the runtime is mobile. The phone shows the sections in its own tab, see
  below;
- the row cannot fit `WORK_STATUS_MIN_CHAT_WIDTH` of transcript alongside
  `WORK_STATUS_PANEL_WIDTH` of panel. Only the threshold decisions are state
  (`roomy`, `roomyBesidePanel`); the width itself is not, because it changes
  on every frame of a sidebar animation and storing it re-rendered the whole
  chat each frame;
- the right zone's context panel is open and the row cannot also fit that
  panel at its own width (`sideZoneWidth`: the zone's stored size, or the tree
  width for Files showing only its tree), or the panel is expanded. The panel
  is looked up for the directory the app is effectively on, through
  `useEffectiveDirectory` and `normalizeContextPanelDirectoryKey`, the same
  key the rail and the panel use. It is deliberately **not** the directory
  this panel reports about: a managed Chat reports about none, and that empty
  key answered "closed" for a context panel that was plainly open.

The panel's width comes from the store, never from the DOM: it is the user's
setting, so a resize or a surface switch moves the threshold and the last
area reading is re-decided before paint.

`ChatContainer` additionally suppresses it in expanded-input mode.

The card mounts only once a session has started. A new-session draft, or a
frame with no current session, mounts neither the card nor its overlay, and the
header offers no toggle: there is no session to report on. Full-page surfaces
also omit the header toggle while hiding the card. A managed Chat passes
no fallback directory to the panel, so an active project's branch cannot leak
into it, and the Project section stays absent.

### Why a new-session draft shows no work-status panel

The card reports a session, and a draft has none. The only rows it could fill
before the first message are the project's branch and the directory's MCP
servers, so a card in the draft showed counts that belong to the page rather
than to a session. The alternative, keeping the card in the draft for those
counts, is what made an empty page look like work was already under way.

`rowRef` is a **callback ref, not an object ref**. An object ref gives no signal
when the node attaches, so the measuring effect read `.current`, found nothing
whenever the row mounted after the effect first ran, and only recovered on the
next unrelated dependency change — in practice, opening and closing the context
panel. `useWorkStatusVisibility.test.ts` covers a row that attaches late.

### Why the chat area is measured, not the chat column

**The width test must observe something the panel cannot resize.** The chat
column's width is an *output* of the visibility decision: hiding the panel
widens the chat, which would re-satisfy a chat-width test and re-show the
panel, which narrows the chat again — an infinite oscillation.

It measures the **chat area** — the container holding the chat and the context
panel together, marked `data-chat-area` in `MainLayout`. Measuring the chat row
instead reported a width still catching up while the context panel animated
closed, so the panel reappeared only once that number crossed the threshold:
the chat widened and then narrowed again. The chat area does not move when the
context panel opens. `useWorkStatusVisibility.test.ts` pins both properties.

### Why the area is taken at the width the sidebar leaves it

The session sidebar does move the chat area, over its own animation. The
decision uses the measured width plus what the sidebar still has to travel
(`sidebarPendingWidth`), re-decided in the commit that toggles the sidebar, so
the answer is the settled one from the first frame. The alternative, the width
as measured, flipped the answer mid-animation: collapsing an expanded context
panel unfolds the sidebar, the card took its column beside the panel while the
area was still wide, and gave it back when the area crossed the threshold, so
the slot animated twice.

The context-panel check mirrors `ContextPanel`'s own derivation: `isOpen` alone
is not enough, because a panel with no resolvable active tab renders nothing
and therefore displaces nothing.

## On the phone

The phone has no card. Its workspace drawer opens on a Work status tab
(`apps/MobileStatusPane.tsx`), first by default, that renders the same
`WorkStatusSectionList` the card renders, for the session on screen.

- **Its own hidden list.** `mobileWorkStatusHiddenSections` is per device and
  starts with Subagents hidden; the order is the shared
  `workStatusSectionOrder`. `useWorkStatusHiddenSections` picks the list by
  `isMobile`, so the sections dialog edits whichever one is on screen.
- **Rows go where the phone can show them.** A row that opens something outside
  the drawer closes the drawer through `LeaveWorkStatusContext`; the desktop
  card provides none.
- **The phone's look, from the same primitives.** Under `WorkStatusTouchContext`
  (`touchContext.ts`) the primitives draw one toned card per section, rows at
  least 44px with a 20px icon column, label then value on the end, text from the
  typography scale so it follows the phone's text size.
- The sections dialog opens from a button in the drawer's tab row, shown while
  this tab is open, rather than over the first heading as on the card.
- Sections mount only while the tab is on screen, so a closed drawer holds no
  subscriptions.

### Why a separate hidden list and not the shared one

Subagents are off on the phone unless the user turns them on, while on desktop
every section is on. One shared list could not hold both defaults, and a phone
and a laptop are set up apart anyway, as the drawer's tabs already are.

## Data sources

Everything except MCP status is read from already-warm caches. The panel adds
no aggregated endpoint; its direct reads are `mcp.status` (feeding the MCP jump
rows), `session.contextBreakdown` (fetched once per panel and shared with the
session and Skills sections), and the already-existing context breakdown hook.
The `mcp` card shares `useMcpSettings` for live status; it no longer renders
toggles or folds disabled servers, and each server row opens its detail in the
global or project MCP settings page.

| Block | Source | Notes |
|---|---|---|
| Context + cost | `contextUsage.ts` over `useSessionMessages`; cost via `useSubagentCostRollup` (own cost + every descendant subagent, recursively, subsessions excluded) | see below — the store getters cannot serve this |
| 缓存命中 | 轮次累计来自轮次统计的逐步汇总；最近回复运行中由 `computeLastReplyCacheHit` over `useSessionMessagesSelector` 读取，空闲时从 `useSessionMessageRecords` 的可见记录计算 | 最近指生成当前上下文的那次回复，本轮指这一轮所有步骤累计；空闲时两者使用同一份按回退点裁剪后的记录 |
| Branch, ahead/behind, attention | `useGitStore` directory state through `useNestedGitDirectory` | warmed via `runBackgroundNetworkTask(ensureStatus)` and refreshed from Git mutation hints |
| Changed files | `useGitStore` status `files` + `diffStats` | working tree, not session-authored edits |
| Project label | `resolveProjectForSessionDirectory` over the project list | worktree-aware resolution |
| Session breakdown & compaction | `session.contextBreakdown` via `useSessionContextBreakdown` in `WorkStatusSectionList` (one request shared by the session and Skills sections), `usePiSettingsStore`, `compactSession` | refetches on scope, idle transition, message count, model, MCP/catalog updates, or reconnect; never per stream chunk |
| Skills | `useLoadedSkills` for full-body loads (`loadedSkills.ts`) and the shared `session.contextBreakdown` result for injected descriptions and token totals | manual-only skills and out-of-catalog reads can load bodies without belonging to the injected set, so the two counts are shown side by side rather than as a ratio |
| 会话图片画廊 | `sessionImages.ts` 经 `useSessionMessagesSelector`（`watchParts: true` + `isSameSessionImageList`）倒序扫描已加载消息部件 | 不依赖额外后端接口；`partImageCache` 按部件数组引用缓存；Pi 图片经 `fetchPiImageBlob`、本地 Markdown 图片经 `loadMessageImageBlob`，缩略图经 `useStripVisibility` + `runBackgroundNetworkTask` + `useThumbnailBitmap` 按视口解码 |
| Subagents | child sessions from `useAllLiveSessions` (`parentID`, `kind !== 'subsession'`) + `useAllSessionStatuses`; per-row cost from `useSubagentCostRollup`'s `perChildCost` (each child's own subtree total, so nested subagent-of-subagent cost rolls up under its immediate parent row); all of it in `useSubagentRows`, shared with the Subagents panel | |
| Subagent activity and context | the child's own messages and parts in the directory store (`subagentActivity.ts`, `SubagentLive.tsx`), one leaf subscription per row | see *What a subagent is doing* below |
| Subagent report | the newest `<subagent>` report in the parent: a report message for a background run, the call's own result for a foreground one (`useSubagentReports`) | recomputed when the parent's message list changes (per message, never per streamed part), with each message's and each part array's reports cached; nothing is read while the session has no subagents |
| Subagent blockers | directory `permission` / `form` maps | one subscription covers every child |
| Background commands and images | `useBackgroundShellsStore` and `useBackgroundImagesStore` through `sessionsInTree` | stops go through `stopBackgroundCommands` for `background_command` shells and `stopBackgroundShells` for legacy ones |
| 轮次统计 | 运行中由 `useSessionMessagesSelector` 读取 `telemetry.ts` 和最近回复缓存，空闲后统计与最近回复缓存都改用 `useSessionMessageRecords` | 运行中只订阅消息列表，不监听流式部件增量；空闲时按回退点裁剪后的可见记录计算缓存值；已结束步骤的部件按 id 从真实状态读取并在步骤边界或结算时刷新 |
| Pinned messages | `getContextObligatoryMessages` + `state.part`, else one `getSessionMessage` read | see below |
| Session todos | `useSessionTodosStore` through `session.todosGet` and the `session.todosChanged` push | see *The Tasks section* |

### 为什么子智能体费用汇总使用按根节点引用计数的共享快照池

`WorkStatusSessionSection`、`ContextRailUsage` 与 `useSubagentRows` 同时展示同一个根会话的费用汇总或子行费用。各自订阅全量会话列表并调用 `computeRollup` 时，任何无关会话更新都会触发 3 次全量子树扫描与 `Map` 构建。`useSubagentCostRollup` 改为按 `(childStores, rootSessionId)` 维护引用计数的 `useSyncExternalStore` 快照池：先用仅关注根节点与当前子树节点的轻量检查跳过无关更新，只在子树成员、父子关系、类型或费用变化时重算一次并共享同一快照引用，最后一个订阅者卸载时立即退订并删除池条目。

### The Tasks section

The section keeps one observed scope per session and directory. `observe`
starts the first read and attaches the push, deletion and connection
subscriptions; unmounting or moving to another session releases the scope, so a
late read or a push for the old scope cannot revive it.

The panel is read-only. It shows the list the model last sent through
`TodoWrite`, in submission order, and defaults to expanded whenever the
session has items (capped with `ScrollableOverlay` so long plans do not push
other sections off-screen). A row in progress shows its `activeForm`, its
tooltip shows the matching `content`, and it carries `aria-current="step"`.
The header carries the completed count over the total, and a completed row is
struck through. The collapsed body names the item in progress. No meter, add
field, remove control, group heading or summary is rendered.

进行中的任务行只用信息色圆点图标和前景色正文（`text-foreground`）与灰色的待办项、删除线已完成项区分，不再铺底色或画左侧竖线。这样可以和同面板里的运行中子智能体以及消息流里的任务列表保持一致，避免在无边框、透明底的右侧面板中，因为圆角和 2px 内阴影竖线叠加出现突兀的半边框感。行高和字重保持不变，防止截断后的文字在列表切换时抖动重排。

Every push enters one merge: only a higher revision replaces the snapshot, and
an equal or lower one is dropped. Reads are sequenced per scope. A server
restart resets its revisions to 0, so the store tracks a connection generation.
A scope first loaded or read again in a newer generation is read
authoritatively, and a push that arrives for such a scope replaces the snapshot
without comparing revisions. That keeps a push from the restarted server while
the page still holds a higher revision. Once a scope has an authoritative
snapshot for the current generation, the normal revision comparison applies, so
a slow read cannot roll a newer push back. A `session.deleted` push drops the
scope, its entry and its pending sequence in one step.

Presence is reported while the list has items or the load failed. 自动重试仍失败的读取会展示原因和一个再次读取的重试按钮。

会话尚未在宿主创建时，本区块不读取待办。草稿发送先以客户端生成的 id 进入界面，宿主此时还不知道这个会话，首次读取因此得到“未知会话”，而面板会把这条错误保留整个会话。草稿发送报告 `sessionCreated: false` 期间，区块不持有 scope、不发请求；该标记变为 true 时才挂载读取。仍以 `SESSION_NOT_FOUND` 失败的读取（创建比标记更慢，或会话重开时 transcript 尚未可见）在 500ms 和 1500ms 后各重试一次，期间保持加载态，第三次失败才展示错误。

### 后台命令区块（Background commands）

命令按启动时间排序，每行显示命令、启动时刻、来源、已运行时长和停止按钮。子智能体有标题时一并显示，便于区分命令文本相同的实例。图片任务排在命令之后，显示文件名和生成时长。至少有 2 条命令时才显示“全部停止”，折叠后停止范围不变，图片任务不参与停止。

#### 为什么独立子会话单独管理后台命令

用户可以在独立子会话中继续工作。仅按父会话编号查找会把它的服务标成子智能体任务，收起区块后一次点击就会误停。面板与子智能体列表共用身份判断，命令列表和批量停止使用同一份结果。

面板与消息卡片共享停止进度，请求期间显示“正在停止”。多条命令中只有一部分停止成功时，成功的行随资源更新消失，保留失败的行供重试。旧 `shell` 仍按会话和目录停止。

#### 为什么后台命令放在面板而不是输入框上方

输入框上方那条把运行中的命令挤在用户正在打字的地方，一条命令占一行，多条时折叠成“后台命令： N”。面板本来就汇总会话正在发生的事，任务、子智能体和轮次统计都在这里，命令放进去以后 composer 顶部只剩与会话状态直接相关的行。代价是面板不在场的位置没有汇总入口：面板关掉、聊天区放不下面板，或者会话被固定到侧边列（固定列不挂载面板）。这些位置仍可在消息流里每条命令的卡片上停止和看输出。

#### 为什么标题固定为“后台命令”

旧条在只有图片任务时把标签换成“后台工作”。区块标题是用户在面板里找区块的锚点，区块设置对话框里的开关叫“后台命令”，两处叫法要一致。图片行自带“生成图片”前缀，区块不需要改名。

### Subagent rows

Subagent status uses a leading icon: blue for busy/retrying, green for idle, and
a neutral clock while status is unknown. A successful status snapshot available
to the panel also establishes idle for omitted children, skipping sessions whose
status was invalidated. The snapshot comes from the active host's list of
running sessions (`getActiveSessionStatuses`). It covers children in every
worktree, including one that moved via `session_move`. The global status store
fills the gap for children the snapshot does not cover: a child it holds as busy
runs, and one it saw settle is idle (or failed). Permission requests and
questions take precedence with a warning icon and text.

Rows are ordered newest first by creation time, never by last activity, which
reshuffled them on every step and moved them under the pointer. Rows group by
state first: blockers, then running, then unknown status, then finished (done
or failed, with no pending blocker). Creation order holds within each group, so
a fully finished list reads as it did at launch.

Each row has a second line. The first line keeps only the status icon and the
title (plus a warning blocker label when the child needs permission or asked a
question) so long titles are not squeezed. On the second line, the left side
shows the identity metadata (omitting the redundant completed label for Pi
subagents while keeping full status and model metadata in the tooltip) and the
right side shows compact elapsed duration (`formatCompactElapsed`, matching
turn telemetry such as `7m 46s`), tokens, and cost joined by middle dots. For a
working subagent, the leading text on the second line shows retry or silence
alerts when applicable; the report stays in the tooltip and Subagents panel.
The one-second ticker remains isolated inside the duration leaf component
(`PiSubagentStats` for Pi subagents, `RunningDuration` for child sessions) so
other rows do not redraw each second. The heading's button opens the Subagents
panel (`components/chat/subagents`) where a context panel exists; on the phone
it is absent.

### Why work-status durations use compact units instead of localized words

轮次统计把耗时显示为 `14m 22s`，平均首次输出显示为 `8.3s`。
Subagent rows and live activity notices sit right beside it, so keeping
localized words such as `7分46秒` mixed two formats inside one narrow card and
squeezed the line. Work-status therefore formats elapsed time through
`formatCompactElapsed` (`7m 46s`), while the sidebar, message stream, and
Subagents panel keep `formatSessionActivityDuration`.

A child session counts as a subagent when it has a `parentID` and no
`kind: 'subsession'` (`isSubagentChildSession`). That keeps the agent worker
sessions (`operator-child` metadata) in this section, which are subagents the
agent ran without a visible session of their own.

### Why a subsession is not a subagent row

A subsession is a session the user can open and talk to, started through
`start_session` or `hand_off_to_session`. It already groups under its parent in
the sidebar, so listing it here as well showed the same work twice under a
different name, and its row carried the parent's agent and model instead of a
role. The parent's cost total leaves it out for the same reason: the subsession
spends its own budget, and the sidebar shows it under the parent.

### What a subagent is doing

The host streams a child session's steps and parts into its directory's store,
whether or not anyone opened the child's chat. That is the parent's store until
the child moves to another worktree, so the row reads the child's own directory,
never the panel's. It skips plumbing messages (a report from a nested subagent,
a system notice) to find the step in progress (`getLastConversationMessage`), so
a report landing during a long command does not turn the command into silence.
The row reads (`readSubagentActivity`): a running or pending tool call with its
argument and, after 10 seconds, its own time; reasoning or text still streaming;
a retry with its countdown; or, when nothing streams and no tool runs, a wait
since the last progress, shown as the last tool call until it passes 90 seconds
(`SUBAGENT_SILENCE_MS`) and then as silence in yellow. A long command is a
running tool, so it never reads as silence. A child that started before the
window shows only what arrived since: enough for "what now", never a step count.

Each row subscribes on its own, with a selector that returns the activity as a
string. Text streaming into a part changes nothing the row shows, so it
re-renders nothing; the one-second clock ticks only the line itself.

#### Why reports follow the parent's message list and not the store

A store selector runs on every flush of the directory, streamed parts of any
session included. Collecting reports there walked the whole parent history per
flush, so the hook subscribes to the parent's message list instead, whose
identity changes once per message: a background report is a message, and a
foreground call's step completes as a message update after its result.

#### Why the activity selector remembers its inputs

The row's selector also runs on every flush. It returns the last answer while
the child's message list, the parts of its newest step and its status are the
same objects, and a tool call's label is cached per part object, so a large
patch or script is described once, not once per flush. In the section the
selector keeps only what can raise an alert (`subagentAlertInputs`: a retry, or
a wait with its start), so a new tool call re-renders nothing and the
one-second clock runs only while a row waits or retries.

#### Why the activity leads the second line

The agent and model came first in the design, and a real model name ("general ·
DeepSeek V4.1 Flash 1017") left no room for the call, which is the part that
changes. So the activity leads and the identity truncates first.

#### 为什么常驻工作状态卡的子智能体行改为就地展开

早先点击汇总行会直接跳去工具首页，用户只想确认是哪一个子智能体在运行或卡在审批时，也被迫打断当前聊天并切换右侧面板。现在汇总行和任务计划行保持同一交互模型：折叠态下只要有待审批或运行中的子智能体就露最多 2 行预览，点击汇总行就地展开完整明细（每行可直接打开对应详情标签），桌面端在明细底部保留“在工具首页查看全部”入口。

### 轮次统计（Turn stats）

该区块默认折叠，标题摘要始终按 `回答速度 · 已用时间` 拼接可用项；上一轮前面加“上一轮”，运行中尚无已完成步骤时以“生成中”占据速度位置。展开后使用无图标两列，按固定顺序展示可用数据：回答速度、整个请求、已用时间、模型耗时、工具耗时、平均首次输出、步骤、Token、缓存命中。缓存命中同一行显示最近一次回复和本轮累计两个带范围前缀的值，任一缺失时只显示存在的一项。无可靠数据的行直接隐藏，任一项保留真实零值。悬停或聚焦提供计时范围、样本数、精确数值和估算来源说明。费用因投影固定为零而隐藏；历史记录缺少独立正文首字时间，因此不展示平均首字延迟。

会话处于 `busy` 或 `retry` 时计算本轮已完成步骤的统计；进行中的步骤不估算 token，也不读取其部件。已用时间取自共享活动起点的叶子秒钟组件，没有可靠起点时省略。会话权威空闲且存在前置用户消息及完整助手步骤时按最后回复结算整轮统计，已用时间改用用户消息到最后回复完成的时间差；末尾只有未回复用户消息时保留上一完整轮次并标注“上一轮”。

### 为什么只使用 Pi 的 output 总量

Pi 1.11 的 `usage.output` 已包含正文、工具调用和推理，`reasoning` 是其中的明细。旧实现把两者相加，真实会话输出 33,073 个 token 时被统计为 47,775，速度虚高约 44.5%。统计只取一次 `output`；缺少推理明细时仍可用合法输出总数，显式推理为负数、非有限数或超过输出总数时，视为损坏 token 数据并隐藏速度，独立计时仍保留。

### 为什么计时回退只作用于单步

服务商可能隐藏部分推理，此时只扣首次输出等待会把隐藏推理的时间当成解码时间，使速度异常偏高。OpenCode 的做法能识别正常流式、推理文本长度不足和集中返回的异常步骤；对无法确认首次输出、生成窗口非正、隐藏推理或单步超过 3,000 tok/s 的步骤，仅该步改用完整模型耗时，其余步骤继续正常扣除。早先任一步骤缺 TTFT 就整轮回退，会把正常步骤也拖回完整耗时，已移除。最终速率超过 5,000 tok/s 仍视为损坏窗口并隐藏。

### 为什么工具耗时使用上报时长并可能隐藏

Pi 并行执行完一批工具后会把结果记录一起写入，历史记录中的结果时间戳彼此相同，但每个结果保留实测 `durationMs`。只用时间戳相减会把并行工具误判为重叠，只用时长相加又会高估并行时间，因此同批仅靠实测时长时给出“最大单次到总和”的区间；按展示精度上下界格式化结果相同才显示，并说明是估算。旧记录或没有实测时长的可信区间仍合并重叠区间；旧记录若没有独立的模型响应结束戳，才用可信工具区间从模型耗时中扣除。工具缺测、仍在运行或同批混用两套时钟时隐藏工具行，不拿总耗时倒推。

### 为什么运行中订阅消息列表而不是消息记录

消息记录带有每个步骤的部件数组，流式期间每个文字分片都会替换一次，按记录订阅会让卡片跟着分片重算重绘。运行中因此订阅消息列表引用且保持 `watchParts` 关闭，只在步骤边界重新计算，并仅对已结束的模型响应按 id 读取 `state.part`；进行中的步骤不读取部件。工具结果只更新部件时不会立即通知，下一条消息边界或空闲结算时读取最新值。耗时放在只订阅共享秒钟的叶子组件，避免每秒重绘整个统计区；没有可靠起点时省略时长，避免用浏览器时钟减远端创建时间。

### Context usage has its own computation, on purpose

The header's readout cannot serve this panel, and the panel once failed in two
ways by sharing the header's old `useSessionUIStore.getContextUsage` getter:

1. The header reads the current session's messages with **no directory**,
   resolving to the *current* directory's child store. A session held by
   another directory — a worktree, or the moment after a directory switch —
   reads as "no messages", and the readout vanished while the header still
   showed a value.
2. The getter was **imperative**, as is `useConfigStore.getCurrentModel`.
   Selecting one yields a reference that never changes, so calling it during
   render subscribes to nothing; the readout went stale across session switches.
   The header now reads through `useSessionMessagesSelector`, which subscribes.

`contextUsage.ts` therefore computes the same quantity from messages the panel
has already subscribed to for a known session and directory, and the panel
subscribes to `currentProviderId` / `currentModelId` for the limits.
`contextUsage.test.ts` pins the arithmetic — notably that the *latest*
reporting assistant turn is the answer, not a sum across turns.

Which message is "latest" is decided by `findLatestContextFill` in
`stores/utils/tokenUtils.ts`, shared with the header, mobile metadata, context
sidebar and the context rail's ring icon (`layout/ContextRailUsage.tsx`, which
re-renders only when the reading changes and reads cost only while its tooltip
is open). A finished compaction's own record is not a reading: its tokens
describe the summarizing request, whose input is the pre-compaction history.
Until a later response reports tokens, the fill is `compacted` and every surface
shows a dash, never the older pre-compaction number. A compaction still running,
or one that failed, has not changed the window, so the previous reading stays.

When the model exposes no context limit, the percentage falls back to the
store's own default limit instead of disappearing.

There is no cost-only fallback row. A row labelled "Context" showing nothing but
a price is not a context reading; cost rides along with the percentage or waits
for it.

### 会话上下文拆解与流式渲染稳定性

“会话”区块与右侧 Context 面板共享 `useSessionContextBreakdown`，通过 `session.contextBreakdown` 获取窗口拆解与预留线比例。流式输出期间，钩子仅在会话切换、从忙碌回到空闲、空闲态消息数或模型变化、目录资源或 MCP 状态变更以及连接重连时重新请求，按增量文本分片刷新目录 store 不会触发 RPC；如果后台正在补充上下文而尚未产生新完成回复，前端用实测 `liveTotalTokens` 与上次拆解总量之差归入“上次统计后新增”段。

卡片的上下文摘要选择器仅在 `message[sessionId]` 引用变化且 `contextUsage`、`hasAssistant` 或 `hasRunningCompaction` 实质变化时触发重渲染，确保流式正文增量不引起工作状态卡频繁重绘。轮次统计区块在运行中用只订阅消息列表引用的 `useSessionMessagesSelector` 读取最近一次回复的缓存命中率，空闲时改为和本轮统计一样从 `useSessionMessageRecords` 的可见记录计算。两值同源，用户点了编辑回退但尚未重新发送时，最近值不会取到已被隐藏的回复。`useSessionContextBreakdown` 在 `WorkStatusSectionList` 只调用一次，再把结果分别传给会话区块与 Skills 分区（两个子区块仅在未收到外部 `breakdown` prop 时自行调用，例如独立测试或单独使用），避免同一面板重复请求。`loadedSkills.ts` 与 `useLoadedSkills` 同时服务工作状态卡的 Skills 分区与右侧 Context 面板。

### Why the cache row shows both the last reply and the turn total

上一版在“上下文”读数下面放了一行 `缓存 94.3%` 小字，展示生成当前上下文的那次回复的命中率；轮次统计底部又有一个无范围前缀的“缓存命中率 32.4%”，是整轮累计。同一个词、两个范围、数值差异很大，两处并排看着互相矛盾，小字也容易被当成上下文的脚注。现在会话区块只讲窗口占用和费用，剩余空间不再单独占行，仅在悬停提示与上下文面板中可见；缓存统一放在轮次统计里一行，用“最近”和“本轮”分别标明范围。最近值回答下一步会怎样复用当前缓存，本轮累计回答这一轮总体省了多少输入，两者回答不同问题，所以都保留。空闲时最近值与本轮值都从 `useSessionMessageRecords` 的可见记录计算；消息列表选择器在回退待发送期间不会按回退点裁剪，若最近值仍用它，用户点了编辑但未重发时两个值会来自不同的消息集合。整会话平均仍只在右侧上下文面板的概览里展示（`computeSessionTokenTotals`），它跨过多轮压缩，说明不了下一次请求；那里的 “Input” 包含整份提示，记录里的 `input` 只是未缓存部分。

### Pinned messages load only what they need

Pins are most useful on a long session — which is exactly when the pinned
message sits before the loaded part of the transcript. Session metadata keeps
the pin's id, time, role and owning `sessionID`. A child accepts only its own
explicitly owned pins. It accepts a legacy ownerless pin only when its message
was created strictly after the child; missing session ids and incomplete child
timestamps fail closed. Root sessions, including user forks, keep inherited pins.
A pin that is not loaded reads its one message from the host
(`piClient.getSessionMessage`) for the row's text. That read targets only the
displayed session and never walks to a parent, and the row keeps only a text
part whose session and message ids match the pin, so a parent's text cannot
supply the label. No session is materialised for it, a loaded pin costs nothing,
and a failed read leaves the placeholder until the section mounts again.

### Changed files come from git status, not the session

`Session.summary` looks like the obvious source and does not work. Session-level
totals can stay zero while the real content lives in message-level
`summary.diffs`, and the `session.diff` event is reset in the same place and
carries real content only on revert, so `state.session_diff` is not an aggregate
either.

That leaves two honest options: aggregate per-message `summary.diffs` across
every turn, or read git status. The panel reads git status — it is
authoritative, already cached per directory, costs nothing extra, and sits
directly under the branch row where working-tree state is what a reader
expects.

The consequence is a real semantic difference: this counts the working tree,
including edits the user made by hand and excluding session edits that are
already committed.

One exception: while the directory is a worktree whose creation has not
finished (`useWorktreeBootstrapPending`), the working tree transiently holds
bootstrap files that the initial git reset is about to remove. Those are not
changes on the branch, so the panel neither fetches status nor renders the
changed-files row until the bootstrap settles, then forces one status fetch so
the row reflects the reset tree rather than a mid-creation snapshot.

## 区块排序（Section order）

`WorkStatusSectionList` 按保存的顺序组合七个内置区块：**项目**（`repository`，关注提示、分支、领先/落后提交、子仓库与变更文件）、**会话**（`session`，上下文占用条、自动压缩预留与高水位压缩、费用）、**任务**（`tasks`）、**轮次统计**（`telemetry`，回答速度、整个请求、耗时、Token 与缓存命中）、**子智能体**（`subagents`）、**后台命令**（`backgroundCommands`，会话树里运行中的后台命令与图片任务）、**固定消息**（`pinned`）。默认把项目环境信息置顶、会话状态紧随其后，再依次放置任务、统计与实时进展；旧版持久化中的 `contextSources` 会在排序和隐藏清单清理时自动剔除。

当用户的 `workStatusSectionOrderExplicit` 为 `false`（未曾手动拖拽排序）时，`sanitizeWorkStatusSectionOrder(order, false)` 直接采用最新默认顺序，UI store 升级到 v36 时也会据此自动迁移旧缓存；只有用户在对话框中显式调整过顺序，才会保留自定义顺序并把缺失区块按默认顺序追加到末尾。

The sections dialog has drag handles for changing this order, including hidden
sections. A drop updates the panel immediately. `workStatusSectionOrder` is a
profile preference persisted through the settings registry and the local UI
store. Missing or empty order uses the default; duplicate and obsolete ids are
discarded, and newly introduced sections append in default order. Visibility
changes never alter positions.

The overlay's outside-click and Escape dismissal pauses while this dialog is
open, since the dialog is portalled outside the panel. Menus the panel opens
carry `data-work-status-popup` for the same reason: a dropdown's items render in
a body portal, so an unmarked press on one reads as an outside click and closes
the card before the item's action runs. A menu added to the panel later has to
carry the marker too.

The first rendered section heading reserves space on its right for the panel's
settings button. The scroller selects the first actual section DOM node, so
hidden and empty sections do not claim that space. Both heading variants expose
`data-work-status-heading`; only the heading is inset, leaving body rows at full
width. Heading summaries truncate within a bounded share of the available width
so project names and section summaries cannot push actions under settings.

## Switching it off

A persisted preference (`workStatusPanelEnabled`) drives a header toggle
(`HeaderWorkStatusToggle`), and a dialog behind the equalizer icon switches
individual sections off. Settings intentionally does not expose a toggle for
`workStatusPanelEnabled`. When the row cannot fit the card, clicking the header
toggle opens or closes the overlay, enabling the preference first if it was off
so one click shows the overlay. The toggle is not rendered on a new-session
draft or full-page surfaces; the preference keeps its value and the toggle
returns with the next session. Hidden
sections are stored rather than visible ones. Every section, including Turn
stats, is enabled by default. UI-store v21 migration and server-list hydration
remove the old automatic telemetry hiding unless `workStatusHiddenSectionsExplicit`
records a user-chosen list. Explicit hiding and other hidden sections survive.
The marker and list travel together through autosave, sanitization, and server
settings; an empty list enables everything. Complete settings snapshots own this
preference; unrelated partial save echoes leave it unchanged.

`workStatusPanelVisible` is separate and transient: the switch can be on while
layout still refuses the panel. The header's project/branch line and the git
rail read it to drop the readouts the panel already carries, and it is deliberately not persisted —
it describes the current frame, not a preference.

## Appearing and disappearing

The card keeps its width and only fades, on the slot's duration and curve
(`LAYOUT_ANIMATION_MS` and `LAYOUT_ANIMATION_EASING` through `useLayoutAnimationMs`; zero when the `layoutAnimations` setting is off); the slot animates the width. It stays
mounted wherever it could ever show, so the fade has something to animate;
its content is dropped once the fade finishes. A card whose sections all
reported nothing gives its column back. When it is shown again the presence
count starts optimistic, as on first mount, so the column is not given back
for the frames before the sections report.

An empty card is a border around a settings icon, which reads as a fault. Each
section decides for itself that it has nothing to say, so they report through
`presenceContext.ts` and the panel collapses when none rendered. Deriving that
at the panel level would mean duplicating every data source the sections read.

There is one deliberate exception: when the user hides every section, the card
stays visible with a localized empty state and section controls. Collapsing that
state would also hide the only recovery path. A panel with enabled sections but
no data still follows the presence reports and collapses as before.

The scroll offset resets on session change: restoring one session's offset into
another's shorter panel lands somewhere arbitrary.

The Subagents section defaults to collapsed and stays collapsed when subagents
appear, leaving the user's manual toggle in charge. While collapsed, any child
rows waiting on a permission or question remain visible below the heading so
blockers are never hidden. When one or more subagents are running or queued, the
heading summary renders a subagent mark (`robot-2` by default, or `ProgressGlyph` when `animatedActivityIndicators` is enabled) beside `busy/total` with an accessible
running count label (`chat.workStatus.subagent.runningProgress`) to distinguish
it from the Tasks section's `done/total` completion count.

Its expanded list is capped at eight two-line rows and scrolls independently,
so a session with many subagents does not crowd every section below it out of
the panel.

### Why desktop headings show category icons

当前桌面端工作状态卡已收敛为 11 项同级单层摘要（`WorkStatusFlatRows`），行尾右箭头统一使用 `arrow-right-s` 且不加 `rtl:-scale-x-100`，因为 `Icon` 已通过 `data-directional` 自动镜像方向图标；常规次要图标与箭头使用全强度 `text-muted-foreground`。

## Persisted panel state

滚动偏移（`workStatusScrollTop`）以及用户排序与隐藏清单（`workStatusSectionOrder`、`workStatusHiddenSections`）持久化在 `useUIStore`；旧版 `workStatusExpandedSections` 已移除并在 v43 迁移中清理。

The card is unmounted while no session has started, so nothing inside it can
reset these values on the way out. `useWorkStatusPlacement` clears the overlay
open flag and the stored scroll offset once no session has started, which is
the reset the card used to perform from its own `sessionId` effect.

The scroll offset is restored in the scroller's callback ref, at the moment it
attaches, and read through `useUIStore.getState()` rather than a subscription —
subscribing would fight the user mid-scroll. Writes are coalesced to one per
animation frame.

## Card layout, folding, and toggle shortcut

桌面端整个工作状态面板合并成唯一一张 `.tr-tile.tr-work-status-card` 卡片直接渲染在聊天背景上，列本身不再带底色或侧边框，内部各区块不再各自描边。卡片顶部第一行是标题行（`data-work-status-header`）：左侧显示“工作状态”，右侧是打开分区设置的图标按钮；它与内容行共用 `h-7` 行高和 `px-1.5` 左右内边距，随卡片一起在滚动容器内滚动。分区按三个语义大类归组：`context`（项目、会话与图片）、`execution`（任务、子智能体、后台命令、固定消息）、`info`（轮次统计、Skills、MCP）；相邻可见区块之间只用 `0.25rem` 顶部留白区分，不画分割线，空区块不渲染因而不会产生多余留白。当“项目”与“会话”在排序中相邻且均可见时，两者合并进同一个无标题头的区块。面板高度通过外层 `WorkStatusPanelCard` 上的 `useSettledHeightMorphRef(settleKey)` 仅在用户交互后或内容稳定 1500 ms 后才做高度缓动，折叠展开的新行使用 `.tr-status-reveal` 做可合成的透明度过渡。移动端（`WorkStatusTouchContext`）保持既有分组卡片与间距不变。

- **MCP 默认隐藏且点击直达详情。** `workStatusHiddenSections` 默认包含 `'mcp'`（`v41` 迁移仅对 `workStatusHiddenSectionsExplicit !== true` 的旧配置补上 `'mcp'`，不覆盖用户主动保留的设置）。开启后 MCP 分区去掉开关按钮和禁用折叠，展开即可查看每个服务器的状态圆点、名称与来源（全局或项目）；点击某一项通过 `useMcpPendingSelectionStore` 写入待选目标，并分别跳到全局 MCP 设置或当前项目（含 worktree 归属到项目根目录）的 MCP 能力页自动打开该服务器详情。
- **Skills 无灰底平铺展开。** 新增 `skills` 分区，默认折叠，复用上下文拆解接口的 `breakdown.skills`（已排除 `disableModelInvocation` 手动技能）与 `useLoadedSkills`（覆盖命令展开、读取 `SKILL.md`、工具调用与附加技能）。标题行并列显示 `{loaded} 已用 · {injected} 注入`（不画比例条或 `loaded/injected`，避免把手动技能或目录外读取误算成注入集合的子集）；展开后不使用灰底或额外小标题，直接列出已加载技能名与触发方式，底部一行安静展示常驻描述 token 与可点击的全局/项目计数入口（内置数收进提示气泡）。
- 桌面端“会话”区块在上下文主行下方只显示费用小字，不再显示剩余空间或缓存读数；缓存命中统一放在“轮次统计”的 `缓存命中` 行，同一行显示最近一次回复和本轮累计两个带范围的值，悬停展示两段说明。
- 子智能体列表将进行中与阻塞行始终置于顶部并保持可见，仅在已完成行超出 2 条且至少会隐藏 2 条时折叠其余已完成项（虚拟列表仅作用于可见集合）。待办列表超过 5 条、固定消息超过 3 条时使用 `WorkStatusRowFold` 折叠。折叠行箭头在收起时向下（`arrow-down-s`），展开后向上（`arrow-up-s`），与行移动方向一致。
- `HeaderWorkStatusToggle` 通过 `useWorkStatusToggle` 与可配置的 `toggle_work_status` 快捷键（默认 `mod+alt+b`）共享同一切换逻辑，在提示气泡中展示当前绑定；窄视口下即使面板此前关闭，首次触发也会直接启用并打开浮层。

### Why the panel title sits inside the card

工作状态标题和打开分区设置的图标按钮作为卡片顶部第一行渲染在 `.tr-work-status-card` 内，不再使用独立标题栏和通栏分割线。独立标题栏的底部分割线比左右各缩进 8px 的卡片更宽，标题与卡片行文字、按钮与卡片右缘也各自错开；放进卡片后标题与行图标左缘对齐，设置按钮右缘与行尾箭头对齐，只保留卡片自身的一圈描边。

### Why sections rely on spacing and not dividers

按 `sectionOrder` 静态计算分割线位置会在某一类目里的区块全部返回 `null` 时留下连续两条细线或悬空线，而靠 JS 汇总 presence 又会多一轮 effect 闪烁。现在桌面端分类之间只留 `0.25rem` 留白，不画分割线；每个桌面端 `<section>` 仍带 `data-work-status-category`，由相邻兄弟选择器只给可见区块加间距，空区块不渲染，天然兼容用户在「管理分区」中任意拖动排序。

### Why pending MCP selection validates the status snapshot directory

`useMcpSettings` 在切换 `directory` 后异步清空旧的 `status`，如果从工作状态栏跳到另一个项目的 MCP 能力页时立刻拿旧快照比对并清空 pending 目标，会丢失自动打开详情的请求。`useMcpPendingSelection` 先核对 `status.directory` 与当前页目录一致（全局页为 `null`）后再匹配；一旦本页数据到位但不匹配 pending 或加载失败（`status === null` 且 `loading === false`）就清掉 pending，避免残留目标在之后某次打开 MCP 页时误触发详情。若项目级服务器所属目录没有对应已注册项目，`openMcpServerSettings` 不写入 pending，只打开项目 MCP 能力页。

## Not implemented yet

- Test/build/dev-server status and LSP diagnostics — a separate track.

## 11 项单层摘要与卡内原地展开

工作状态卡（`WorkStatusFlatRows`、`WorkStatusInlineDetails`）保留 `WORK_STATUS_ITEM_IDS` 定义的 11 个同级可排序摘要行（`project`、`branch`、`diff`、`context`、`cost`、`images`、`stats`、`plan`、`agents`、`jobs`、`pins`），并将原居中明细弹窗改为卡内原地展开。

- **展示与点击路由**：`project` 只读无箭头（桌面端保留与箭头同宽的空尾槽对齐数值列）；`branch` 显示分支名及领先/落后提交数（`↑/↓` 退回 `text-xs font-normal text-muted-foreground`），与 `diff` 一并打开右侧更改（移动端通过 `useMobileAppActions` 打开更改页）；`context` 显示占用率与降噪后的 `已用 / 上限`（行下方渲染 3px 极细单色进度条，有自动压缩预留时叠加竖虚线阈值刻度并带悬停余量提示；占用 `>= 80%` 在细条下方露出自动压缩余量与压缩按钮）并打开上下文概览；`agents` 在子智能体出现权限或提问阻塞时以警告色高亮图标与计数并打开右侧子智能体；`jobs` 打开右侧后台任务列表；桌面端非状态行的右箭头与展开箭头静止态通过 `opacity-0` 隐去（保留占位宽避免悬停晃动），悬停或键盘聚焦行时显现，已展开项保持 `opacity-80`，移动端箭头常驻；移动端下无对应抽屉页签的 `context`、`agents`、`jobs` 保持只读且隐藏右箭头。`cost`、`images`、`stats`、`plan`、`pins` 行尾使用可旋转的 `arrow-down-s`（沿用 `--tr-motion-layout` 弹簧）指示原地展开：
  - `cost` 展开主会话、子智能体及逐项子智能体费用。
  - `images` 默认收起并在切换会话时自动收起，展开后以 3 列（移动端 `sm:grid-cols-4`）限高滚动网格懒解码缩略图，左缘竖线对齐图标中心，右侧贴合行尾留白，点击单图打开 `ToolOutputDialog` 灯箱画廊，右键保留“跳回消息”。
  - `stats` 收起态同时展示生成速率与耗时（例如 `~52 tok/s · 2m 27s`；生成中尚无已完成步骤时显示 `生成中 · 耗时`，无速率时退回耗时或缓存命中率）；若取到上一轮数据，行尾不拼前缀以免挤压 300px 窄栏，改在悬停提示与展开区首行标明“上一轮”。展开后顶部在有 2 个及以上有效耗时分段时渲染 4px 耗时切分条与图例（模型 / 等待 / 工具 / 间隔，使用 `--chart-1`/`--chart-3`/`--chart-2` 令牌），下方展示速度、耗时、首字延迟、步骤数、Token 与缓存命中；最近与本轮两项缓存命中率同时存在时在右列纵向两行展示且降噪字重，避免窄栏贴脸挤压。
  - `plan` 默认展开，最多先显示 5 条，超出时提供“再显示 N 项”/“收起”；`pending` 使用中性空心圆 `circle`（避免时钟图标引起定时/超时误读），展开列表取消外层竖线，改用与父行 `list-check-2` 图标共轴（12.5px 中心线）的垂直导轨线串联步骤；收起后若存在进行中步骤，在行下方保留 1 行共用同一图标轴线与顶部短竖线的预览；加载失败时在展开区内提供重试，含项目文件路径的步骤可点击打开文件标签。
  - `pins` 展开预览列表，点击文本跳回原消息，行尾取消固定按钮在桌面端静止隐藏、悬停或聚焦显影，移动端常驻。
- **动态组间留白与对齐**：`design-system.css` 移除遗留的 `[data-work-status-category]` 间距规则；`WorkStatusFlatRows` 按 `repo` / `session` / `work` 分组在过滤空项后的实际渲染顺序处仅于组切换时加 `mt-1.5`（首项无顶部留白），避免拖拽重排后错位。展开明细 `InlineDetailGroup` 桌面端使用 `ms-3 border-s ps-3.5`（文字左缘对齐父行标题 27px），指标类（`cost`/`stats`）加 `me-[26px]` 使右列数值与父行摘要严格同轴，`images` 和 `pins` 使用 `me-1.5` 充分利用行宽。`.tr-status-reveal` 入场使用 `--tr-motion-layout` 的 `opacity + translateY(-3px)` 合成过渡并在 `prefers-reduced-motion` 下关闭。
- **按需请求与异常提醒**：`WorkStatusPanel` 仅在 `contentMounted` 为真时挂载 `WorkStatusMcpAlert` 订阅 `mcp.status`，并在服务处于 `failed` 或 `needs-auth` 时展示单/复数提醒条直达 MCP 设置；常规已连接 MCP 与 Skills 留在上下文页。`WorkStatusFlatRows` 按 `isVisible(...)` 跳过隐藏项的图片扫描、`session.todosGet` 与固定消息拉取。`WorkStatusSectionsDialog` 使用 `CSS.Translate` 与双传感器支持拖拽排序、上下移动按钮、`ArrowUp`/`ArrowDown` 键盘调序及一键恢复默认。
- **状态清理**：旧版 `WorkStatusSessionSection`、`WorkStatusSectionList`、`WorkStatusImages`、`ContextRailUsage`、`WorkStatusDetailDialogs` 与持久化的 `workStatusExpandedSections` 已移除，并在 v43 迁移中清理旧存档字段；旧 9 项自定义排序与隐藏清单由 `migrateWorkStatusItemsV43` 无损展开至 11 项。当前原地展开状态为组件本地状态，避免重新引入持久化迁移负担。

### Why 5 items expand inline while 5 route to the right panel

之前全部改为居中模态框会打断用户对照聊天消息扫视费用、轮次统计、待办计划与固定消息的连贯性。改回原地展开并保持 `branch`、`diff`、`context`、`agents`、`jobs` 跳右侧面板，用 `arrow-down-s` 与 `arrow-right-s` 区分两种去向，既保留 11 行扁平排序能力，又避免把大面积 diff、上下文拆解与任务日志塞进 300px 窄栏。

### Why collapsed turn stats omit the "Previous turn" prefix

300px 卡片的可用行宽刚好容下标签、`~52 tok/s · 2m 27s` 与箭头；若在行尾再拼“上一轮”，会把速率或耗时挤出可视区域。现在行尾优先保留速率与耗时两个数字，把“上一轮”放进悬停提示和展开区首行。
