# Work-status panel

A card rendered to the right of the transcript, in the right slot it shares
with the context panel. It reports the current session's context use, category
breakdown, MCP servers and tools, skills, instruction files, cost, turn
telemetry, its Git work, its subagents, its pinned messages and the session's
todo plan.

## Ownership

This module owns work-status readouts, section composition and the shared row
controls used by the desktop card and phone Status tab. Stores and sync modules
own data fetching and reconciliation; the layout's right slot owns column width.

## Invariants

- The Session section shows context fill, the used and maximum tokens, cost and
  the last reply's cache hit. Cost rides beside the context reading only when it
  is positive.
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
- “会话”区块（`WorkStatusSessionSection`）将上下文多段占用条、按分类拆解明细、缓存命中率以及四个可折叠下钻分组直接合并展示，不再单独设置“上下文来源”区块。拆解数据来自服务端只读 RPC `session.contextBreakdown`：按 token 从高到低排列活跃分类，占用条最多展示前 5 项，超出部分合并为“其他”，未进入本轮统计的新增占用计入“上次统计后新增”并从“剩余空间”扣减，延迟加载工具在明细末尾以破折号展示百分比而不计入占用条宽度。
- 分类标签中的“技能索引”“MCP 工具 / 服务说明 / 延迟 MCP 工具”“指令文件”带点状下划线：前两类直达对应设置页，存在指令文件时“指令文件”展开并滚动到“指令文件”下钻列表。四个下钻分组（`session.memoryFiles`、`session.skills`、`session.mcpTools`、`session.mcpServers`）桌面端把展开箭头放在行首图标位，移动端保持行尾箭头，展开态持久保存在 `workStatusExpandedSections`。其中“MCP 工具”按已加载优先、token 降序列出工具占用；“MCP 服务器”结合 `mcp.status` 按待鉴权、失败、连接中、已连接排序，存在待鉴权或失败服务器时默认展开，点击任一行打开 MCP 设置。
- “技能”分组默认当存在已加载技能时展开，从会话现有消息提取已加载技能（命令展开、`skill` 工具调用、附带技能及已完成 `SKILL.md` 读取，目录未收录或项目未授信时按 `.../skills/<name>/SKILL.md` 与 frontmatter 兜底识别），并匹配拆解返回的 frontmatter token 开销；展开列表使用 `ScrollableOverlay` 内滚。会话和目录均未知时，省略对应数量。
- A loaded skill row opens the skill's own file. A built-in or pathless skill
  opens the Skills settings page instead, because there is no project file to
  reveal.
- Worktree bootstrap transiently holds setup files that the initial reset
  removes, so changed files stay hidden until the bootstrap settles; the panel
  then forces one status fetch before showing the row.
- Repository readouts follow the Git tab's selected nested repository while the
  project label follows the directory the panel reports about.
- Turn stats read already-loaded records while the session is authoritatively
  idle. The newest turn needs a preceding user message and completed assistant
  steps; an unfinished turn keeps the previous turn's figures, labelled as the
  previous turn.
- Telemetry unions overlapping tool intervals before subtracting tool time, so
  parallel tools cannot subtract the same time twice. TTFT excludes creation
  stamps copied onto parts, because they are not observed first-output times.
  Positive waits below 50ms remain distinguishable from zero when formatting
  seconds.
- Either throughput rate above 5,000 tok/s is reported as unknown. No provider
  streams that fast, so the value means the measured window is broken.
- Subagent permission and question requests remain visible in the work-status
  section because the parent transcript has no representation of those child
  blockers.
- Subagent rows reuse `SessionActivityDuration` and its shared one-second
  ticker for the current turn's elapsed time. No timer is shown until the
  activity store has an observed start; blocked, settled, and collapsed rows do
  not mount a running counter.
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
  toggle, which closes the overlay itself. Otherwise a press can be swallowed or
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
the card yields exactly as it did before, and the header still offers the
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
header offers no toggle: there is no session to report on. A managed Chat passes
no fallback directory to the panel, so an active project's branch cannot leak
into it, and the Project section stays absent.

### Why a new-session draft shows no work-status panel

The card reports a session, and a draft has none. The only rows it could fill
before the first message are the project's branch and the directory's MCP
servers, so the toggle above the draft composer opened a card of counts that
belong to the page rather than to a session. The alternative, keeping the card
in the draft for those counts, is what made an empty page look like work was
already under way.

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
no aggregated endpoint; its one direct read, `mcp.status`, feeds a single count
and is shared with no other block.

| Block | Source | Notes |
|---|---|---|
| Context + cost | `contextUsage.ts` over `useSessionMessages`; cost via `useSubagentCostRollup` (own cost + every descendant subagent, recursively, subsessions excluded) | see below — the store getters cannot serve this |
| Cache hit | `computeLastReplyCacheHit` over `useSessionMessages` | the reply the context reading comes from |
| Branch, ahead/behind, attention | `useGitStore` directory state through `useNestedGitDirectory` | warmed via `runBackgroundNetworkTask(ensureStatus)` and refreshed from Git mutation hints |
| Changed files | `useGitStore` status `files` + `diffStats` | working tree, not session-authored edits |
| Project label | `resolveProjectForSessionDirectory` over the project list | worktree-aware resolution |
| Session breakdown & drill-down | `session.contextBreakdown` via `useSessionContextBreakdown`, `useMcpStatusSnapshot`, `piCatalog`, `useLoadedSkills` | refetches on scope, idle transition, message count, model, MCP/catalog updates, or reconnect; never per stream chunk |
| Subagents | child sessions from `useAllLiveSessions` (`parentID`, `kind !== 'subsession'`) + `useAllSessionStatuses`; per-row cost from `computeRollup`'s `perChildCost` (each child's own subtree total, so nested subagent-of-subagent cost rolls up under its immediate parent row); all of it in `useSubagentRows`, shared with the Subagents panel | |
| Subagent activity and context | the child's own messages and parts in the directory store (`subagentActivity.ts`, `SubagentLive.tsx`), one leaf subscription per row | see *What a subagent is doing* below |
| Subagent report | the newest `<subagent>` report in the parent: a report message for a background run, the call's own result for a foreground one (`useSubagentReports`) | recomputed when the parent's message list changes (per message, never per streamed part), with each message's and each part array's reports cached; nothing is read while the session has no subagents |
| Subagent blockers | directory `permission` / `form` maps | one subscription covers every child |
| Turn stats | `telemetry.ts` over `useSessionMessageRecords` | computed while authoritatively idle; active mounts read warm records once for the previous turn |
| Pinned messages | `getContextObligatoryMessages` + `state.part`, else one `getSessionMessage` read | see below |
| Session todos | `useSessionTodosStore` through `session.todosGet` and the `session.todosChanged` push | see *The Tasks section* |

### The Tasks section

The section keeps one observed scope per session and directory. `observe`
starts the first read and attaches the push, deletion and connection
subscriptions; unmounting or moving to another session releases the scope, so a
late read or a push for the old scope cannot revive it.

The panel is read-only. It shows the list the model last sent through
`TodoWrite`, in submission order. A row in progress shows its `activeForm`, its
tooltip shows the matching `content`, and it carries `aria-current="step"`.
The body opens with a meter filled by completed over total, the header repeats
that count, and a completed row is struck through. The collapsed body names the
item in progress. No add field, remove control, group heading or summary is
rendered.

The row in progress takes an info tint and a 2px info edge, so the step being
worked on reads apart from the completed rows at rest. It keeps the row height
and the text weight, because a heavier label would reflow the truncated line
while the list changes.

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

Presence is reported while the list has items or the load failed. A failed load
shows the reason and a retry that reads again.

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

Each row has a second line. A working subagent's is its agent and model, led
by a retry or by how long it has been silent when either holds (the current
tool call changes every few seconds, too fast to read in a row, so only the
Subagents panel shows it); a finished one's is how long it ran, then its agent and
model; any other row shows the agent and model. The figure that changes leads in
both, so long agent and model names truncate before it does. The report never
takes that line: who ran the work is what the row is scanned for, and the
report's first line sits in the tooltip, the whole report in the panel. The
value column adds the context fill while the subagent works or waits on the
user, muted until the header's warning band.

A Pi subagent row (`WorkStatusSubagentsSection`, listed above the child-session
rows) reads its role, status, model and thinking level on the second line and
keeps how long it has run in the value column before tokens and cost, blue
while it runs and muted once it settles. The one-second ticker lives in that
value alone (`PiSubagentValue`), so the rest of the row does not redraw.

Tokens in the value column are what the subagent spent on its own work: input,
output, reasoning and cache writes, from its session record. Cache reads are
left out, because each step re-reads the whole cached prompt. The heading's
button opens the Subagents panel (`components/chat/subagents`) where a context
panel exists; on the phone it is absent.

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

### Turn stats

The section starts folded: its rows took more height than the rest of the card,
and the header line carries two of the figures people scan, joined with ` · `,
folded and open alike. It reads already-loaded records without fetching history.
The newest turn needs a preceding user message and completed assistant steps. A
truncated or unfinished turn has no whole-turn result; later materialization can
supply it. A newest user message with no reply yet arrives while the session
still reports idle, so the section computes the turn before it instead and flags
it as the previous turn.

实时事件和历史记录共用同一个消息投影。Pi 给出的模型时长覆盖从请求开始到回复结束。工具调用步骤使用 `time.responseCompleted` 计算模型耗时，从工具结果合并下一次模型请求前的工具区间。轮次完成和历史合并继续使用 `time.completed`。旧记录缺少时长时，面板省略依赖该时间的统计。

Two rates answer different questions. Response speed uses the final assistant
message's output tokens divided by the union of its nonempty text intervals. It
excludes initial waiting, reasoning tokens and reasoning time, and earlier tool
steps. It requires complete, valid text timing and a final message without
tools, errors, synthetic text or ignored text. The header's rate is only this
one; unavailable response timing never falls back to whole-turn speed.

The host stores no timing for text, so a reloaded or never-watched turn has text
stamped with its step's `created` and `completed`. A text start equal to `created`
is that stamp, so Response speed is unknown after a reload.

整轮速度用各步骤的输出和推理 token 总数除以模型总耗时，包含等待模型响应的时间。Pi 工具调用步骤直接使用记录的模型回复时长。只有步骤的起止时间可用时，从步骤耗时中扣除已完成和失败的工具区间，重叠部分只扣一次。数据缺失或无效时省略依赖该数据的读数，明确报告的零值仍然有效。
TTFT averages the earliest text or reasoning start delay from every step, only
when all steps have a valid sample.

"Average first output" is a separate row from the step's `firstToken`: when the
provider streamed its first output of any kind, a tool call included. It is
hidden when any step of the turn lacks the field. It does not replace TTFT: a
step that opens with a tool call would change what TTFT means, so the number
would no longer be the time to the first visible text.

Either rate above 5,000 tok/s is reported as unknown. No provider streams that
fast, so such a value means the measured window is broken: a tool that runs for
nearly the whole step leaves a residual of a millisecond, and a text interval
can be equally short. The row is omitted rather than shown wrong.

Elapsed time is wall-clock time from the first user message in the turn through
the final assistant completion. It includes model waits, tool execution,
compaction, and other gaps; it is not used as a throughput denominator.

Metric labels stay short. Every row is a single hover and keyboard-focus target
for a shared tooltip that opens above the row after a 300ms hover delay, with a
portal outside the panel's scroller. Tooltips explain the measurement in every
locale. The token row uses compact input/output arrows; its tooltip gives full
counts and explains that input excludes cached tokens and output includes
reasoning across all steps.

Records subscriptions stop while busy, retrying, or awaiting status authority.
Explicit idle events or a successful directory status snapshot allow computation
even when collapsed: the headline remains visible and updates when a turn
completes, after a remount, or when idle records change. The collapsed body stays
unmounted. One component-owned committed result keeps the headline and rows
stable during the next active turn. Whenever the shown numbers belong to an
earlier turn (a pending prompt, or a busy or retrying session), the header says
"Previous turn", followed by the same two figures.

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

“会话”区块与右侧 Context 面板共享 `useSessionContextBreakdown`，通过 `session.contextBreakdown` 获取窗口拆解和指令文件、技能、MCP 工具明细。流式输出期间，钩子仅在会话切换、从忙碌回到空闲、空闲态消息数或模型变化、目录资源或 MCP 状态变更以及连接重连时重新请求，按增量文本分片刷新目录 store 不会触发 RPC；如果后台正在补充上下文而尚未产生新完成回复，前端用实测 `liveTotalTokens` 与上次拆解总量之差显示“上次统计后新增”。

即使“技能”或下钻列表处于折叠态，组件仍订阅会话消息中已加载技能、上下文摘要与展开列表：
- `loadedSkills.ts` 以 `Part[]` 引用为键在 `WeakMap` 中缓存原始信号提取结果，且 `useLoadedSkills` 在 `useDirectorySync` 选择器内用 `sameLoadedSkills` 比对六个字段后再决定是否返回新数组引用；
- 上下文摘要选择器仅在 `message[sessionId]` 引用变化且 `contextUsage` 或 `lastReplyCacheHit` 实质变化时触发重渲染，确保流式正文增量不引起工作状态卡频繁重绘。

### Why the cache row shows the last reply and not session totals

The row under the context meter answers "what is the provider caching now": the
cache hit of the reply the context reading comes from. Whole-session totals were
tried here and dropped too: they span every compaction, so a session's 97%
average says nothing about the prompt that goes out next. They stay in the
context panel's overview (`computeSessionTokenTotals`), read off the session
record, which the host adds every step's usage to; summing loaded messages would
shrink as a long session keeps only its tail. Their "Input" counts the whole
prompt, cache included, since the record's `input` is only the uncached part.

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

## Section order

`WorkStatusSectionList` composes six ids in the saved order: **Session**
(context meter, breakdown, instructions/skills/MCP, cost, cache hit), **Project**
(attention, branch, changed files), **Tasks**, **Turn stats**, **Subagents**,
**Pinned messages**. The default order keeps the durable readouts first, the
session's own plan next, and the live readings last. Legacy `contextSources`
ids persisted by older clients are dropped automatically by order and hidden-section
sanitization.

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

A persisted preference (`workStatusPanelEnabled`) drives a header toggle, and a
dialog behind the equalizer icon switches individual sections off. The toggle is
not rendered on a new-session draft; the preference keeps its value and the
toggle returns with the next session. Hidden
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

The Subagents section opens itself when subagents appear where there were none,
on that edge only: re-expanding on every count change would fight a user who
just collapsed it.

Its expanded list is capped at eight two-line rows and scrolls independently,
so a session with many subagents does not crowd every section below it out of
the panel.

## Persisted panel state

Expanded sections (`workStatusExpandedSections`, keyed by a stable section id)
and the scroll offset (`workStatusScrollTop`) live in the persisted
`useUIStore`. Component state would not do: the content unmounts every time the
context panel opens, which would silently discard the user's arrangement.

The card is unmounted while no session has started, so nothing inside it can
reset these values on the way out. `useWorkStatusPlacement` clears the overlay
open flag and the stored scroll offset once no session has started, which is
the reset the card used to perform from its own `sessionId` effect.

The scroll offset is restored in the scroller's callback ref, at the moment it
attaches, and read through `useUIStore.getState()` rather than a subscription —
subscribing would fight the user mid-scroll. Writes are coalesced to one per
animation frame.

## Not implemented yet

- Test/build/dev-server status and LSP diagnostics — a separate track.
