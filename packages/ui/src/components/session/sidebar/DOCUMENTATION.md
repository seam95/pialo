# Session Sidebar

Sidebar code is organized by the business object it owns. Shared contracts are
kept at this root in `types.ts` and `utils.tsx`.

- `shell/` owns sidebar chrome, navigation, search, confirmations, and switcher effects.
- `list/` owns global-first session collection, directory bootstrap demand,
  layout-owned synchronization, authoritative cleanup, and nearby-session prefetch.
- `projects/` owns project zones, grouping, ordering, scroller behavior, project
  view state, repository state, and worktree presentation.
- `sessions/` owns session rows, row actions, expansion, ownership, and activity indicators. Collapsed headers and Show more controls share one indicator for their hidden sessions: a pending permission (shield) outranks a pending question, which outranks a running turn, which outranks unread. Pending requests are read from the cross-directory `global-blocking-requests` index, so a project never opened in this launch still shows them; running and unread come from the global status index and the global session store. A Pi `ask_user_question` call waits in its own `questions` list there, because it produces no host `form.created` event, and it counts as a pending question for every such consumer.
- `useSwitcherItems` 保留所有未归档子会话（含工作流代理与未准入目录中的后代），仅在 `listedChildren` 与展开控制中隐藏 `unlisted` 或工作流代理节点；`selectBlockingBadgeSessionScopes` 在父行展开时仅跳过 `listedChildren` 中的直属可见子行，保证不可见子会话的待审批权限与问题仍汇聚到父行。
- `recent/` owns the In work and timeline row projections and session
  locations (the name predates the removal of Recent).
- `folders/` owns folder DnD, bulk actions, archived folders, and folder UI.
- `sessionSidebarRowModel.ts` owns the ordered, mode-neutral projection for
  Chats, In work, projects, groups, folders, sessions, status notices, empty
  states, and reveal controls. `SessionSidebarRows.tsx` is the shared desktop
  Web and Electron sidebar row renderer. Normal and committed-search modes use the same
  model and the same `@tanstack/react-virtual` instance.

A sidebar search answers with one flat list instead of the tree. The row model
in search mode lists the active matches best first (titles that hold the words
as typed, newest first; then conversations on a branch that holds them; then
conversations found only by a message), the first fifty with a Show more row for the rest, then an
Archived caption with every archived match found. The caption opens with the
widest gap, as a zone's does, and on the desktop holds at the top of the list
while its matches scroll under it. Each block ends with its own
pager for more message matches; the active block draws it once its loaded
matches all show, so a block never ends with two buttons. The active block
shown whole folds again when the search is cleared or changed. What a session started (a subagent, a
workflow's agent: any session with a `parentID`) is left out, by title and by
message: it is part of its parent, and such sessions outnumber the user's own.
Project and folder names are not searched: every row already shows its
project, and a project's name would list every conversation in it. No zone, project, worktree or folder row is drawn while a
search is active, and the browsing tree is not recomputed per query: clearing
the field shows the tree exactly as it was. Each row leads with the mark of
where the conversation lives (its project's icon, a folder for a directory
outside every project, a chat bubble for a chat), ends with how long ago it
changed, and shows the matching excerpt under the title.

The search covers the global active and archived cache, which does not
bootstrap directories or load transcripts. `resolveSidebarSearchScope` admits a
conversation by its directory: any known directory, and any folder under a
project or one of its worktrees. The search text and its scope are plain state
of the sidebar (and of the phone's sheet for its own field); nothing is stored. Excerpts and other message
matches open through `openSessionLink`, so opening an archived match does not
restore it. An unknown total from the shared hook stays null; a loaded page
length is never an exact total.

Expanded message matches belong to the query, scope, reasoning policy,
indexing preference and runtime identity. Changing any of these collapses the
expansion synchronously and unmounts its request owner. Disabled content leaves
no excerpt or other-message action. A failed extra page keeps its prior hits,
reports the error in the field's status mark and leaves the pager available
for retry.

The selection registry preserves lifecycle for rows without a cached session
using their explicit archived boolean. It does not invent a full session or an
archive timestamp. A complete session record takes precedence when one is
present.

### 为什么侧边栏行工具提示、导出弹窗与展开动画按需挂载

侧边栏大列表下，每行常驻的 `TooltipProvider`、`Tooltip`、`DropdownMenuContent` 与导出确认 `Dialog` 会放大静止态组件树与 hook 成本。行内提示统一改用 `HoverTooltip`（悬停或键盘聚焦后才挂载），导出对话框仅在 `dialogOpen` 时挂载，`DropdownMenuContent` 在菜单打开前返回 `null`。展开或收起分组时，`SessionSidebarRows` 只将与视口扩展区间 `[top, bottom]` 重叠的行加入 `revealKeys` 与 `slidingIndexes`，若无可见行变化则跳过 `setMotion`。目录归属检查在 `projectSidebarActiveSessions` 与 `buildSidebarSessionStructure` 每轮构建内预计算一次前缀数组并按原始目录字符串缓存结果，避免每条会话重复展开 `knownDirectories`。

### Why the list rebuilds on structure and not on every session field

A streaming turn updates `tokens`, `cost`, `time.idle` and `metadata.pialo.turn` on every flush, and the sidebar rebuilt its whole structure for each update even though none of those fields move a row. `sidebarStructureKey` keys each session on the fields that shape the list (id, directory, parent, title, project, archived, and `time.updated` only when the sidebar reads activity time), and the collection reuses the previous structure when the key, the live-gap list, the known directories and the global structure are unchanged. `countSyncPerformance('sidebarStructureReuses')` makes the reuse visible in the diagnostics.

`useSidebarReadsActivityTime` answers whether anything currently reads `time.updated`: project sorting by recent activity and custom sections filtered by activity. When nothing does, the field stays out of the key and a finished turn does not rebuild the list.

A reused structure holds the session objects it was built from, so a row reads its own record from the store through `useLiveSessionNode`; the row's copy is the fallback when the store no longer holds the session. That keeps unread marks, titles and activity times current without rebuilding the structure, and the markdown export reads the same live record for the session it exports.

### Why the Chats root lookup is cached per root set

The sidebar asks whether each session's directory is under the chats root on every rebuild, thousands of times, and each answer normalized the path and ran four prefix checks. `getChatsRootFromDirectory` keeps the answers in a map bound to the current `ChatRoots` object: a runtime switch or a roots refresh replaces the object and empties the map, and the map stops at 5,000 entries. A cached answer is the same answer the checks would produce, because the roots and the directory text are the only inputs.

### Why the session list reuses records across pages and stores

`listGlobalSessionPages` parses a page into new objects each time, so the same session held a different object in the global list and in a directory store. `internSessionRecord` compares a page's record with the recent versions it kept for the same runtime and id and returns the previous object when the JSON is equal, so selectors and memos see no change. Versions are held by `WeakRef`, at most four per session, and keyed by runtime so two runtimes never share a record. The intern never overwrites a newer record with a late page: the page loop still rejects a runtime that changed, and the intern only returns an equal object.

### Why search is a flat list and not the tree filtered

The first version projected matches over the project, worktree and folder
tree: ancestors kept, headers forced open, message-only matches appended under
their project, archived ones in each project's archive bucket. The best match
then sat wherever its project happened to be, several levels deep, and a
search across many projects was mostly headers. A flat list puts the best
match first and names the project on the row with its icon. It also keeps the
tree out of the per-keystroke work.

### Why archived matches are a block at the end and not a filter

Searching for an old conversation is the main reason to search at all, and the
user rarely knows whether they archived it. A lifecycle filter made them
guess, and remembered its last value. Archived matches are always found and
listed after the active ones, so they never push the active ones down. The
block is not folded to a first few: nothing follows it, and a Show more for
loaded rows next to the pager for further ones read as two of the same button.

### Why each block asks for its own message matches

`useSidebarConversationSearch` runs the shared hook twice, once per lifecycle.
One request for both answers newest first, twenty at a time, and archived
conversations are usually the oldest: they arrived only after paging past
every active match, so the Archived block looked empty for a conversation
found by a message. With a request each, the block fills at once and pages on
its own.

### Why a rebuilt session list starts no new content request

Any session changing (a running one does several times a second) rebuilds the
metadata list passed to `useConversationSearch`. The hook keys its request on
what the list holds, the matched ids, and reads the list itself through a ref.
Depending on the array restarted the request on every rebuild: the message
matches left the list and came back, and the shorter list pulled the scroll
position to the top.

### Why search ownership has its own index

The normal ownership index receives archived records separately and keeps only
their top-level sessions in sidebar archive buckets. Search indexes every active
and archived candidate in its primary input, including archived children of a
deleted managed worktree, so each row can name its project. The normal index
and `createSessionOwnershipIndex` keep their archive bucket contract.

### Why search admission waits for the chats root

Search admits a chat by its folder, and a folder is known as a chat only after
the server names the chats root, which can arrive after the session list. The
admitted directories depend on that root, so chats join a search when it lands
instead of staying out until the session list next changes.
- `list/useSidebarGroupStatus.ts` subscribes to project and standalone Chats
  directories together. Chats uses the same `activity:chats` identity for status
  and row projection, including a Chats-only sidebar. An unresolved global list
  keeps unopened groups loading; a global failure exposes Retry against the global
  loader, without bootstrapping a directory. A complete global snapshot or complete
  active-directory coverage stops loading independently of initialization. Archived
  groups require global coverage. Directory failures keep their retry/access actions.
- Root session right-click and overflow menus expose `Move to`: a submenu
  that opens with `Another project…` (the Move session dialog), then lists the
  canonical primary and linked worktree destinations, with the current
  target disabled, and a separate `New worktree...` action. Opening the submenu
  refreshes the worktree topology. Moving transfers the full idle subtree. Clean
  and non-Git sources move session-only; a dirty Git source prompts to move only
  the session, move all source changes, or cancel. Descendants move first without
  changes and roll back session-only if a later descendant fails. The root moves
  last and carries source changes once, which prevents rollback from replaying the
  transferred patch into the source.
- A move pushed by the host arrives as `session.directoryChanged`. When it
  carries worktree metadata the sync layer seeds that worktree before the
  session patch, so the new directory is already admitted; the sidebar row's
  worktree mark and its `Move to` targets refresh from the topology store, not
  from a second list request. `computeNodeStructureKey` includes a child's
  worktree path and branch, so a moved child re-renders even when its session
  object is unchanged. Seeding also refreshes the flat `availableWorktrees`
  list that the Git view reads, and reconciliation matches a session inside a
  worktree subdirectory to the worktree that holds it.
- Failure cleanup: a worktree created for the move is removed only after a
  definite failure. When the change-carrying request fails without confirming
  its outcome, that worktree is KEPT (it may hold the only copy of the user's
  changes), both directories are refreshed authoritatively because the session
  may have moved server-side, and the toast points the user at the destination.
  Existing destinations are never removed; they get the same guidance.

`MainLayout` calls `useSessionListSync` unconditionally. The hook is the only
bootstrap demand owner and publishes only the current directory and the selected
session's directory; it also refreshes newly added topology, coalesces control
events, and performs authoritative cleanup. Root-level `useGlobalSessionsPolling` remains the only
global poller (initial load, ten-minute snapshot, head check after a stream
gap), with bounded startup recovery.
`useSessionListSync` must not create a second global polling lifecycle.

The global sessions cache is the complete source for active and archived
coverage. Raw active and archived IDs suppress directory fallback copies, even
when archive display filtering leaves the archived record out. Initialized
directory stores only supply sessions missing from that cache. Live busy and
retry state comes from `global-session-status`, never from the global cache or
persisted history. A failed global or directory fetch keeps existing data; it
is never treated as an authoritative empty list.

Activity indicators use `SessionActivityIndicator` in project and timeline rows,
header tabs, switchers and collapsed aggregates. Each state has a static icon,
and active states switch to the compositor `ProgressGlyph`
(`components/ui/progress-glyph.tsx`) when `animatedActivityIndicators` is on in
Appearance; the unread icon stays static. The session's own run is a faint ring
with a quarter arc (`RunningSpinnerGlyph`): the arc stands still by default and
turns only when the animation setting is on. A session whose own turn is idle while a
waking subsession still runs is `team`, because that subsession is a second
conversation the user can open and answer in beside this one, where a hidden
Pi subagent is one worker with no conversation to read; that one is
`robot-2`, so the two kinds of waiting read apart at 12px (a subsession with
`wakeParentWhenDone: false` runs independently and
marks neither). One held open by a
background command is `terminal`, an agent that
ended its turn to wait on its pull request (`sync/pr-watch.ts`) is `circle`,
because a linked pull request already puts `git-pull-request` on the
row, and the running arc keeps the two apart without the tooltip (all info color;
`useSessionTurnActivity` in `sync/global-session-status.ts` decides, the
session's own run first, then a subsession, a hidden subagent, the command,
the image), and
a finished unseen turn is `checkbox-circle` (success color). Collapsed
aggregates show only running or unread. A reduced-motion request keeps the
glyphs still. A permission
or a question waiting on the user is one warning-colored glyph (`shield`,
`question`) with no tinted pad, in the row's leading status slot, and a
permission wins when both are pending; aggregates and the phone keep the
glyph beside the title. While one
waits, that slot replaces the running mark and the row hides its elapsed
counter: the session is
stopped on the user, and blue beside blue hid the request (maintainer,
2026-10-29). The counter reads the turn's start from the store, so it comes
back at the right time. Colors carry state only: info while it runs, success
once it waits to be read, warning while it waits on the user; the pin and
other non-state marks are muted. A session
row's title carries its state too: semibold at full strength while a finished
turn is unseen or a permission or question waits on the user, full strength
while it runs, a step below otherwise (`tr-title-rest`); the active row keeps the selection colors. The display
store is at version 10 (v10 dropped the Recent toggle): missing preferences inherit the default during hydration,
while an explicitly saved choice survives reload.

Full-app active records remain in the collection when their directory is no
longer in known topology, such as a deleted worktree. Grouping first uses
configured project/worktree ownership, matching a directory inside a worktree to that worktree. It may then use authoritative host
project metadata only when that project's canonical worktree maps to a
configured project root. The host's catch-all `global` project id is excluded
from that bridge: it is shared by every session whose directory resolves to no
configured root (non-git directories, `C:/`, subagent workspaces), so mapping it
would file unrelated sessions under whichever project owns the id. This fallback
changes display ownership, not the session's real directory used for routing.
Records with no resolved owner have no guaranteed project group; a subsession
among them still nests under a parent the sidebar shows
(`keepKnownSessionsWithDescendants` in `list/sessionCollection.ts`), so an
agent's worker whose worktree was removed stays under the agent. In work and
the list by time use this same ownership resolver, on the phone too; rows keep
the session's own directory while taking display ownership (project id,
labels) from the index.

Web and desktop show the sections in the order the user arranged them: by
default managed Chats, then Pinned and In work, then the projects or the list by
time (see One view). The user's own sections, groups of projects and Pin to
lists are in `sections/DOCUMENTATION.md`. There is no Recent zone any more (removed
2026-10): In work holds the works in progress, and the list by time answers
"what was I doing" across projects. Chats use
their shared managed root for folders and never expose worktree actions. Project
display can be all projects or one selected project; Chats, Pinned and In work
keep their global scope. Rows that span projects are labelled "project · branch"
through `resolveSidebarSessionLocations` (live root branch included). A
session of an isolated space has the space's name where the branch goes and
`inSpace` set on its location, so the zone rows of the desktop and the phone
mark it with the container icon the space's group carries, never with the
branch icon. The phone lists the same rows (see The phone). Web, Electron and
hosted mobile keep their existing Chats and Archive views.

A project lists its sessions flat: the root and every linked worktree share
one list, ordered by the shared lifecycle order (`sessionOrderIndex`). Within
that order, pinned sessions come first, then sessions showing any live activity
mark (their own run, a subagent, a background command or a background image),
then the rest by lifecycle order. The activity set includes a parent whose
descendant is active, because that row shows the subagent mark. It comes from
the global status, background-command and background-image indexes and is
replaced whenever one of them changes, so a restored list puts running
sessions on top without waiting for a new lifecycle event. A session takes its
rank when it starts working and keeps it when the turn ends; an authoritative
snapshot raises only the baselines of sessions without a live rank, so a turn
that finishes in the background does not move a row the reader is not looking
at. While a mouse pointer is inside the list, the rows already on screen keep
the order the reader saw (`holdSessionOrder`): the project order and the pure
time order are frozen on their own snapshots, a session's children freeze with
it, and a row that appears meanwhile takes its slot in the new order. Any pin
change, the pointer leaving or cancelling, the sidebar hiding, the window
losing focus and the tab hiding all release the order. A session in a worktree
leads with the worktree mark before its title, and the mark's tooltip names the
branch (or the worktree's name when it has no branch), so the checkout reads
without a row of its own. The project's
folders keep their worktree scopes (`folderScopes`), so a worktree's folders
list beside the project's. The archive bucket follows the list. A worktree
has no row in a project: New worktree and Manage worktrees sit in the
project's menu, and the Worktrees page deletes one. Pinned and In work
still list a worktree as a work of its own (`works/DOCUMENTATION.md`), and
their archived sessions keep its place there through
`worktreeArchiveAnchors`. There is no worktree sort and no worktree
dragging, on the phone either: its project editor lists the worktrees in the
topology's order, with Delete.

Every other list of projects shows them in the sidebar's order through
`list/useProjectsInSidebarOrder.ts`: Settings > Projects, the project
selector of the Settings pages, the composer's project picker until a search
is typed, the move-chat, scheduled tasks and install-skill pickers, the
tracker project mapping, usage stats and the issues board. It applies the same
`sortProjectsByOrder` with the stored sort, as every sidebar does, and for `recent` ranks by `rankByLatestActivity` with the sidebar's
ownership rules over the global session list, archived sessions included; a
live session the global list has not picked up yet counts once it does. It
reads sessions and spaces only in `recent` and only while its list is shown
(`enabled`), keeps the last order while a closing popup fades, and does not
hold the order under the pointer the way the sidebar does. Search ranking keeps its own order; the
command palette lists projects only for a query, so it does not use it.

## The phone

Hosted mobile and the Electron shell list the same works as the desktop. The phone's
drawer (`apps/MobileSessionsSheet.tsx`, also the iPad's sidebar) mounts
`SessionSidebar` with `phone` set: the collection, its topology and the row
model are the desktop's, and `view.renderList` hands the rows to
`apps/mobileSidebar/MobileSessionList.tsx`, which draws them with the phone's
own row components in the shared virtualizer (`SessionSidebarRows`, the
disclosure animation included). Only how a row is drawn and used differs, as
the maintainer decided on 2026-10-24: a phone has no hover, no right click and
no Shift.

- The drawer keeps its header (close, Add project, the display menu, More,
  New chat), the search field over the list, Reorder projects, the footer and
  the dialogs a row opens (project edit, new worktree, worktree delete). The
  display menu holds Grouping (by project or by time, `sidebarGrouping`), the
  project sort while grouped by project, Show pinned section, Show In work,
  "Also show in work under projects", Detailed rows, "Name worktrees by
  branch" and Reorder projects. Chats
  shows while the per-surface show-chats setting is on, which Settings owns
  (#5354); the header's New chat starts a chat, so Chats has no "+" of its own.
  More holds the pages the list opens, as the desktop's Pages block lists
  them: Archive and Scheduled tasks. The footer has the
  connected instance on the left (the app), a pending web update and
  Settings, the one filled button, on the right (maintainer, 2026-10-29:
  the phone follows the desktop's sidebar). The iPad's sidebar keeps the search field behind
  a toggle at the header's leading edge, as the desktop does; closing it
  clears the query. The phone's drawer shows the field at once.
- What a pointer does on hover or with a right click, a thumb does with a
  swipe (`MobileSwipeActionsRow`, one row out at a time,
  `mobileSidebar/mobileSidebarState.ts`): a session reveals archive, pin and
  Track or Done (top-level rows), delete (two taps, the second one opening the
  scope dialog when the deletion dialog setting is on), rename and Copy ID; a
  worktree work Done or Track, Rename, Archive worktree and Delete (its
  dialog); a draft
  Discard, without asking; a project Remove (two taps) and Edit; a space work
  Done or Track and its actions sheet, which also says what its state mark
  stands for. A long press on a session or worktree work row opens its menu
  (`mobileSidebar/MobileRowMenu.tsx`, Base UI's context menu): Mark as read
  or unread, which has no room in the swipe, then the row's own actions
  without delete, which keeps its two-tap confirmation in the swipe. The
  click the finger's release sends is dropped, so the press never opens the
  row. The rows share their behaviour with the desktop's through
  `useWorktreeWork`, `useRunWork` and `useSessionDraftRow`.
- Deleting a session shows what the host says the deletion affects
  (`DeletionScope` in `shell/ConfirmDialogs.tsx`, fed by a flow from
  `sessions/sessionSubtreeActions.ts`). The row's context menu, the selection
  bar, the phone's swipe and the archive view's dialog all read the scope when
  they open: the subsessions that go with the sessions, archived ones marked.
  Confirming sends back the version the host issued with that scope. When the
  host answers that the scope changed, the dialog reads it again, says so and
  waits for a second confirmation; nothing is deleted in between. While the
  scope is unknown the confirm button stays disabled. A selection that names a
  parent and its child counts the tree once (`deletionRootsOf`). A deletion
  that leaves sessions behind reports how many and offers Retry and Keep the
  rest, which resume or cancel the host's batch.
- Alt+click on a session row, a work row or a header tab toggles its unread
  mark without opening it; Shift+click on a session row or a header tab opens
  the session in the side panel (`components/session/sessionSidePanel.ts`).
  The menu's Mark as unread item shows the Alt+click hint.
- A tap opens what the row stands for and closes the drawer. The chevron is
  always shown, since there is no hover to reveal it: in the slot of a
  one-line row, over the second line's first icon of a two-line row, in a
  thumb-sized target. The live state sits on the right before the time on
  every row, and the marks before it come in the desktop's order (the done
  hint, the goal, the PR, the requests waiting on the user, the pin). A turn's
  duration shows while it runs and until it is read; when `showSessionTime` is
  on, idle read sessions, worktree works and drafts show a compact relative
  activity time (`55m`, `12h`, `5d`) in that same slot.
- Detailed rows are on by default on the phone (store v12; a phone that was on
  the old List keeps two lines). Rows start near the edge, as the desktop's
  do: a two-line row's text 12px in, a one-line row's slot there and its text
  20px further (`mobileSidebar/mobileSidebarGeometry.ts`); the tree guides
  follow. The old 32px inset under the project tile went with the tree it
  served (maintainer, 2026-10-24). A two-line row takes the desktop's 6px
  above and below; a one-line row keeps the phone's 36px floor for a thumb.
- The drawer has one gutter, 12px on both sides, the New chat button's: the
  header's buttons, the search field, the section headers, the rows and the
  footer all end there. Captions (the zones and Projects) are the desktop's
  bare muted word with its chevron after it, always shown; a project header
  puts its icon in the column of the rows' chevrons and states and its label
  at the rows' size and medium weight (maintainer, 2026-10-29). Headers are
  40px tall for a thumb. Rows are rounded tiles, as on the desktop, not
  bands across the screen. The selected row takes the
  desktop's selection fill and title colour, painted over the row's opaque
  background (`MOBILE_ACTIVE_ROW_CLASS`): the selection token is translucent,
  and as a background it let the swipe actions behind the row show through.
  The actions are also hidden (`visibility`) whenever the row covers them:
  while a header opens or closes, WebKit stops painting the sliding and fading
  rows over their actions, and every row below the header showed its buttons
  through its text.
- The phone shows folders and folds them, but does not create, rename, delete
  or file them: folders are edited on the desktop or the web.
- Search filters the list in place, as on the desktop.
- Each time the drawer opens, the row of what is on screen (the
  session or its folded work, else the active project) scrolls into view.
  The iPad's sidebar counts as open while it is shown; it stays mounted while
  hidden, as the phone's drawer does.
- Because the drawer's list is always mounted, it owns worktree discovery on
  the phone and the iPad (its `SessionSidebar` lists every project's
  worktrees and refreshes them on `worktree-changed` and `session-created`);
  `MobileApp` no longer runs a discovery of its own.
- Opening a new worktree from a project header leaves the active project as it
  is: the dialog takes the project as a prop, and a changed active project
  would make the list open that project's last session behind the dialog.
- The phone reads no session ahead (`useSessionPrefetch`): every speculative
  history read costs mobile data, and its list never did.


### Why project trees resolve lineage globally

The shared project tree checks parent presence against the global active and archived cache plus the merged active session list. Child expansion uses the lifecycle-ordered global graph. A child whose parent is known renders only beneath that parent, even when its own directory belongs to another project or worktree. An archived parent or intermediate never allows an active descendant to become an independent root. Project buckets contain roots only, so children do not consume root pagination or make a child-only worktree expandable. Temporary `/btw` forks and archived children remain hidden. Workflow agents (`metadata.pialo.kind === 'workflow-agent'`) stay in the tree but get no rows, and neither does what they started (`listedChildren`): one agent can start a hundred, and no list has room for them. Their pending requests and activity still count for the row above, so an expanded parent's badge scope includes them (`selectBlockingBadgeSessionScopes`). Selection still uses each session's own directory.

Bucket-local lineage promoted cross-project subagents to independent rows and left their parent without an expansion control. The missing-parent fallback applies only while both active and archived sources lack the parent, and clears when either parent arrives. The project-section cache tracks each project's visible ancestors and descendants, including their order and record identity, so a lineage or same-ID semantic change rebuilds the affected trees without replacing unrelated project sections.

Both project display modes use `projects/CrossfadeZoneHeaders.tsx` for sticky
zone headers. The live header keeps one portal host as it moves between its
virtual row placeholder and a stationary layer inside the native scroller,
preserving its controls and menu state. The global virtualizer keeps the current
and adjacent project/activity headers mounted and publishes each row's logical
start for boundary measurement. Row and header resizing or virtual-start changes
refresh cached boundaries; scrolling only compares those offsets
and changes the DOM at a zone handoff. An inert, accessibility-hidden snapshot of
the outgoing header fades over the incoming header for 150 ms. Reduced motion
skips the fade. Dragging a project or a section temporarily returns headers to
their sections without remounting controls. Only headers of the dragged kind
take part in the sort (`sessionFolderCollision` by sort group), so nothing else
shifts under the pointer and a drop always lands on a header of that kind: a
project among the projects of its own caption, a section among sections.
Reordering refreshes boundaries using layout offsets
that include virtual positioning but exclude sortable transforms, so settling
animations cannot leave stale header positions. The sidebar has no separate
desktop-only top gradient or identity overlay.

Directory demand covers only the directory being worked in. Showing,
expanding, or restoring a project never bootstraps it. Row mounts must not start
bootstrap work. Selection and activity subscriptions stay session-scoped so a
structural list update does not make every row observe unrelated streaming
updates.

Session-row permission and form badges read the relevant directory-store buckets and show only whether something waits, without a count: one form can hold many questions, and a number that does not drop as the user answers them reads as wrong. A row shows one glyph in its leading status slot, a permission ahead of a question; phone rows put it before the title. A collapsed row covers its own pending requests and those of the descendants it hides; an expanded row covers only its own. The lookup never bootstraps a directory, so an unbootstrapped directory's store holds only live requests; until that store completes a bootstrap, the row lookup also reads forms from the cross-directory index, which the host seed fills at load, so a question already waiting in a project this client never opened still shows after a reload. Mobile rows show the same icon-only badges from the cross-directory index (`apps/usePendingRequests.ts`).

A session row's menu and the header's session menus (a tab's, the title's)
are one component, `sessions/SessionActionsMenuItems.tsx`; each surface
supplies rename, its dialogs and where the session sits. `Open in` lists `New tab`
(when session tabs are enabled, the session is not archived, and it does not
already have a kept tab in the active tab set) before `Side panel`. A header menu has no
row, so `sessions/sessionMenuPlacement.ts` resolves the row's placement with
the ownership index and folder rule the row model uses
(`resolveSessionFolderOwnerKey`), and `Move to` reads the worktree targets
through the loader the sidebar publishes (`sessionWorktreeMenuLoader.ts`);
until the sidebar mounts, the plain `Move session…` item stands in for it.

Manual rename inputs share `components/session/sessionRenameKeyboard.ts` with
the header and mobile list. Enter explicitly submits the owning form on
keydown; Escape cancels. IME composition keys keep their text-input behavior,
and held Enter does not submit repeatedly.

## Sessions an agent runs for its own work

An agent that calls `session.create` with `ownWork` starts a worker it runs
itself (`packages/web/server/lib/host-control/DOCUMENTATION.md`). The
server marks it `metadata.pialo.kind === 'operator-child'` with the
caller's id as `parentID`, and `sessionParentID` projects that into
`session.parentID`, as it does for workflow agents. Everything the tree reads
from `parentID` follows: the worker renders under its agent wherever it lives
(another worktree, another project), has no root row and no In work entry of
its own, rolls its pending permissions and questions into the agent's row and,
when it lives in the agent's folder, its chat (the chat's docks read that
folder's store only), archives and restores with it, and leaves In work when the agent's work
is done. It gets a row under the agent, unlike a workflow agent, because it is
one session the user may want to open.

- **No count on the agent's row.** A running worker keeps the agent's row
  working through `parentID`, as a subagent does; the workers themselves sit
  in the row's subtree. A separate running/finished counter was removed: its
  spinner icon read as a reload button and repeated what the row already shows.
- **Take over.** Only the session's menu (Take over) or its worktree's menu
  (Take over the agent's sessions, for every worker living in that worktree)
  hands a worker to the user. Opening it or writing in it changes nothing.
   Its chat stays read-only until that handoff, including when prompting
   subagents is enabled, and the banner says another agent runs it and points to Take over
  (`ComposerSlot`).
  Taking over drops the link (`withSessionMetadata` re-derives `parentID` on
  every metadata change, so the row moves at once), removes the session's
  rules that deny the `question` and `pialo_secret` tools, and opens it
  in In work.
- **Done while workers run.** Every Done the user starts (the row, its menu,
  the header, the composer's Mark done, a worktree's or space's Done, bulk
  Mark done, the palette, the overview, the phone) first asks
  `settleRunningOperatorChildren` about the sessions it closes. With a worker
  under them still running, one question opens (`OperatorChildrenDoneDialog`,
  mounted by `GlobalQuestionDialogs` in every app root): stop them, or let
  them finish. Stop interrupts each running worker and whatever runs under
  it; closing the dialog cancels the Done. Archive on Done keeps its own guard
  after that: a worker still running in the worktree keeps it.

### Why a running worker asks before Done and not after

Archive on Done reads whether the worktree is busy only after the work left
In work, and a worker in another worktree never makes it busy, so Done would
leave workers running unseen. The question comes before anything changes,
names the workers, and is the only place the user learns they still run.

## Works

The desktop and web sidebar lists works, not sessions (`works/DOCUMENTATION.md`
owns the details). A work is either a linked worktree or an isolated space
with every session in it, or a root session of the project root with what
nests under it. Nesting is display lineage (`lib/sessionWorkLineage.ts`,
`resolveSessionNestingParentId`): a subagent under its run (`parentID`), and
under the session it grew out of an auto-review (`originalSessionID`), and a
`/btw` side conversation, promoted or not (`originalSessionID`, after
promotion `fork.sessionID`). A plain fork stays a root: it usually takes the
task another way, so it is a work of its own (maintainer decision 2026-10-26).
A session another session's agent
started through the pialo tool stays a root: it is the user's own
conversation, and its prompt links back to the sender in the transcript
(`metadata.pialo.promptedBy`). The `originSessionID` older builds wrote
on such sessions is ignored. The folder decides first: a session in
another folder stays a root there. See the
archive/delete/restore invariant below for action lineage.
`list/sessionCollection.ts` and `projects/useSessionGrouping.ts` both build
their trees with it, so the collection's `nestedSessionIds` never lists a
nested session as a root of its own.

In work and Pinned draw a worktree's group header as its work row
(`works/WorktreeWorkRow.tsx`), and a space's (see "Spaces" below); a
project's own list draws neither, only `SessionGroupSection` over its flat
sessions. The row
reads like a session row, its title where session titles start: the
worktree mark tinted by the branch's PR in the slot, always, and the live
state of its sessions (running, news, a waiting request) at the end before
the time; the chevron replaces the mark while the row is hovered or focused,
when there is something to open (touch layouts keep the worktree mark visible
with the toggle hit target overlaid on it). Leading marks across desktop and
mobile rows use a 12px glyph (`size-3`) centered in a 14px box (`size-3.5`),
ordered as Lead, worktree, then unsent-input indicator. The
title carries the state as a session's does (semibold for news or a waiting
request, full strength while running, a step below otherwise), and the end shows the
running turn's duration, or the last turn's until it is read. The title is
the task title (the branch description,
`WorktreeMetadata.title`; a worktree made for a pull request or an issue
starts with that item's title, the agent's until replaced), until it has one
the branch (see Task titles below for the branch-first option); the tooltip
always names the branch. A worktree's PR shows only as its branch mark's
tint, with the PR in the row's tooltip, whose link opens it: a PR mark at the
end repeated the same colour (maintainer decision 2026-10-31). A space's mark
takes no tint, so a space keeps the PR mark at the end. Without a PR the end
holds the issue its sessions follow, as a mark in its state's colour without
its number (one line has no room for it; the mark's tooltip names it and a
click opens it). It shows no session
count, like the rows around it, and shares the right-hand time slot with
session and draft rows: running or unread turn duration takes priority, and an
idle work falls back to its latest session's compact relative time when
`showSessionTime` is on. Every icon before a one-line title
moves the hover mask in by its width (`--tr-actions-inset`), or the title's
tail shows through the hover actions. A click opens the latest
session that is not a review or a fork, else the latest of any kind, else a
draft in the worktree (`works/workActions.ts`). Its hover actions are Track /
Done, New chat and a menu with Rename task, Move to folder and Delete
worktree. The row is highlighted while folded if the open session or draft is
inside it, and also unfolded while the open draft there has no row yet (a
worktree just made), so the selection always shows. A worktree work starts folded, unlike a group: its open state is
`workExpansion` in `useSessionProjectViewState` (stored as
`pialo.sessions.workExpand`: what Expand all / Collapse all last set, plus the
works toggled since), which the collection folds into the row model's
collapsed groups. A root session row is in work when it or any nested non-subagent
session is, and Done marks all of those done (`collectSessionWorkInWork`).

Root sessions in a linked worktree own their own Track / Done state alongside
the worktree header (`ownsWork: true`). Done on a root leaves sibling tasks
and the worktree itself alone; inside `activity:work`, `worktreeForSection`
hides completed roots via `listedSessions` unless a nested non-subagent task
is still open, while keeping the full `sessions` list authoritative for
worktree actions and selection. Other sections keep completed history. Nested
sessions still leave Track / Done to their parent. The composer's Mark done
closes the open session alone.

Work that is done or removed leaves the working set on every path (Done on a
session row or a worktree row, Mark done in the composer, removing a
worktree): `leaveFinishedSessions` in `lib/sessionTabs.ts` closes those
sessions' header tabs and, when the open session is one of them, moves to the
neighbouring tab still at work, or with none to a new draft in the project;
without tabs only that move applies.

Done on a worktree work marks every session in it done and leaves it (its
tabs close and the app moves off it, a draft in its folder included). That is
all: the worktree stays where it is, out of In work. Archive worktree in the
menu, and the row's new-chat button, which turns into Archive while Shift is
held (as a session row's archive turns into delete), archive it too. Archiving goes through
`archiveWorktreeWork` in `lib/worktrees/worktreeArchive.ts` (the server side
is in `web/server/lib/git`). An archive keeps every change and the branch, so
nothing has to be confirmed; a session still running there, or one whose
state cannot be read, keeps the worktree and says so. Delete in the menu stays the way to remove a worktree
for good. The work has left In work in every case. Archives exist where the
runtime's git offers them.

Task titles are named by the agent through the pialo tool's `work.name`
(`web/server/lib/host-sessions/work-naming.js`). A worktree's title is
its branch description, with the agent's copy beside it
(`branch.<name>.pialoAgentTitle`, see `setWorktreeTaskTitle` in
`web/server/lib/git`). A task in the main checkout uses its session title;
`work.name` answers `named: false` and changes no session, including origins
of forks and reviews. A user-given worktree task name wins over an agent name.

A worktree's row is named by its task, and by its branch until the task has a
name; never by one of its sessions (maintainer decision 2026-10-27: a row
named after its latest session read as a session and changed name with each
one). "Name worktrees by branch" in the display menu
(`worktreeNameByBranch`, `sidebarWorktreeNameByBranch`, off by default, one
value for every surface) swaps them: the branch is the row's name, the task's
under it. The name the row does not show goes on a detailed row's second line;
the tooltip leads with the task's name. A space follows the same rule with its
own name in the branch's place. A session moved into a new worktree takes its
current session title along (the sidebar's Quick worktree move,
`lib/worktrees/sessionWorktreeMove.ts`, and the agent's
`session.moveToWorktree`, `carryToWorktree` in `work-naming.js`): the agent
may replace that agent-owned seed. A session with explicit `workTitle.by: 'user'`
keeps user ownership in the worktree. No marker is required to seed the title.
A move onto a branch that already exists keeps that branch's name.

"Group sessions in worktrees" in the display menu (`groupWorktreeSessions`,
`sidebarGroupWorktreeSessions`, off by default, per surface, on the phone too)
decides whether non-empty worktrees render as grouped worktree rows in project
lists. While off, project lists flatten local worktree sessions onto their own
rows under the project; while on, `projectSections` renders each worktree as a
collapsible group header row with its sessions nested underneath. Empty
worktrees stay in `groupWorks` either way, and `buildSidebarWorkIndex` keeps
`originGroup` on individual session refs so inherited worktree folder membership
still resolves.

### Spaces

An isolated space is a work like a worktree (`isGroupWork`, maintainer
decision 2026-10-26): one row for the space and every session in it, with the
same lineage under it, In work, Track / Done, folding (it starts folded) and
the draft rows of its folder. The row is the worktree's (`WorktreeWorkRow`,
`MobileWorktreeRow`), drawn for a space by `useWorktreeWork`:

- The space's instance icon where the worktree mark goes. Its title is its
  task's name from the host's space record, with user ownership taking precedence
  over agent proposals. Until then the row shows the space's own name,
  which otherwise stands where a worktree's branch does (the tooltip, a
  detailed row's second line). Rename task writes the space record as user-owned,
  including when the space has no sessions. It never changes a session title.
  Old session `workTitle` metadata is left in place and does not name the space.
  It has no branch, pin or archive.
- Its state is one mark at the row's end (`spaces/SpaceStatus.tsx`): a
  spinner while it is made, a setup command runs or an action is under way;
  the word "Stopped" where a row's time goes while it is stopped (a square
  there read as a Stop button); a warning or an error. The row is one line, so
  the text is never on it. On the desktop the row's tooltip writes the state
  out, each line with the action that moves it on (Start, Grant access,
  Details, Remove); on the phone the actions sheet does, above the actions.
- Its menu (and right-click menu) and the phone's actions sheet hold the
  space's actions: Apply changes, Access and network, the repairs, Delete.
  New chat is gone while a new session there would fail: the making failed,
  the container is gone or the machine is out of reach.
- Done marks its sessions done and leaves the work, as on a worktree, and
  stops the space unless an agent still works in it: its files stay, its
  memory and processor come back, and the next message starts it. The
  space itself stays. Applying or discarding its changes is the apply
  dialog's and Delete's, never a side effect of Done.
- A space nobody has chatted in yet leads its project's list (and the list by
  time) while it is being made or runs (`liveSpaceIds`), where a worktree
  without sessions closes it: it was made to be used now, and at the end it
  fell under Show more and looked missing. One whose making failed or whose
  container is gone closes the list like that worktree. While it is
  made, the draft that waits for it sits on the project root and names the
  space by its creation request (`spaceOfCreationRequest`); the row counts
  that draft as begun there, so it is listed in In work and selected.
- A space's session belongs to the project the space was made from:
  `resolveProjectForSessionDirectory` maps a `/spaces/<id>/...` directory
  through the space's mark, so the header tab's project icon, the session
  switcher, the tray and the other places that name a session's project see
  it. The places that would carry host data into the space or apply the host
  project's config keep no project for it, visibly in their code: project
  knowledge and agent memory (`useProjectContextOwner`), workflows, the
  config store's project defaults, and a fork into a new worktree, which
  would hold none of the space's changes. A render that names the project
  subscribes to the space (`useSpaceProjectDirectory`), and the open session
  makes its project active once the space list names it
  (`sync/space-session-project.ts`), since the list can arrive after a
  reload has opened the session. A new session opened from inside a space
  stays in it, as from a worktree, unless the space can take none.

## One view

The desktop and web sidebar has one view. `sidebarGrouping`
(`useSessionDisplayStore`, per surface) groups works under their projects or
in one list by time; until the user picks one it follows the Tree / List pair
it replaced (`resolveSidebarGrouping`: List sorted by time keeps the list by
time, everything else groups by project); the phone follows the same
setting. The display menu (the header's
"…", titled Display mode) opens with Select sessions, then Grouping, then
(grouped by project) the project sort and project display, Detailed rows,
"Name worktrees by branch", then Collapse all / Expand all, and last Mark all
as read, which marks every unread session the
client knows of seen (`markAllSessionsViewed`), hidden sections included, and
is disabled while none is unread. Customize sections is its own header button
(`list-settings`); a click
opens the sections manager beside the sidebar and a second click closes it
(the manager ignores the press on its trigger, so it does not close and reopen;
the order, each section's
visibility, the "Also in projects" chip on In work (`keepWorkInPlace`,
`sidebarKeepWorkInPlace`, off by default) and the user's own sections). On the
desktop sidebar the button and the "…" sit at the end of the titlebar strip
above the list (`listControlsSlot`, a `no-drag` slot in `SidebarTopBar` the
header portals into); the header then draws no row of its own, so the pages
nav follows the titlebar directly, and keeps only a zero-height element as
the sections popover's anchor. They belong
to the list, so they live in the sidebar and slide with it; the titlebar
overlay with the sidebar toggle stays put when the sidebar collapses, and a
list menu there would hang over the chat. The phone's display menu keeps its toggles
and lists the user's sections as toggles too; it has no manager. It ends with
the same Mark all as read.

- Chats rows are one line with the tree's slot (`'tree-chat'`). Chats open
  with a reveal of 3 and 7 more per Show more; pinned chats are always shown
  and never spend that limit. Pinned sessions under a project do spend its
  limit, so a project or worktree list never opens with more than its batch.
  Collapsing a zone header resets its Show more state.
- Zone collapse state lives in `useSessionProjectViewState` next to project
  collapse and is saved in local storage (`pialo.sessions.activityCollapse`). The
  display menu's Collapse all / Expand all set every project and the zones
  (`SIDEBAR_ACTIVITY_KEYS`: Chats, Pinned, In work and the list by time)
  together. Session folders keep their own collapse state. Zone and project
  headers are sticky. The projects sit under a "Projects"
  caption (a `caption` row, `projectsCaption`) styled as a zone's label, so
  every section has a caption and a project is an item of its list: its label
  is the row's size, medium weight, beside its icon, and the indent of its
  sessions sets it apart from them. A project a size up and bold, with
  captioned zones above it, read as a heading of another level (maintainer,
  2026-10-28). The caption shows only with something listed above the
  projects, never in single-project mode. The caption folds like a zone: closed, it
  hides every project (`PROJECTS_CAPTION_COLLAPSE_KEY` in the zones' saved
  collapse set); Expand all opens it, Collapse all leaves it as it is and
  One-line rows (sessions, works, drafts,
  runs) are 30px tall (4px vertical padding around the 22px label line; the
  worktree row keeps 5px around its 20px line) and two-line rows 6px, so the one-line
  list reads denser (maintainer, 2026-10-28). Sidebar chrome and list rows share
  one 8px outer gutter and a 52px text column: header controls and
  `SidebarPagesNav` use 8px outer padding, the scroller balances its fixed 6px
  overlay scrollbar gutter with `ps-2 pe-0.5` so row fills and the `+` button
  end on the same 8px edge, `SidebarPagesNav` leaves 16px below it before the
  first section (its three page icons stay neutral `var(--muted-foreground)` at rest, revealing low-saturation `syntax.*` entity accents via `data-surface-accent` / `.tr-accent-icon` only on hover or when active), and content rows (pages nav, project headers, sessions, folders, drafts, worktrees, Show more and status lines) share a 14px disclosure slot, a 16px icon slot and a 6px gap before the text (`sessions/sessionTreeGeometry.ts`). Captions and group labels sit at the 16px start of that gutter. One-line rows and buttons use the 8px radius (`rounded-md`); rows carry a 150ms background-and-colour hover transition and the same inset `ring-ring` focus-visible outline, and every icon button in the chrome, project header, folder row and hover actions is at least 24px (28px for header, project and folder controls), with Show more keeping a full-width 30px target.
  A zone's label is a bare muted word at the micro size (`typography-micro`), with no icon, and
  the widest gap above it (16px: with the user's sections there are more of
  them, and 20px left wide empty bands, maintainer 2026-11-01); dropping zone
  captions one step below navigation items keeps sections visually distinct from
  the top pages nav (maintainer, 2026-12-28). Its chevron follows the word, always while
  the zone is closed and on hover while it is open. At a project's weight
  zones made the list read as a document of sections, and a quiet label with
  an icon in the projects' column read as one more row (maintainer,
  2026-10-28). Projects are set apart by
  space alone (`sectionSpacingAfter`): 12px before a project that has rows
  above it, 2px after a collapsed project, so a run of collapsed projects
  reads as a list. A hairline between every two projects was dropped: with
  projects collapsed it striped every row (maintainer, 2026-10-28). It came
  back only where an open project ends before the next one, in the middle of
  that 12px gap, from the headers' content edge (maintainer, 2026-11-01): long
  open projects ran together without it, and a run of collapsed ones keeps no
  line.
- Rows of zones that mix projects (Pinned, In work, the list by time) are
  `'mixed-compact'`: one line with no project icon (the room goes to the
  title; the whole-row tooltip names the project, branch and model), the PR
  or issue as a coloured mark;
  they open to what nests under them like the project tree. Detailed rows
  (`detailedZoneRows`, `sidebarDetailedZoneRows`, off by default; under a
  project it gives the works two lines as well, see "Locations and detailed
  rows") gives them
  the two-line `'timeline-mixed'` row. It opens to what nests under it like
  the one-line row does, which stays one-line zone rows (`'mixed-compact'`)
  under it. It reserves no slot for that: its state sits at the end of the
  first line, and its chevron takes the place of the second line's first icon
  (the project's, else the branch's or the space's) while the row is hovered
  or focused, always on touch layouts (`leadToggle` in
  `SessionTimelineRowBody`). A row used to stay flat, carrying the requests
  under it as badges; next to a worktree row that opens, that read as a
  missing chevron, and the maintainer chose the hover swap over a column
  reserved for it (2026-10-24).
  A worktree work in a zone is its work row
  naming its project (`mixed`), with its sessions under it; with Detailed
  rows it takes their two lines too (`detailed`): the second names the
  project, the branch (left out where it is the title) and the reference with
  its number, as a detailed session row's does. Its sessions stay one-line tree rows under it: they
  share the work's project, branch and reference, so a second line would only
  repeat them. Row keys carry the placement, so a worktree kept in
  its project too never collides; collapse and Show more state stay keyed by
  the group and are shared.
- Grouped by time, all-projects mode replaces the project headers with one
  `timeline` zone: the projects' root folders first (see "Where a work
  files"), then project-root drafts, then every work Pinned, In work and the
  folders do not list, by the lifecycle order of its latest session, then the
  worktrees nobody has started a session in. It is virtualized, so it has no
  reveal limit, and ends with the statuses a project header would show for
  projects it lists nothing for (one loading line, one line per failed
  directory). The list by time is every project's works, so it overrides
  the project display: one-project mode applies only while grouped by project,
  and the display menu hides Show projects meanwhile (maintainer, 2026-10-31;
  before, one-project mode kept its project and the list by time did nothing).
- An isolated space without chats still has its work row: it leads its
  project's list while it is made or runs, and closes it otherwise (see
  Spaces). Search leaves it out.

## In work

Works in work render in their own `work` activity zone under Chats (and
Pinned) and above the projects while `sessionWorkEnabled` is on and the
display menu's In work toggle (`showWorkSection`, `sidebarShowWorkSection`,
per surface, on by default) shows it. A session work is in work when its root
or a nested non-subagent session is (`metadata.pialo.work.state ===
'open'`, see `packages/web/server/lib/session-work/DOCUMENTATION.md`); a
worktree work when any root session in it is, or, while it has no session
yet, when a draft is begun in it (open in the composer or kept as a row): the
user just made it for a task, so it opens the block. A worktree this client
is removing keeps its place in the block until git is done
(`useRemovingWorktreePaths`), though its sessions are archived first. A subagent's own state
never counts. `list/SessionProjectCollection.tsx` orders the works by the first of
their sessions in the shared lifecycle order (`orderInWorkWorks` in
`works/sidebarWorks.ts`) and passes `workEntries` to the row model. In work
spans registered projects. A session whose destination has no registered project
stays out of In work, Pinned and search until its folder is registered: by the
user opening the session, or by `sync/session-admission.ts` after a move out of
a registered project. Pins and work state cannot
admit a destination, including in the tray. The raw global cache retains these
sessions for cleanup and lineage. A work In work lists leaves its project
or folder (`movedSessionIds`, `movedGroupKeys`) unless "Also show in work
under projects" is on; search lists every zone session once, in its zone,
either way. Chats are never in work and
offer no Track action. An empty zone is not rendered.

The bulk bar's Mark done (shown while work tracking is on and the selection
is not archived, enabled once a selected session is in work) applies the
composer's per-session rule to the selection: every selected root session in
work is marked done, four at a time (`markSessionsDone` in
`works/workActions.ts`), and leaves the working set. A work's row selects its
subtree, so its btw and review sessions in work close with it; subagents never
count. A worktree or space work whose every such session the batch marked
done gets the ordinary Done of its row afterwards (`finishBulkDoneWork`):
a worktree keeps its folder, and a space stops; the same toasts. A
work only partly selected keeps its other sessions in work and is not
archived or stopped. Afterwards only the sessions that failed stay selected,
and the failure toast quotes the server's answer, as bulk Archive does. Once
the runtime changes, queued sessions are not sent and the batch reports
nothing.

Search in a zone keeps a root whose subsession matches, since the one-line
rows open to it; with Detailed rows the root stays listed though its row
cannot open (`matchZoneSessionsForSidebarQuery`). The zone counts only
sessions that match themselves (`countSessionTreeQueryMatches`), carried on
the item as `searchMatchCount`; a group subtracts the trees that moved out of
it with the counter its search data used, so one exact id is one match, and a
group or project whose only matches moved renders nothing. Track / Done
captures the runtime key at the click (`setSessionWorkState`), so a server
switch mid-request writes nothing to the new server.

Everything a row or header reveals on hover (actions, chevrons, the label
mask) also shows for keyboard focus, through `group-has-[:focus-visible]`,
never `group-focus-within`: a mouse click focuses the row or button, and
`:focus-within` kept the revealed chrome on screen after the pointer left until
focus moved elsewhere. A session row's hover actions are Track / Done (eye in
the muted action color / check in `status.success`, one icon size up because
the glyph draws small), quick archive/delete, the menu. Pin/unpin lives in the
menu only. Touch layouts (`alwaysShowActions`) keep Track / Done in the menu.
At rest a row in work shows a grey check only while Jev's done hint is
current (`isDoneSuggested`); the composer shows the same hint as a top row
(`components/chat/SessionDoneHintRow.tsx`). The phone's session swipe actions
run left to right by how often they are used on a phone: archive, pin
(top-level rows), Track / Done (rows that are works, feature on), delete, rename.
Phone rows also show the goal glyph and the permission/question badges
(`apps/MobileSessionStateBadges.tsx`) from the cross-directory request index
(`sync/global-blocking-requests.ts`). Row memoization compares `metadata` by
reference and `time.idle`, so metadata-only changes (work, goal, recap)
re-render the row.

## Drafts

A new session's draft not sent yet is a row where its session would go,
from its first save (a draft with nothing typed is not stored and has no
row): at the top of the project root's list (and of the list by time), or
at the end of its worktree's list. The server keeps the drafts for every
client (`web/server/lib/session-drafts/DOCUMENTATION.md`); `useSessionDraftsStore`
reads them and reads again on `session-drafts-changed`. Every opened project
draft has its own `workDraftId`, and the composer keys its text by
`draft:<id>` (`workDraftComposerKey`), so two drafts in one folder never share
text; `useSessionDraftPublishing` mirrors the open draft a moment after
typing stops and at once when the composer leaves it, carrying only the
attachments its text cites, the same set a send would take. The draft in the composer keeps its row, selected, until it is sent (the
session's row takes its place) or thrown away. A draft the user empties is discarded
(a reopened draft showing empty before its text is restored is not), sending
discards it for good (`sendMessage`, `discard` with `final`, which also drops
a save still on its way), and the row's cross discards it without asking; on the open draft it also
clears the composer, which starts a fresh draft in the same place. A
project draft switched to a new Chat takes its text along, and its row goes.
Opening a row (`works/openSessionDraft.ts`) opens the draft at once with its
text and server files through `pendingComposerRestore`; attachments stored on
the server follow once downloaded, if the user is still on the draft. A
restored file keeps its stored attachment id (`draftAttachmentId`). Every save
also names, by id only, each stored attachment no save from this window's
composer has listed since the draft was opened (still downloading, failed to
download, added on another device, or lost to a reload), so the server keeps
it and recreates nothing; only an attachment a save listed and a later one
leaves out counts as removed by the user. The list is taken when the save is
called, not when its queued request runs. A composer emptied while such
attachments exist saves instead of discarding the draft, and downloads from an
earlier open of the same draft no longer add a duplicate chip. A draft
this device failed to store (offline, or a 413 for attachments over the
server's limit, which the user is told once) keeps this device's newer copy
when reopened here. The first draft opened in a folder takes over the text
that folder kept under the old per-folder key
(`readChatDraftClaimingFolderDraft`). Search leaves drafts out. The phone lists
and opens the same drafts. A draft
left in an isolated space that is gone (deleted, applied with "Delete the space
afterwards", or a failed creation dismissed) moves to its project's root with
its text and attachments once the host's space list no longer names the space,
and so does the draft open in the composer:
kept on the space, it opened on a folder nothing answers for and could never
be sent.

Every way into a new session opens a fresh, empty draft, so several drafts can
wait in one folder. The draft's project and branch row ends with a "N drafts"
control while other drafts wait in its exact folder
(`components/chat/composer/ui/DraftsHerePicker.tsx`): a menu on desktop, a
bottom sheet on the phone, each entry opening the draft as its row does. It
sits in a row that is already there, so it takes no height and the centred
composer never moves for it; a list on the draft screen was tried and matched
none of the widths around it. A new Chat has one draft kept in its composer
and none stored, so it shows none.

A session whose composer still holds text or attachments shows a pencil at
the row's start (`useSessionHasUnsentInput`, `sessionRowMarks.tsx`). Text
comes from this device's stored draft, which is written a moment after
typing stops, so the pencil appears when typing pauses. Attachments come
from the composer's attachment drafts. Either source drops the mark at once
when the composer loses its last character or file. A pending permission or
question, and unread activity, replace the pencil: those ask for an answer
before a send.
Compact rows keep it in the activity slot; two-line rows, whose start slot is
the project icon or the chevron, put it before the title. The phone row puts
it first inside the row button. The mark is device-local: another browser or
window that never typed the draft shows nothing.

## Folders with worktrees

A folder of the project root can hold whole worktrees: the member id is
`worktree:<directory>` (`worktreeFolderMemberId`) beside the session ids, so
the folder store and the server file it with the same assign and unassign
changes as a session. A filed worktree renders inside its folder, one level
deeper, and nowhere else under the project; filed into a folder that is gone,
it stays under the project. The work row's menu (a right-click on the row, and the "⋯" button on
touch layouts, show the same items) files it (Move to folder), a new folder included;
dragging a worktree onto a folder is not offered.

### Where a work files

Filing follows where a row lives. A session of the project root, a lane of a
run and a chat file in the root's or the Chats folders. A session inside a
worktree or a space is part of that work, which files whole, so the root's
folders are not offered to it, in the menu, a drag or a selection: filed there
it stayed in the worktree and left an empty folder. `folderOwnerKeyOf` in the
row model gives such a session the worktree's own owner key
(`getWorkFolderOwnerKey`), which only the folders inside that worktree carry;
older data can hold these, and they stay usable. The selection scope stays the
project, so a selection can still span a project and its worktrees; its folder
action takes what files in the project and leaves the rest. A project list
draws a worktree's folders through its flat group's `folderScopes`; a stored
root-folder membership of the worktree itself (`worktree:<directory>`) has no
row to reach in a project list and stays for Pinned and In work.

Move to folder shows on every session row but the archive's: under a project,
in Chats and with Detailed rows, and in the sections and the list by time. There the folder
row may be off screen or not drawn at all, so a new folder is named in
`folders/NewFolderDialog.tsx` instead of in place. A section reaches folders through the
Folder condition (`sections/DOCUMENTATION.md`). The list by time draws every
project's root folders first, as a file manager lists folders before files,
with the project's name on the row while several projects are registered: what
they hold leaves the flat list, which stays ordered by recency. A search lists
it flat again. The project header's menu makes an empty folder. The phone neither
files nor makes folders: its swipes have no room for it (maintainer,
2026-11-05).

A session or worktree a section took out of its project stays a member of its
folder (`memberCount` on the folder row) and comes back there when it leaves
the section: the rule is the section's own ("Also show in work under
projects" keeps it in the folder as well). The folder then reads as empty, with no
chevron, while its saved collapse stays and its delete dialog counts the members.

## Locations and detailed rows

- `worktreeIndex.ts` is the shared worktree index (normalized keys,
  project-root exclusion, first-wins dedupe) for the zones, project grouping,
  and the session switcher. A session in `<worktree>/sub` resolves to its
  worktree through `findPrefixWorktreeEntry` (longest path wins); the group key
  stays the worktree root. `recent/sessionLocation.ts` is the single owner of a
  session's project, directory, worktree and branch label: it resolves the
  project through the session ownership index first (managed worktrees live
  outside the project path), falls back to a path-prefix match, and finds the
  containing worktree by longest prefix. Branch labels are live-first.
- A detailed zone row has two lines of fixed height (20px and 16px). An empty
  second line is omitted; a project icon, branch, goal, linked reference,
  waiting request or expansion chevron keeps it visible. The first holds the title and the done hint, action indicator, pin,
  status icon and time; hover actions overlay the title's tail and leave that metadata cluster visible. The done hint comes and
  goes, so it opens the cluster: the marks that stay keep their place at the row's end. The second opens
  with the project's icon (and its name, with several projects) and holds the
  branch (or the space's name) and the state cluster: goal glyph, PR (or the zombie warning),
  permission/question badges. It shows no provider logo: the model's provider says nothing about
  the work, and the maintainer dropped it on 2026-10-25. The linked PRs and
  issues come from `useSessionRefLines`, which the phone's rows read too.
- Detailed rows reach past the zones (`detailedZoneRows` keeps its name):
  under a project, every session takes the two lines too. That is the project
  root's sessions and drafts, in its folders as well (a session row's
  `detailed`, `detailedRoots` in the row model), and a worktree's sessions,
  whose title leads with the worktree mark (a project draws no worktree work
  row; see *Works*). What nests inside a work stays one line: subagents,
  reviews and btw sessions under a session, and a worktree's own sessions and drafts,
  since they share the work's branch and reference. Every detailed row,
  under a project or in a zone, is laid out the same way: no slot, its text
  10px in at the first level (`sessionDetailedRowPaddingLeft`), the state at
  the end of the first line, and the chevron over the second line's first
  icon on hover. Under a project that line names the session's branch (the
  project root's for a root session, the worktree's for its own) but not the
  project, which its header already does; in a zone it opens with the
  project's icon. A zone's worktree work row opens its second line with the
  worktree mark. In a zone, after the
  project's icon, a plain session's branch has no icon of its own, since the
  name reads as a branch there; a worktree's branch carries the worktree mark,
  which is what tells the work from a session, and a space's name its
  instance mark. Under a project a session's line opens with the branch name
  itself, with no icon; the hover chevron then sits over the name's start,
  which fades under it (`tr-lead-mask`), and sits above the name, whose mask
  makes it a layer that would otherwise take the chevron's clicks. Touch
  layouts show the chevron always, so there it takes its own place before
  the name. A draft's line
  opens with a pen and names the branch its session will go to once that
  directory's git status is known. A draft without a project icon, branch or
  attachment mark uses one line.
- In a zone, once the user has more than one project
  (`useZoneProjectNames`), the project's name follows its icon on that line
  (`TimelineProjectName`): `icon name · branch`. The dot stands only before
  a session's branch, which has no icon of its own; a
  worktree mark, a space's mark, a draft's pen and the phone's
  branch icon already set the name apart. The icon then drops its tooltip and
  accessible name, which would repeat the printed one. Sessions,
  worktree works and drafts all print it, on the desktop and on the phone.
  One-line zone rows stay as they are: the whole-row tooltip names the project.
  A worktree work named by its branch ("Name worktrees by branch") leaves its
  task's name off that line once the project's name is there: the user chose
  the branch as the name, the two names would squeeze each other, and the
  tooltip still opens with the task's name (maintainer, 2026-11-12). Under its
  project, and with one project, the task's name stays on the line.

### Why the project's name truncates before the branch

On a tight line the name shrinks first (`shrink-[999]`), down to 4rem, and
only then the branch or the work's name. A user has a few projects and knows
one by its icon and first letters; the branch is the row's own and loses its
telling part when cut. Names of 8 characters or fewer never shrink. The
maintainer chose this over keeping the name whole (2026-11-12).

### Why zone rows name the project only with several projects

With one project the name would repeat on every row and tell nothing. It is
tied to the number of projects in the app and not to what a zone holds, so a
row's second line does not change as works of another project come and go.
There is no setting for it. A project prefix in the title was rejected: it
takes width from a title that already truncates.

### Why empty detailed lines collapse at the row

Git availability alone cannot determine whether a session has a goal, linked
task or pending request. The row already reads those values and omits its second
line only when it has no content or expansion control. Detailed sessions and
drafts keep per-row measured heights in the virtualizer because their contents
can now give rows of the same kind different heights.

## Pinned

The display menu's Show pinned section toggle (`showPinnedSection`,
`sidebarShowPinnedSection`, per surface, on by default for new installs) adds a `pinned`
activity zone between Chats and In work. It lists pinned top-level,
unarchived project sessions in the shared lifecycle order; pinned chats stay
pinned at the top of Chats. A pinned work shows in Pinned only: it leaves its
project and folder (`movedSessionIds`, `movedGroupKeys`) and returns to them
when unpinned. Turned off, the zone leaves pinned sessions in their projects.
The row's hover actions hold a pin button before the archive button (the same
`pushpin`, or `unpin` on a pinned row), which pins to the default list or
unpins; Pin to on the menu picks another list.

A pinned work is never in work, a session or a worktree alike, in any pin
list: pinning a session closes its work in the same write
(`setSessionPinned`), Track on a pinned session writes nothing
(`setSessionWorkState`), the server opens no work in a pinned one
(`web/server/lib/session-work`), its row offers no Track or Done, and In work
leaves it out. What is still open (an older build, a worktree pin, which lives
in git apart from session state, another client) the sidebar closes once it
sees it (`works/useClosePinnedWork.ts`), each open once, so a refused write is
not retried and a later open is closed again; that also
moved the pins from before this rule out of In work. Unpinned, a session stays
done until the next message the user sends in it. So the order of Pinned and
In work decides nothing. Search lists each of them once,
in the zone (`zoneSessionIds` carries both zones' ids), and the rows follow the
same render context. Rows in the Pinned zone show no pin mark, because the
header already says they are pinned (`isPinnedZoneRowKey`); a pinned work
anywhere else carries the mark.

### Why a pinned work stays in its project by default

Pinned used to take its works out of their projects, with no choice
(maintainer, 2026-10-25). Users then had to look in Pinned, In work and the
projects to find a session, and a folder whose sessions were all pinned
looked empty. Pinned is a shortlist on top of the projects, as a bookmark is,
so its works stay where the user filed them; the chip brings the old
behavior back for anyone who wants each work listed once (maintainer,
2026-11-10).

### Why a pinned work is never in work

The two sections used to share works, and the higher one listed a work that
was both pinned and in work. That made the order of sections a rule about
where a session lives, and a pinned session left its project whenever In work
took it. A pin is the user's own long-lived shortlist and In work is what they
are on now, so a pinned work stays out of In work for good (maintainer,
2026-11-10). The rule lives in the state, not only in the list, so the
Overview and the agent tool read the same thing.

A worktree work is pinned too, from its row's menu (desktop, web) or its swipe
actions (phone): Pinned lists it after the pinned sessions, the latest pin
first (`pinnedWorktrees` on the row model), and it follows the same choice.
In its project or the list by time it leads the list, as pinned sessions do,
with the pin mark on its row.
Manual worktree order is gone (see "Why a worktree is listed among the
project's sessions"); pinning is how a worktree stays on top. The pin lives in
the branch's config beside the task title (`branch.<name>.pialoPinned`,
`setWorktreePinned` in `web/server/lib/git`), so every client of the server
sees it and a detached worktree, which has no branch, offers no pin. 在 rebase 或 bisect 导致 worktree 临时处于分离 HEAD 时，服务端会从 worktree 自身的状态文件中恢复目标分支名，以便保留置顶与标题并支持在操作途中取消置顶；客户端侧在 `namedBranch` 中忽略 `HEAD`，避免把 worktree 行名改写为 `HEAD`。The row
moves once the server's topology event lists the change, as a task rename
does; there is no optimistic flip.

worktree 工作项会同时归入自身置顶列表以及其顶层会话所置顶的列表（`buildSidebarWorkFacts` 中的 `pins`），避免通过单个会话菜单置顶后 worktree 仍掉回项目分组。worktree 行的置顶菜单展示当前所属列表；取消置顶会同时清除 worktree 置顶与下属顶层会话的置顶，改置顶到其他列表时若 worktree 位于分支上（或本身已置顶）则统一落到 worktree 上并清除会话级置顶，真正处于无分支分离 HEAD 且仅会话置顶时则直接迁移下属顶层会话的置顶列表，避免写分支配置报 409。

A pin lives in the session's metadata (`pialo.pinned: { at }`,
`lib/sessionPins.ts`), written through the metadata route like the work state,
so every client of the server sees it. `useSessionPinnedStore` derives the pinned keys (runtime, directory,
session) from the global session list and overlays a click until the server
answers (`sync/session-pins.ts`, which reverts it and the caller toasts on
failure). Older versions kept pins in this device's storage
(`pialo.sessions.pinned.v2`); those count as pinned until the first complete
session list of their server, when they move into metadata, a pin whose
session is gone is dropped, and one that fails to write stays for the next
load. The phone's display menu has both toggles.

## Search

The search fields of the phone's session list and Archive are
live: `SessionSearchInput` owns the draft text and commits it on a short
debounce, so typing renders only the field and list owners receive settled
queries. Enter commits at once, clearing applies immediately, IME composition
never commits, and Escape clears the text first and then calls `onClose`.

On desktop the sidebar has no search control of its own; its entry point is a
search icon button in the titlebar's left controls
(`components/layout/TitlebarLeftControls.tsx`) that opens the command palette
(`search.omni`). The desktop header row holds Customize sections
and the display menu ("…"); the pages the sidebar opens are the Pages block
above the list (below). Shortcuts and About are not pages of the list: they
stay on their keyboard shortcut, the command palette and the app menu, and
About is a Settings page. A row of icons for every page said nothing without
hovering and was the first thing on screen (maintainer, 2026-10-28). The
footer keeps Settings, an available update and the instance switcher.

### Add project

Adding a project has four ways in, all `sessionEvents.requestDirectoryDialog()`:
the "+" at the end of the Projects caption (and of the list by time's caption),
always shown with its tooltip and shortcut; the last item of the composer's
project picker (Add project…, desktop popup and phone sheet); the `add_project`
shortcut (`mod+k o` by default, the leader's "open" key); and the new-install
empty state's Add project button under its two lines. A group of projects the
user made has no "+".

Queries beginning with `ses_` match only the full session ID,
case-insensitively and ignoring surrounding whitespace. Partial IDs and typos
return no matches, without falling back to titles or folders. `ArchiveView`
applies the same exact-ID rule to its own archived list. Search does not fetch
sessions or broaden list membership.

### Why sidebar search lives in the titlebar and opens the command palette

The command palette already searches sessions, files and commands across
projects, so the sidebar does not filter its list in place with a second query
that could hide rows. The trigger is an icon button in `TitlebarLeftControls`,
immediately after the sidebar toggle and before the conditional New session
button, so it keeps the same spot when the sidebar is closed and when
full-page surfaces hide the tabs and bring New session back. Its tooltip shows
the effective `open_command_palette` shortcut through
`TooltipLabelWithShortcut`. Pages sit directly below `SidebarTopBar` with
`pt-1` (`SidebarPagesNav.tsx`). The right header cluster no longer renders a
standalone search icon, while `HeaderOverflowMenu` (`···`) keeps its search
item.

Rejected: a field-styled trigger row above Pages (`SidebarSearchTrigger`)
looked like an inline filter input but opened the command palette, described
its scope as sessions only, broke the Pages icon and text alignment, cost a
40px row of list height, and placing the entry inside `SidebarHeader` instead
would hide it whenever the sidebar closes.

## Pages

Three pages the list opens, directly above the sections, in this
order: Archive, Scheduled tasks and Stats. Each row is the label with its icon,
the icon muted at rest, and the row of the open page takes the selection fill.
Pressing a row opens its page, pressing the open row closes it again, and the
page's own close control does the same (`ArchiveView`,
`ScheduledTasksDialog`, `UsageStatsPage`). Opening one page closes the other
two, so a user never sees two surfaces stacked. A row only calls its page's
open setter, so the page decides what opening and closing mean. Archive shows
its `open_archive` shortcut in the row's tooltip while the action has a key,
and the phone's More menu holds all three rows in the order Scheduled tasks,
Archive, Stats.

A page holds no sessions, so it takes no place in the section order, has no
show toggle and no filter, and the rows stay above the sections whatever the
grouping. The block keeps the rows in one array
(`SIDEBAR_PAGES`), so a page that comes back later is one entry.

### Why the pages carry no caption

The caption spent a row above the list to name two rows whose icons say what
they open, and the titlebar controls already sit above them (maintainer
decision, 2026-11-23).

## Loading rules

- Authoritative deletion cleanup requires a complete answer from the owning
  space. A partial or failed space read cannot prove its sessions deleted; a
  space absent from the authoritative space list takes its sessions with it.
- Project selection on mount preserves launch navigation, including restored
  sessions, links and drafts. Only a later user project switch selects that
  project's remembered session. Unknown ownership keeps the switch pending until
  authoritative maps can resolve it.
- A containing worktree may label a session only when it belongs to that session's
  resolved project. Live branch lookup also checks the containing worktree root
  for subdirectory sessions, whose own directory rarely has a Git status entry.
- Worktree prefix lookup runs for each session on sidebar rebuilds and avoids
  allocating entry pairs or concatenated path prefixes in that loop.
- Root-branch resolution keys its cache by project path and input branch and
  coalesces initial status bursts. The same input stays cached for 5 minutes;
  another project's settled branch cannot trigger a quadratic resolution cascade.
- Row comparators consume precomputed descendant structure and editing lookups.
  Repeated recursive subtree walks per row make a group rebuild quadratic.
  Descendant action callbacks key by IDs so a reference-only tree rebuild does
  not invalidate every row's handler.
- Folder assignment clears memberships in other scopes first, because the folder
  store deduplicates within one scope only. Persisted cyclic or disconnected
  folder and session graphs project from deterministic roots without rewriting
  their stored parent links.
- Neighbor and hover prefetch share deduplication and concurrency. Ending a hover
  cancels only its delayed timer, never an existing neighbor request. Active-session
  loading finishes before neighbor speculation, and stopped spaces are skipped.
- Explicit secondary metadata owns branch filtering: a null branch there cannot
  fall back to a raw worktree branch that the owning projection hid deliberately.
- Selecting a session or opening a draft explicitly leaves full-page surfaces,
  even when it selects the already-current session and no store transition fires.
- Archive Undo restores exactly the successful IDs on their original runtime.
  It reopens an archived current session only if the user has not since selected
  another, and does not undo unrelated side effects such as deleted btw forks.
- Inline rename waits for menu close and focus cleanup before taking focus. Title
  selection waits until the seeded title reaches the input, and outside-click
  handling belongs to that occurrence so duplicate rows cannot save its edit.
- Scrolling closes row tooltips and suppresses new ones until the gesture stops.
  Otherwise a stationary pointer opens successive interactive tooltips that stay
  stacked while their rows move away.
- Publish bootstrap demand only for the current directory and the selected session's directory. Known project roots and worktrees are topology, not demand: rows and sessions come from the global session list, activity from the global status index and the host status seed. Every directory-scoped read starts a host runtime, so demanding the whole topology started one per project at startup.
- Directory demand and refresh requests preserve path case after separator and drive-letter normalization. Case-insensitive sidebar membership keys stay inside the collection projection; sending those keys as paths creates duplicate directory stores and can address a different directory on case-sensitive filesystems.
- A never-bootstrapped directory is ready only after a complete global snapshot. Before that, the group shows global loading or failure, and Retry reloads the global list. An empty Chats zone with no folders hides its caption while ready or loading, so startup never flashes an empty section that often stays empty (leaving the Projects caption hidden too when no other zone sits above it); failures still show the zone and a row with Retry. When an empty Chats zone already holds folders, loading shows as a spinner on its caption and adds no row. Previously loaded groups stay ready during background polling. Directory failures and denied folder access still use forced bootstrap or native access recovery for the affected directory.
- The sync scheduler deduplicates, promotes, retries, and limits work. Sidebar components must not reproduce that lifecycle with mount effects.
- Hide speculative work when the sidebar/chat surface is hidden: message prefetch, Git/PR enrichment and subscriptions, search listeners, sticky-header observation, and archived-folder derivation stop. Paused work keeps its last result (branches, repository status) instead of clearing it, so reopening neither re-reads every project's Git status nor redraws the list without it. Once shown, the session row tree stays mounted while the desktop sidebar is closed: rebuilding and re-measuring it was the bulk of the reopen frame (`SessionProjectCollection`). The closed sidebar skips its rendering (`content-visibility: hidden` after the close animation, `inert`), so row-owned status, permission and unseen subscriptions still re-render rows on events but cause no style or layout work. The outer sidebar remains mounted, preserving UI state and authoritative directory refresh for an immediate reopen; deferred derived work reruns from current state when visibility returns.
- A mouse resting within 18 px of the window's start edge below the titlebar while the desktop sidebar is closed shows it over the chat (`useSidebarPeek` in `components/layout`). The edge is measured from document pointer moves; no element sits there, so nothing under it loses clicks. The column stays at zero width, so the chat does not move; the same mounted tree slides out with its rendering resumed and `inert` lifted, and counts as visible for the work above. It slides back once the pointer has been away for 300 ms, on a click outside it, or on Escape. A menu or dialog opened from it (anything with a popup role portalled outside `#root`) or an inline rename holding focus keeps it out until done.
- The sidebar does not subscribe its whole tree to the cross-directory live-session aggregate. Global create/structural/lifecycle snapshots drive rendered session metadata; the cached sync index only fills sessions not yet present globally and provides refresh fallback data. Row activity continues to come from the session-keyed live status index.
- Session selection does not invalidate the sidebar orchestration component. Each mounted row selects only whether its own session ID is active, while parent expansion, project selection memory, and neighbor prefetch run in small effect-only subscribers.
- A session's subsessions show until the user collapses them. The stored set holds the parents the user closed, so a parent that gains its first subsession opens with it, and a parent the user closed stays closed while it has subsessions. A collapse saved for a parent with none left is dropped, as an empty group's or folder's is, so the next subsession opens at once. Selecting or navigating to a subsession never changes that set. One set serves every list; a key carries the render context, so a collapse in the project tree neither invalidates nor changes a `recent` row. The stored key is `pialo.sessions.collapsedParents.v1`. The earlier key listed opened parents, so it is left unread and its entries are not migrated.
- `SessionTreeItem` is memoized with a comparator over the props it actually
  reads: the row list re-renders on every virtualizer frame while scrolling and
  on every model rebuild, spreading a shared props bag and a fresh
  `renderExtras` object onto each row, so identity comparison would never
  match. Sessions and secondary metadata compare by value; a scroll therefore
  renders only rows entering the viewport, and a model rebuild only rows whose
  session changed.
- The sidebar model flattens parent/child sessions into occurrence-keyed rows.
  `SessionTreeItem` renders one row with `renderChildren={false}`; it must never
  recursively mount descendants in the shared scroller. One preorder ID pool
  plus index ranges supplies hidden descendants to subtree selection without
  copying a descendant array for every ancestor.
- The grouped view is drawn as a file tree, with the shared parts of the Files
  and changes trees (`components/views/files/FileTreeRowParts.tsx`,
  `fileTreeRow.ts`) through `sessions/sessionTreeGeometry.ts`: 8px of row
  padding plus 12px per level, then a 14px disclosure slot, a 16px icon slot
  and a 6px gap before the text, landing at 52px at the start-edge gutter.
  Folder rows put their chevron in the same 14px slot and their 16px folder
  icon in the icon slot, so folder names share the session text column. An
  open worktree, space, archive, folder or session frames its children with a
  guide line under the centre of its icon slot, which turns toward the last
  child in a rounded corner (`sessions/SessionTreeGuides.tsx`).
  The row model works out each row's lines (`treeGuides`, from
  `computeSessionTreeGuides` over the rows' tree levels); a line runs through
  a child's own subtree only while a later sibling follows. Headers of
  projects and zones, Show more and status lines, and detailed zone rows are outside
  the tree and break every line. The lines draw over the row, so they show on
  its hover and selection fills, inside a box that contains the row's margins
  so neighbouring rows' lines meet.
  Folder labels share the project header's foreground colour and medium
  weight, so both container levels read alike above the resting session
  titles. Tree session rows are a little tighter than zone rows.
  An empty worktree group or folder (no sessions, no folders, nothing loading)
  shows no chevron, does not toggle, lists nothing under its header, and is
  always open: a collapse saved while it had sessions is dropped, so its first
  new session shows at once. A group counts as empty only once its sessions
  have loaded; before that it only looks empty, and the saved collapse stays. Collapsing a project or a worktree group, from its
  header or Collapse all, forgets its Show more state. The project
  header stays the sticky zone band above its tree. Root sessions and the
  root's folders sit at level 0; worktree, space and archive headers sit at
  level 0 with their folders and sessions at level 1; a folder's sessions sit
  one level under the folder, and subsessions one level under their parent.
  The slot holds the rotating chevron of a folder. An archive
  header holds its icon there and shows its chevron in its place while the
  header is hovered or focused; touch layouts keep the icon and toggle on a
  tap. A worktree's work row holds its branch mark there, a space's its instance
  icon (see Works). Its label therefore starts where root session titles start,
  and its sessions sit one level in. On a session row the slot holds the
  session's live activity mark (running or unread) so titles stay aligned
  across idle, running and unread rows; when the session also has subsessions,
  the slot shows the activity mark at rest and swaps in the rotating chevron on
  hover or focus (touch layouts keep the chevron in the slot and place the
  activity mark on the right), and idle sessions keep the chevron or stay
  empty. Worktree and space rows still keep their branch or instance icon in
  the slot and their live state on the right, so a running worktree never reads
  as a chat (maintainer, 2026-10-26). The move/rename spinner stays on the
  right before the time. Session rows use the
  one-line form of `SessionTimelineRowBody`: done hint, pin, any right-side
  status mark and the right-hand time slot (`renderSessionRowTimeSlot`). The
  slot stays empty while waiting on the user, shows the running or unread turn
  duration next, and otherwise shows a compact relative activity time when
  `showSessionTime` (`sidebarShowSessionTime`, on by default, per-surface) is
  enabled. Worktree work rows and draft rows render the same slot so the
  right-hand column stays aligned across all row kinds; hover fades the slot
  for row actions as before.
  One-line rows (sessions, worktree works, drafts) are 34px: the 20px
  line, 6px above and below, a 1px margin each side (`SESSION_ESTIMATE`). The
  one-line Chats, Pinned, In work and list-by-time rows (`'tree-chat'`,
  `'mixed-compact'`, session rows) take the same geometry at level 0,
  so titles read down one edge from the zones into the projects. Detailed
  rows have no slot: their live state stays on the right and
  their chevron swaps in for the second line's first icon. Session and draft titles rest a step below full strength
  (`tr-title-rest`). Everything
  else on a row (time, branch, counts, icons, a PR's number) is metadata in the
  muted text colour at full strength, never a fraction of it. Only the mark of
  a PR or an issue carries its state's colour; its number stays neutral. Session, worktree and space work
  and draft rows take the same faint hover fill; archive and folder
  headers take none, so a pointer moving down the
  sidebar tells sessions from their containers. Show more, empty and
  status rows carry the level whose text they line up with. Reveal controls
  and group status rows also carry the group's detailed flag, so both desktop
  and phone align them with two-line titles in a detailed project root.
  Chats, worktree contents and archive rows keep the tree column; flat rows
  keep their gutterless inset.
- A row's `depth` is its tree level as above, not its parentage. Do not read
  `depth > 0` as "this is a subagent".
- The existing `ScrollableOverlay` is the sole scroll owner. The shared row
  renderer measures variable-height rows, uses stable occurrence keys, keeps a
  bounded pre-initialization window, and pins editing, focused, and open-menu
  occurrences in its range extractor. The scroller publishes its DOM element
  through callback-backed state so virtualization activates after every mount
  without waiting for an unrelated render. Archived groups must not add a
  nested virtualizer.
- An unmeasured row is estimated at the measured height of a row with the same
  kind and render context (`sessionSidebarRowSizeKey`, kept without the
  trailing section gap) plus its own gap as measured, falling back to the
  model estimate. The virtualizer keys each row with its gap
  (`sessionSidebarRowVirtualKey`): a header gains or loses its gap as it
  closes or opens, and under its plain key the old measured height would hold
  until the resize observer reported, so the rows below hopped a frame later.
  The key carries the size key too: a row that turns between one and two
  lines (Detailed rows, a row gaining or losing its second line) starts
  unmeasured, because the virtualizer keeps the measured height of a row
  that is not mounted under its key, in the other mode's height. The virtualizer corrects the
  scroll position whenever a row above the viewport measures differently from
  its estimate, and those writes land in the middle of a scroll gesture as small
  jumps; rows of one key share a height at any interface font size, so after
  the first rows mount the estimates are exact.
- Sticky project/activity identity comes from model header descriptors and the
  first visible virtual index, which keeps the live current and adjacent header
  rows mounted. `CrossfadeZoneHeaders` uses their cached virtual layout offsets
  for the visual handoff. DOM sentinels and intersection observers are not used.
  The handoff moves the live header, focus included. Chromium scrolls a moved
  focused element into view, so after a click on a header every handoff threw
  the list back to that header and the sidebar would not scroll until focus
  left it; `moveHost` keeps the scroll position across a move that carries
  focus.
- Opening and closing a zone, project, worktree, folder or a
  session's subsessions animates like a reasoning block in the chat (200ms
  ease-out, `sessionSidebarDisclosure.ts` finds the block and
  `lib/motion/rowDisclosure.ts` holds the timing and keyframes the file trees
  share; a session row with subsessions
  carries `expanded` for it). The rows are flat virtual rows, so no
  container changes height: `SessionSidebarRows` compares each new row list
  with the one last drawn, and when exactly one header changed state with one
  block of rows right under it, those rows are clipped above a moving boundary
  and every row after them slides with it. A closed block is drawn as inert
  ghost rows at its old place until the motion ends; rows sliding in from past
  the virtual range stay mounted meanwhile. The block also fades: closing rows
  are gone by 60% of the motion, and an opening row comes up as the boundary
  uncovers it, solid once half of it shows. Clipped at full strength, a
  closing row stayed legible until the rows sliding up cut through it, which
  read as old content lingering over the new. An opening fade on a clock of
  its own (clear for the first 20%) left the first rows under the header
  empty while the rows below already slid away. Collapse all, search, Show more and
  live list changes do not animate, nor does anything under reduced motion.
  The phone's list is drawn by the same renderer and animates the same way.
- Shift selection and Ctrl/Cmd+A consume the model's logical row order. API
  session IDs are deduplicated only at the action boundary, after hidden
  descendants have been included. Selection is cleared on runtime switch and
  confirmed session deletion. Bulk destructive actions classify archive state
  from the model's current session records at action time, never mounted DOM or
  selection-time metadata. A confirmation owns an immutable ID and action
  snapshot; changed targets or archive authority require confirmation again.
  The current session map comes from unfiltered project sections, so collapsing
  a project or entering search cannot hide authority for an existing selection.
- A selection has one scope: a project (its worktrees included) or a zone.
  Every row Pinned, In work, a section or the list by time lists selects
  within that zone (`activity:<key>`, the zone's container key), nested rows
  and the sessions of a worktree work listed there included, so
  Shift ranges and Ctrl/Cmd+A stay inside it and an unselected row of another
  scope starts a new selection. A folded worktree or space work in a
  zone still belongs to its selection, and so do the sessions an open work
  holds back behind Show more or a folded folder: they enter the selection
  entries without rows (`rowKey` null), so Ctrl/Cmd+A takes them and leaves
  the work folded, while a Shift range spans rows only. A selected session shown again in another
  scope (its In work row and its project row) unchecks there and leaves the
  rest selected. Zone rows carried no scope before, and Ctrl/Cmd+A from one
  swept in every row of the sidebar. A zone scope owns no folders: Move to
  folder is not offered for it, and folder ownership stays the session's own.
- Rename drafts stay parent-owned, while editing and menu lifecycles are keyed
  by row occurrence. Duplicate In work, project, and folder rows never open a
  second rename input, and the owning occurrence remains mounted through menu
  close completion. `useSessionRowMenuState` keeps the shared open-menu key
  pinned until close completion while a local close request drives the
  controlled `open` prop; a controlled menu whose `open` follows the pinned key
  never closes, so its deferred rename never starts.
- Folder drops carry occurrence drag keys and owner-scoped targets. A drop is
  accepted only when the current model marks every owner scope complete and
  the source and target owner match. Archived rows and archived targets never
  accept drops. A session lands in the folder whose header is under the
  pointer at release, and nowhere otherwise (`sessionFolderCollision`); the
  nearest-target rule stays for the project header sort, where it picked a
  folder the pointer never reached. A row drags only when its owner has a
  folder that accepts drops (`SessionFolderOwnersProvider`): a drag with
  nowhere to land swallowed the click that started it when the mouse moved
  4 px during the press.
  A cross-project child keeps its display parent, while its folder menu, drag
  payload, bulk-selection scope (outside a zone, which keeps its own) and
  Tracker links use the authoritative owner of the child's own directory. The drop action resolves the current row
  occurrence and checks that owner again before any folder write; a rejected
  cross-owner or stale-row drop changes no memberships. Bulk folder actions
  require a resolved owner for every selected session, including managed Chats
  resolved from their chat root. Once resolved, folder actions include only
  sessions owned by the selection scope: a foreign descendant automatically
  included by subtree selection or Select all keeps its own folder memberships.
- Session rows allow vertical touch panning before the long-press drag activates.
  The TouchSensor owns movement only after activation; disabling touch panning on
  the whole row prevents quick swipes from scrolling even when no drag starts.
- `folders/SessionSidebarFolderItem.tsx` 为已挂载的折叠文件夹标题订阅后代会话的
  活动和未读状态，子会话的未读也会计入。后代会话行无需挂载。仅在文件夹折叠且
  未归档时显示这一汇总提示。
- One number sets the reveal of projects, worktrees, Pinned and the user's
  sections: they show that many works, that many more per Show more, and
  Show less folds back to it (`sessionBatchSize`, the profile setting
  `sidebarSessionBatchSize`, 3 to 50, set in the sections manager; the phone
  has no control and follows it). Unset, a project shows 7. A worktree spends one
  slot. Chats keeps its reveal of 3, and In work and the list by time list
  everything: In work is what is being worked on now, and the list by time is
  the whole sidebar (maintainer, 2026-11-14). A search shows every match in
  a zone. Show more and Show less share one row under the list, in the
  micro size so it reads as a control rather than a row: Show more while
  something is hidden, Show less once more than the first batch shows
  (maintainer, 2026-10-27). Reveal
  controls change the logical list, not the viewport's bounded mounted window.
  Show more carries the collapsed-header activity indicator after its label,
  covering only the sessions it hides, including worktree contents.
  Desktop and phone mount its activity subscriptions only while Show more exists.
- Archiving or deleting a session includes its host subsessions and linked review sessions on every surface. Forks and promoted `/btw` sessions stay active. Rows pass only their `parentID` descendants (`collectParentIdDescendantIds`); `collectSessionSubtreeIds` adds global action lineage from `stores/sessionLineage.ts`, including reviews linked by `originalSessionID`, even when a row renders no children or a review lives in another directory. Archive reaches active descendants below archived intermediates without restamping those intermediates; delete includes archived descendants too. Restore brings back archived subsessions and reviews, stopping at active intermediates. `sessions/sessionSubtreeActions.ts` owns the store calls, partial-failure toasts and exact-ID Undo. The project menu's "Archive all" includes descendants of each selected session in the same batch; its dialog and success toast count top-level sessions.
- Archiving one session never asks. The row's menu item, its quick archive button, the header's archive action and the phone's swipe archive at once and report through the toast, which carries Undo. An archive deletes nothing and Restore brings the session back, so a confirmation only added a click. Deleting a session from its menu or from the archive bucket still confirms, and so does any delete that carries subsessions. The Shift variant of the row's archive button deletes a session with no subsessions at once; the host opens the scope dialog only when it answers that the delete still needs confirmation. Archiving a selection confirms too.
- Subsessions belong to the agent run that spawned them, not to the user. They appear only nested under an active parent: the archive (sidebar bucket, auto folders and the Archive page) lists top-level sessions only, an archived subsession or one under an archived parent is hidden rather than promoted to a row of its own, and there is no restore for a subsession; it comes back when its parent is restored. A subsession whose parent is not loaded yet stays visible as a root.
- Folder membership may contain both a parent session and its descendants. Rendering treats only the highest assigned ancestors as folder roots because their normal session trees already include assigned descendants; persisted membership remains unchanged for cleanup and move semantics.
- Sidebar selection holds the clicked row's viewport position across navigation-driven sidebar updates. Wheel or touch input cancels the hold immediately, so programmatic compensation never fights intentional scrolling.
- Global session subscriptions are structural: create/delete, title, archive, directory, parent, and slug changes invalidate the tree. Recency-only `time.updated` changes do not trigger a rebuild, from the global cache or from the live child-store list: the collection subscribes only to the live sessions the global cache does not hold yet (`useLiveSessionsExcluding`), so a covered session's live bumps neither re-render the sidebar nor rebuild the structure. The separate lifecycle rank invalidates ordering only on `settled ↔ active` transitions, with root sessions ranked among roots and child sessions only among siblings of the same parent.
- The published worktree topology leaves out every checkout that holds a configured project in a sub-folder, as it leaves out checkouts that are configured projects (`partitionWorktreesByRegisteredProject` in `lib/worktrees/worktreeManager.ts`). For a project that is a sub-folder of a repository, the repository's checkout would otherwise show as a removable worktree whose delete dialog names the whole repository (issue #4666). The raw per-project lists keep that entry, because it ties a sub-folder project to its repository when one project's refresh replaces the buckets of the repository. The root-session `Move to worktree` menu does not offer that checkout either, unless the session is already there. Sessions in it outside every project folder belong to no project, like sessions in any folder that is not added: adding the repository root as a project shows them (maintainer decision 2026-10-11).
- A worktree Git still registers but whose directory is gone (`prunable` in `git worktree list`) stays in the topology with `worktreeStatus: 'missing'` and a warning icon on its group header. Its sessions remain accessible for manual movement or archiving through worktree deletion. Opening a session does not move it. The ordinary worktree delete action accepts a missing directory. Shift+click on the worktree delete button (it turns red while Shift is held) archives the group's sessions and deletes the worktree and its local branch without the dialog, never the remote branch, but only when a fresh status check finds no uncommitted changes and every commit already on the branch's upstream or, for a never-pushed branch, on the base branch the server compared it with (`aheadBase`, e.g. `origin/main`) or on another remote branch (`canDeleteWorktreeWithoutConfirm`); any other result, including a failed check or a never-pushed branch the server could not compare, opens the ordinary dialog. Topology discovery remains event-driven, including `session-created` and server `worktree-changed` control events, with no idle polling. A `session-created` event refreshes only the project whose root is the session's directory or whose known worktree holds it (`resolveProjectForCreatedSession`); any other directory, such as a new worktree nobody has listed yet, gets the full discovery, because a registered folder above it does not prove which repository it belongs to. After an instance switch the project list comes from the local cache, so discovery can run before the instance answers: projects whose discovery failed are discovered again once when the connection comes up. The worktree list and project-root caches are keyed by path, so a runtime switch clears them. The server sends `worktree-changed` after its own worktree create/remove and when a status or listing request notices that a repository's worktree set changed (see `packages/web/server/lib/git/DOCUMENTATION.md`); the event names every directory of that repository the server has seen, and the sidebar refreshes each registered project among them once, bypassing the 30-second list cache. A worktree this client created and is still bootstrapping keeps its `pending`/`invalid` status through that refresh. Hosted mobile and the desktop mini chat handle the same control event through `lib/worktrees/worktreeTopologyRefresh.ts`.
- A worktree this client is removing shows it on its row, from the user's confirmation until git answers: a spinner replaces the branch icon, the row dims and its delete action hides. The desktop's and the phone's work rows (Pinned and In work) and the phone's project-edit worktree list all read `lib/worktrees/worktreeRemovalState.ts`. The row leaves with the topology once git confirms. It does not fade out: the server's `worktree-changed` refresh drops it as soon as the removal finishes, which would cut any exit animation short. A failed removal clears the state and the row returns to normal beside the error toast. Removing the files of a large worktree takes tens of seconds, so the spinner stays for as long as the deletion runs, never shorter. Another window removing the same worktree shows nothing until the topology refresh drops the row.
- Opening the root-session `Move to worktree` submenu force-refreshes the owning project's worktree topology so externally created worktrees appear without a full reload. While that refresh runs, the menu keeps the last known primary/linked topology visible; if the refresh fails, the stale topology remains and the load failure state stays explicit. Failure cleanup never removes or manages an existing destination worktree. The owning project resolves from the row's project id, then from the session's directory, then from the session's worktree metadata `projectDirectory` — the last step keeps sibling destinations listed for a restored session whose own worktree directory was deleted.
- Move session… is `Another project…` at the top of the session menu's `Move to` submenu, and a plain `Move session…` item where there are no worktrees to list (Chats); the composer's row offers it when the folder is gone (`MoveSessionDialog`). It lists the projects in sidebar order, the current folder disabled, then Choose folder…, which adds the picked folder as a project through the ordinary dialog and moves the session there. The session and its subsessions move, files stay, as in every session move. Subsessions, archived sessions and sessions in an isolated space have no menu entry; a subsession's composer row moves the tree from its root. Chats use the same entry.
- Unarchiving a session whose directory the server confirms missing (its worktree was removed while it sat in the archive, by this app, by hand or by git) moves it, with its subsessions in that directory, to its project root (`lib/worktrees/relocateRestoredSession.ts`, maintainer decision 2026-10-02). The host cannot run a prompt in a missing directory, while `session.move` works from one and appends a `location-switched` record that tells the model its working directory changed. The project root comes from the same ownership index as grouping (directory first, then host project metadata), so it survives a restart. A toast names the cause, the missing folder, not an action of this app. An unknown availability answer, an unresolved project or a missing project root leaves the session where it is; a rejected move shows an error toast.
- CLI/server-created sessions use the low-frequency Pialo control event stream to refresh only the created session directory. The same event re-lists the worktrees of the session's project, or of every project when the session's directory is not a project root or a known worktree, so a newly created external worktree gains ownership without a view reload; it does not re-enable broad session or streaming subscriptions.
- A successful restore on the current runtime promotes only the session's ephemeral list-order rank. It does not change timestamps or live status, and it resets on a runtime switch.
- `useProjectRepoStatus` reads Git status once per project path while the sidebar is visible. A change to the project list that adds no path (collapse, rename, color, last opened) reads nothing; an added project reads only its own status; a failed read is retried on the next list change. New paths are prefetched through `GitAPI.prefetchProjectStatuses` while the store joins each directory's own promise. The HTTP adapter streams each completed directory into its cache and store without waiting for the batch. Hiding the sidebar preserves its known paths; showing it re-ensures them, and switching runtime starts over.
- Structural updates rebuild grouped nodes only for projects whose local sessions, worktrees, repository state, branch, or worktree-ordering ranks changed; unchanged project sections preserve references so memoized group/session descendants skip the update wave. The grouping builder therefore keeps its identity across inputs the section cache compares per project: it reads git branches and lifecycle ranks at call time, and keeps the session ownership map while every session's scope directory is unchanged (the ownership index itself is rebuilt on any session-list change). Without a search query every group shares one empty search-data map, so a rebuilt section does not invalidate the others' group headers.
- Empty successful lists, unresolved loads, and failed loads are separate UI states. Failed groups expose Retry and retain prior data.
- List loading and workspace initialization have separate states. The spinner follows only the list queue; config, MCP, LSP, and live-state recovery cannot keep a successful empty list spinning. A core initialization failure has a separate localized notice and reuses the retry/native-access actions without clearing loaded sessions.
- Directory permission failures remain visible even when stale sessions are retained. Flat groups inspect every represented root/worktree directory; local Desktop may open the native picker for the exact failed directory, while other runtimes keep the ordinary Retry action.
- Pins and folder assignments are not pruned from the first startup snapshot or from optimistic mutations. Confirmed local deletion and routed external deletion clean immediately; a later authoritative omission after an established baseline covers missed external delete events.
- Pending-permission/question row badges ride in the meta cluster at the row's end with the time and status and stay visible on hover and while the row menu is open; hover actions overlay only the title's tail.
- A row's menu (session, worktree, run, project header) is its right-click menu. With a mouse there is no "⋯" button for it: it only repeated the right click and took room the title fades under. Touch screens keep the button: always shown in touch layouts (`alwaysShowActions`: the phone surface and tablets), and revealed like the other row actions on a touch screen elsewhere, such as the desktop app on a touch laptop (`pointer-fine:hidden` hides it for a mouse). The hover reserves count it only where it always shows, since a hover comes from a mouse. From the keyboard, Shift+F10 on a focused row opens the same menu under it (`components/ui/contextMenuKeyboard.ts`, wired into `ContextMenuTrigger`); Mac browsers do not turn that key into a right click themselves. The reserve the hover actions take is counted from the buttons actually shown.
- Hover-revealed actions on session rows, worktree headers, drafts and project headers swap in at once, without a fade; they do not re-lay the row out. On session rows, worktree rows and drafts the actions overlay the title's tail only, inside the title box before the metadata, so time and status stay in place while the pointer is on the row; project header actions overlay the label's tail. The title or label's tail fades away under them through the `tr-actions-mask` utility (`index.css`): the title box is an `@container`, `--tr-actions-reserve` says how far the actions reach in from its end edge, `--tr-actions-inset` how far the masked text starts from its start edge. A title whose own direction differs from the interface (`dir="auto"`) starts under the actions, so it takes `padding-inline-start` of the reserve instead of the fade. Reserves, insets and the mask's own gradient stops are rem so they track the interface font size, and the mask multiplies reserves and insets by `--padding-scale` because the buttons and offsets they describe are spacing tokens that grow with the density setting; a pixel reserve would stop short of the buttons at larger sizes and let the title show through. The hover actions are 24px buttons; the session row spaces them by 4px and reserves 24px per button plus the gaps (`1.5rem`, `3.25rem`, `5rem`, `6.75rem` for one to four), while the worktree row keeps its 2px gap. Change a reserve whenever an action's size, count or offset changes. Only permanently shown actions (`alwaysShowActions`) take layout room.
- Tooltips that list PRs or issues (session rows, timeline PR badges, worktree headers) render them as links through `sessions/SidebarRefLinks.tsx`. A link into a repository that is none of the project's names it after the number (`#118826 · dotnet/runtime · Completed`), since numbers are per repository; the repository is the part that truncates, and it is asked only while the tooltip is open. The chat's Context sources rows name it the same way (`useOutsideRepository`), where the title is what truncates. The PR badge and header tooltips close 750 ms after the pointer leaves, so the pointer can travel in; the whole-row tooltip closes at once and relies on the popup staying open while the pointer heads into it. The row and header action buttons sit in their own `TooltipProvider`: the pointer crosses them on the way, and a same-group tooltip would replace the open one at once. Every row has the whole-row tooltip, opening to the right (title, time, project, branch, links, recap); every other tooltip on a row, a header's folder name included, opens above its element (`sessions/RowMarkTooltip.tsx` for status marks), so it never covers the neighbouring marks and actions. A session menu item that opens a submenu explains itself only while disabled: the hint would cover the open submenu.


## Project action indicators

`SidebarTerminalActivity` shares terminal discovery with the project action views and the
terminal panel while the sidebar is visible. One server listing covers all directories, including
collapsed projects. The sidebar keeps that loop running only while a project action is
known to be running anywhere; with nothing running it lists once on mount, to pick up
runs another client started, and then stays quiet so an idle sidebar costs no polling. It preserves local mutations newer than the listing and keeps known
state on failure. Terminal discovery is separate from host session bootstrap.

`DirectoryActionIndicator` reads only its directory's terminal metadata. Output chunks and
unrelated directories do not rerender it. It displays a static `pulse` icon in `status.info`
for live project actions, including auto-discovered commands. Persisted idle tabs and ordinary
interactive terminals do not indicate activity. This indicates process activity, not server
readiness.

Grouped views show the icon on project-root and worktree headers. Flat project views show
it on the project-root header and on sessions in linked worktrees. In work shows it on every
session with an active action in its own directory. Archived buckets do not show action
indicators. Indicators stay inside the existing row/header action-padding boundary, so
hover, keyboard focus, and always-visible action buttons move them left without hiding them.

## Decisions

### Why a finished turn does not move a row

A turn ends in the background: a subagent finishes, a background command
drains, or a reconnect settles a status that was still running. Promoting the
session on that settled edge put a row the reader had not touched at the top of
the list, and a click aimed at the old position selected a different session.
The rank now moves on the edge into activity only, and a row keeps the place it
took when the work started. The host stamps the end of the turn onto the
session's `updated` and `idle`, so an authoritative snapshot must not raise a
live rank either; it raises only the baselines of sessions that have none.
Rejected alternative: promoting on both edges, which made "most recently
finished" read as "most recently used".

### Why the rows freeze under the pointer

Ranks arrive from the status sync while the reader is aiming at a row, so the
list re-sorted under the pointer and a click landed on whichever row moved into
that slot. `holdSessionOrder` freezes the rows already on screen while a mouse
pointer is inside the list, and a row that appears meanwhile keeps its own slot
in the new order. The project order and the time order keep separate snapshots,
because the time order deliberately leaves pins out and reusing the pinned
snapshot would lift pinned rows as soon as the pointer entered. Children and
managed Chats are rebuilt from the frozen order, since the row model renders
subtree children in the order the node carries.

The freeze ends on every way the pointer stops being a reliable witness: leaving
or cancelling, the sidebar hiding, the window losing focus, the tab hiding, and
any pin change the reader made on purpose. A portal that closes over the list,
Switch app and a collapsed sidebar all drop `pointerleave`, which once left the
order frozen until the pointer re-entered. Rejected alternative: freezing with a
timer, which either expires while the reader is still deciding or keeps the
order stale after the pointer left.

### Why row text has three levels and metadata is never faded

A row's text takes three levels: a title that needs the user (full strength,
semibold for news), a title at rest (`tr-title-rest`, halfway between body and
muted text), and metadata (the theme's muted text colour). Metadata used to stack opacity on top of the muted
colour (`/40` to `/80`, eight levels across the sidebar); at `/50` the time and
branch measured 2.4:1 in Pialo Dark and 2:1 in Light, under the 4.5:1
readable minimum. Themes already keep the muted colour readable on their
canvas, so a fraction of it undoes that. Resting titles moved up a step so
they stay above metadata that is now full muted. The step is a mix of the two
colours, not body text at 80%: light themes keep body text soft, and at 80% it
measured at most 0.11 above muted, and often below it, in every built-in
light palette. Archive labels and the phone's folder labels take
`tr-group-label`, three quarters of the way to body text, for the same
reason: at 85% of body text they fell under the resting titles they contain in
every light palette. The desktop folder label and the project header both
take full foreground text so the two container levels read the same.

### Why hover actions appear without a fade

The actions and what they cover swap in one step. A fade on every pointer
pass over a list reads as lag, and the mask under the title already keeps the
swap from jumping.

### Why the header uses the row's session menu and not its own

The header's tab menu was once a separate copy. It drifted: no Pin or Track,
a one-step Move to worktree, another name for Mini Chat, and fewer items on
an inactive tab. A header tab and a sidebar row are the same session, so
there is one menu. A surface supplies only what it alone knows, and an item
added to the menu reaches every surface at once.

### Why the session menu groups the way it does

The menu reads top to bottom as: where else to open it, its name, how it is
marked and where it lives, what leaves the app, and removal. Similar items
share a submenu only when there are two or more of them. The side panel is the
only secondary open target, and Markdown is the only export, so both read as
plain items; a submenu of one only adds a hover.

### Why the session menu takes no new items

A session row's menu is already as long as it should be. A new session-level
action goes where actions of its kind already live, such as the chat's
work-status panel (`components/chat/work-status/`), and not into the row menu;
a "Link PR" entry there was turned down for this reason. Keep warm, and Take
over on an agent's worker session only, are the items added since, because the
maintainer asked for those placements. Add a menu
item only when the maintainer asks for that placement.

### Hierarchy ideas that were tried and rejected

These came up while making the list read less cluttered, and the maintainer
turned each down. Propose one again only with a reason that is new.

- A "main" header over the project root's sessions: a level of hierarchy that
  made the list more complex. Root sessions sit directly under the project
  header.
- Project and zone headers as full-width tinted bands with hairlines, as
  collapsible sections look in other apps: tried in the running app and
  reverted. Headers are set apart by space and label weight (see "One view").
- Grouping In work by state (running, waiting, idle): the lifecycle order
  already lifts a work when a turn starts and when it finishes.
- Naming a worktree row after one of its sessions: see "Works", a worktree is
  named by its task or branch.

### Why every project list follows the sidebar's sort and has no sort of its own

The maintainer decided (#4829) that a project sits in the same place in every
list, so Settings, pickers and dialogs take the sidebar's project sort and
offer no control of their own. The Settings project selector sorted A to Z on
purpose before; that is replaced. The hook recomputes "Recent" from the global
session list instead of reading the order the sidebar last drew, because the
sidebar is not mounted on every surface (the phone drawer while closed,
another window).

### Why one view replaced Tree and List

Tree grouped sessions by worktree and List grouped them by project or time,
and neither said what the user was working on: a worktree was a folder of
sessions, and the reviews, forks and dispatched sessions of one task were
separate rows. The maintainer chose one view whose row is the work (a worktree
or a session in the project root with what grew out of it), named for its task,
with the grouping as its only choice (2026-10). Rows default to one line with
no project icon so the title keeps the space; the right-hand time slot carries
running/unread duration or an optional compact relative time, while the tooltip
names the project and full date.

### 为什么侧边栏相对时间共用右侧耗时位并跨语言使用统一短单位

会话行、Worktree 工作行和草稿行复用同一个右侧时间位，按「等待确认留空 → 运行中或未读耗时 → 空闲相对时间」互斥切换，不再另起一列或抬高行高。运行中代表此刻、未读绿字延续已有的回合耗时反馈，读完后自动回落为灰色相对时间，鼠标悬停时随元信息一并淡出给快捷按钮让位。相对时间跨所有语言固定输出 `55m`、`12h`、`5d` 这类 2 到 3 字符的英文短单位（带 `dir="ltr"`），避免中文等本地化单位在窄侧边栏里额外挤占标题宽度；同时把 `useMinuteTickerNow` 订阅限制在 `SessionRelativeTime` 叶子组件内，并在 `useDurationTicker.ts` 中为分钟级订阅按下一整分钟边界独立调度（不拉起 1 秒轮询），同时由 `SessionSidebar` 用 `<PauseClock paused={!isVisible}>` 在侧边栏收起或移动端抽屉关闭时暂停时钟，重新展开时立即同步当前时间。开关关闭、等待用户或展示实时耗时时不挂载该组件，保持零订阅开销。

### Why a project lists a worktree's sessions and not a worktree row

The first version drew a worktree as a block of its own under the project,
after every session of the project root (a worktree with the newest session
sat under Show more, below sessions days old). The maintainer then made it a
work row placed among the project's sessions by its latest activity
(2026-10-24), with a collapsible group of its own. That row listed the
checkout even when it held no session, and a project with three worktrees
filled with rows that said nothing about the conversations. The maintainer
chose (2026-11-23) to list a worktree's sessions directly in the project and
mark each with the worktree icon before its title; the branch name stays in
the mark's tooltip. The worktree keeps its work row where it is tracked as
work: Pinned and In work. The rejected alternative was keeping the row only
for a worktree with sessions: the list would still mix two kinds of rows, and
the empty checkout was the loudest one.

### Why the phone draws the desktop's rows and not its own list

The phone had its own list, built in its drawer: Tree and List views, worktree
groups, its own In work, per-folder drafts. Once the desktop listed works, the
two answered differently what the user was working on, and every change to
works had to be made twice. The maintainer chose (2026-10-24) one model for
both, with the phone's rows for a thumb: swipe instead of hover and menus,
the chevron always shown, two lines by default. The phone keeps its own
renderer rather than the desktop's rows, whose hover actions, menus and
drag-and-drop a touch screen cannot use.

### Why tree guides end in a corner at the last child

The Files trees draw one straight guide per ancestor level down every row.
The session tree frames a group instead: the line starts under the open row
and stops at its last child with a corner, so where a worktree's or a
session's children end reads at a glance, and a long tree is not striped by
lines that run through rows they do not belong to.

### Why a dragged project or section folds the list, and not a drop line

Rows drag the way a flat list of tabs does: the whole row lifts after 4 px of
mouse travel or a 200 ms touch press, a press on a button or switch in the row
works that control instead (`rowDrag.ts`, the row's own toggle carries
`data-row-drag`), a copy of the row as it was drawn follows the pointer up and
down only (`RowDragPreview`, `keepRowInList`), and a drop lands at once with no
flight back. Projects and sections are blocks of rows in one virtual list,
though, and a header sorted among its siblings left its rows behind, so the
other headers slid over them. The maintainer chose (2026-10-31) to fold the
list while a project or a section is held (`list/blockDrag.ts`): every project,
and for a section every section too, shows its header only, so the headers
slide past each other as single rows do, and the rows return on drop. A drop
line over a still list was the alternative: steadier, but nothing makes room.
The fold waits until the drag has measured where the header was picked up, or
the copy would start from the folded place; the held header stays where it is
on screen as the list folds, and where it was let go as the list opens
(`heldRowRef`), or where it was when let go in its own place. While sections
fold, Projects keeps its caption even with nothing above it, so a section can
be dropped above it. A project in a group of projects sorts the group's own
order, kept in the section, whatever the projects' sort; Projects sorts by
hand only when sorted manually. Session rows only drop into folders: their copy
follows the pointer, and nothing makes room.

### Why the list keeps the row the user sees and not the scroll position

Rows above the viewport changed and the scroll position stayed, so whatever
the user was reading slid away. Turning Detailed rows on or off changed the
height of every row at once: with 360 sessions and session 108 at the top,
Compact showed session 21 and Detailed after it session 142, since the
shorter list clamped the position at its end. A session an agent created in
the background pushed the list down a row, five of them five rows. On every
rows change that is not the user's own (`isSessionSidebarUserChange`),
`SessionSidebarRows` finds the row under the line just below the pinned zone
header (`getPinnedZoneHeaderHeight`), at the scroll position read before the
new rows reached the DOM, and scrolls so it sits there again. A row that
changed height keeps the same share of it above the line, not the pixel
offset: a pixel offset into a 51px row can lie past the end of the same row
at 32px, and a round trip through Compact then landed a row away. The line
sits under the pinned header because the row at the scroll top is hidden by
it; anchored there, the first row the user sees moved by 20px.

The row under the line is skipped when it moved elsewhere in the list (a
session that became active and went to the top, with its open subsessions;
a project sorted by recent activity that went above): following it would
scroll the list away. What stayed is found in two steps, each the longest
run of blocks whose new positions keep their old order, so whatever is left
out is the fewest blocks that moved. First sections, a project or zone with
everything under its header; a tie goes to the section on screen, since a
project going above it and it going below that project are the same change.
Then works inside the sections that stayed, a session or run with the rows
open under it and every other row on its own. The anchor is the first row of
those on screen. Rules tried before this followed what moved: checking the
row above a subsession (its parent moved with it), taking the shift most
rows on screen share (an open tree filled the screen), and the longest run
counted by rows or by works across projects (an open tree or a larger
project outvoted what it jumped over).

What the user does to the list keeps its own behaviour: a header opening or
closing (it has its motion), Show more or less (the new rows show where the
control was), subsessions shown or hidden, a search, projects or sections
dragged into another order. Most are told apart by what the user sets on rows: open or
closed, the count Show more asked for (`requestedCount`; `currentCount`
also moves as sessions arrive). A row that offers nothing to set is left
out: a session gains or loses its chevron, and an empty group or folder is
always open, as sessions come and go. A changed project order looks the same
whether the user dragged it or projects sorted by recent activity moved on
their own, so the drag says so itself: `SessionProjectScroller` names the
header it holds (`heldRowRef`), and the next change of the rows keeps that
header where it is on screen instead, with no disclosure motion. A project moving above the viewport on its own is
anchored like a session doing so. A hidden list (the phone's while projects
are reordered) keeps nothing. The sidebar never scrolled to a session the
user opened or created, and still does not; the phone's drawer brings its
row into view after the anchor (`scrollRequest`).

### Why the stored draft keeps only the attachments its text cites

Deleting an attachment chip removes the `[name]` text and nothing else, so
the stored draft kept a file the composer no longer showed. Reopening it
appended the citation back (`withMissingCitations`), so the row stayed in the
list as "a draft with 1 attachment" and the chip returned. The send path
already decided by the text (`attachmentsToSend`, which also covers inline
comment screenshots), and the draft now stores exactly that set: removing the
citation with all the text discards the draft, and removing it beside other
text stores the text without the file.

## Nested folders

### Invariants

- A child folder's row sits one indentation level deeper than its parent folder's row. Its sessions and worktrees take the row's depth plus one.
- A folder row shows its own name. The parent path is not printed beside it.

### Why the depth comes from the folder tree

The row model renders folders before their children, so passing the parent's depth down the recursion keeps every row's indent in one place. Building the label from the parent name made a deep tree read as a path instead of a tree, and duplicated a name the row above already shows.
