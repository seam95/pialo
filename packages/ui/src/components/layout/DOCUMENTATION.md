# Layout

## Ownership

This module owns the shared layout's header, session sidebar, workspace zone
frames, file tree, project-action controls and extension hosts. The tab store,
its scopes and seeding belong to `stores/DOCUMENTATION.md`
(`useSessionTabsStore`); surface implementations own their content and editors.

## Titlebar left controls

`TitlebarLeftControls.tsx` renders the titlebar's left button cluster: the
sidebar toggle, then a permanent search icon button that opens the command
palette, then the New session button when session tabs are hidden. Keeping
search between those two keeps its position stable when New session appears
or disappears. The cluster measures itself and publishes its width through
`titlebarControlsWidth.ts`, which `SidebarTopBar` reserves before the
sidebar's own Customize and display controls, so the search button never
overlaps them.

This search button is the one visible icon entry to the command palette: the
right header cluster no longer renders a standalone search icon (`Header.tsx`),
while `HeaderOverflowMenu` (`···`) keeps its search menu item. Putting the
button in `TitlebarLeftControls` rather than inside the sidebar keeps search
reachable when the sidebar is closed.

## Context panel file tab menu

The menu of a file tab in `ContextPanel.tsx` acts on the right-clicked tab,
including when it is inactive. Copy relative path uses the current project
directory (`contextPanelPaths.ts`, which also labels same-named tabs); reveal
shows only where the file tree offers it (`files.revealPath` outside a browser
client).

## Context panel file tabs

`ContextPanel` owns the open-file strip in each workspace zone. Its editor mounts `FilesView` in editor-only mode, which omits that view's own tab row. The file strip enables `SortableTabsStrip`'s `scrollWithWheel` option, so a regular vertical mouse wheel reaches tabs past either edge without changing the open file or showing a scrollbar. Other context panel tab modes keep their existing wheel behavior.

## Context panel session tabs

The chat and subagents zones hold two kinds of tabs. File, Git, diff and
terminal tabs belong to the directory. `session:<id>`, `btw:<parent>`,
`pi-subagent:<parent>:<child>` and `subagent-session:<child>` belong to one
main session through `ownerSessionId`; the tab strip, zone active tab, panel
body, rail and digit shortcuts all resolve the same visible set
(`useContextPanelSessionScope`). Switching the main session saves the old
panel view and restores the new one before paint, so another session's tabs
never render or take focus.

The subagents tab strip holds only detail tabs; there is no standalone
summary tab anymore. The tools home view lists the session's subagents and
background tasks directly beneath the tool entries (running first, up to 3
rows each with "View all" expanding subagents in place and opening the full
tasks tab for background tasks), keeps pending permission/form cards and retry
above the subagent rows, and opens each row's detail tab in the right panel.
A pi detail renders `PiSubagentChatPane`, an archived read-only child renders
the pinned `ChatView`. `/btw` renders `BtwTabView`, which mounts its own
composer for the empty draft and returns to the fixed session view once the
fork exists.

## Context inspector

`ContextSidebarTab.tsx` 是上下文面板的主体，顶栏用 `SortableTabsStrip`（`active-pill`、`intrinsicWidth`、`pillSize="toolbar"`）在「概览」与「轨迹」之间切换。概览由 `context-inspector/ContextOverviewTab.tsx` 的三张卡组成：当前上下文、用量与趋势、局部活动；运行轨迹在 `context-inspector/TrajectoryTab.tsx`，纯数据模型集中在 `trajectoryModel.ts`、`trajectoryTimelineModel.ts` 与 `trajectorySearch.ts`。

### 数据来源

- 会话累计严格来自 `session.getStats`，最近一步来自服务端 `trendSteps` 的最后一项。拉取失败时显示 `--`，不回退累加前端尾部消息。
- 窗口构成优先使用服务端 `session.contextBreakdown`；缺失或失败时退回 `contextBreakdown.ts` 的内容估算，只展示能分辨的粗分类。
- 轨迹视图直接从已加载的 `records` 与 `serverBreakdown.trendSteps` 实时投影出 7 类记录、请求编号和累计用量；`session.contextRequest` 仅在用户点选「系统」记录或切到工具「Schema」页签时按需拉取，概览与关闭的面板都不发这个 RPC。
- 文件排行、命令列表与事件只覆盖已加载消息；`stats.totalMessages` 大于已加载条数时标注「最近 N 条」。
- 家族内容作为活动卡的局部页签，只在存在父会话、子会话、Pi 子智能体或待注入备注时出现。

### 顶栏与自动压缩

停靠模式把双视图切换、标题与模型名放进 `ContextPanelHeaderToolbar`；容器宽度由 `@container/context-header` 控制，窄于 36rem 时隐藏标题与模型名。非停靠模式在正文第一行渲染双视图切换与标题。面板不提供页面内手动压缩按钮。概览三张卡统一使用 `tr-raised` 与 `--surface-elevated` 的升起卡片层级，去掉嵌套灰底块与重复迷你进度条。当前上下文卡在顶部显示主 Token 数字（`typography-metric-hero` 与 `NumberTicker`）与占用百分比胶囊，进度条的自动压缩触发线上下探出轨道，下方单行展示剩余空间与距自动压缩余量；悬停进度条段或分类行时，顶部主数字原位接管显示该分类的 Token、名称与占比，移出恢复总量。自动压缩开关、预留缓冲、上次压缩日期与直达 `behavior` / `sessions.compaction-auto` 的设置入口收拢在卡片底部单线底栏。

### 趋势、局部活动与微交互

用量与性能卡采用无十字边框的留白数字带（`@container/usage-card` 宽屏 4 列、窄屏 2 列），主指标使用 `typography-metric-value` 与 `NumberTicker` 响应「会话总计 / 最近」切换，并在趋势区提供「图表 / 步级明细」切换。图表把「自适应缩放 / 按窗口上限」收拢到图例栏右端，悬停或聚焦柱子时在图例栏原位显示该步的紧凑指标读数条，避免浮窗遮挡柱体。局部活动卡使用带底部滑动指示线的下划线页签，将文件、命令、事件与家族条数直接内嵌到对应页签中。分段控件滑块由 `useSlidingIndicator` 驱动（并共享给设置页 `SettingsChipTrack`），标签借 `.tab-label-stable` 伪元素占位消除字重变化引起的宽度抖动。

### 运行轨迹检查器

- 工具栏固定单行（28px），提供「时长」（等宽操作 / 按实际耗时并压缩空闲间隙）、「轮次」「调用」「子调用」三级折叠开关和覆盖已折叠子调用的实时搜索框。
- 顶部三泳道时间线（输入 / 模型 / 工具）始终保持从左到右的时间轴方向（`dir="ltr"`）。模型条带在存在首字时间与结束时间时切分首字延迟与解码生成两段，悬停 500ms 展示精确时间与分段耗时；左键点击色块选中并滚动到记录，左键拖拽框选闭区间过滤账本，滚轮以鼠标位置为锚点缩放，右键单击清除选区，放大后按住右键拖拽平移。运行中记录仅绘制起点标记，不伪造实时耗时条。
- 账本默认从已驻留 `records` 尾部 50 条派生，但请求编号与累计用量覆盖完整驻留窗口。点击「加载更早的历史」或滚近顶部时先展开已驻留前缀，耗尽后再通过 `SessionMessageLoader.loadOlder` 请求上一页历史。宽屏未打开详情且可见行达到 100 行时启用 `@tanstack/react-virtual` 虚拟化；所有 DOM 监听、滚动尾部跟随、补页锚点补偿与时间线手势均收拢在 `packages/ui/src/hooks/useTrajectoryController.ts` 与 `useTrajectoryTimelineInteraction.ts`。
- 面板用 `ResizeObserver` 测量内容宽度，`>= 720px` 时挂载可拖拽调宽的左右分栏（支持双击复位、键盘调节、RTL 镜像与关闭详情全宽浏览列表）；更窄时点击任意行或请求按钮在原行展开同一份 `TrajectoryDetailPanel`。代码执行工具（`codemode`/`execute`）在详情中提供语法高亮源码、换行开关、`{}` 原始 JSON 切换与复制；计时页签支持点击开始时间在本地时间与 Unix 毫秒时间戳间切换。

### 为什么运行轨迹以纯前端投影为主而不默认拉取完整请求

`session.contextRequest` 需要服务端附着并构建完整投影帧。轨迹视图直接消费已驻留的消息记录和 `trendSteps`，切到「轨迹」即可零等待查看全会话时序与流式变化，只在查看「系统」提示词/工具目录或单个工具 `Schema` 时按需调用一次 `session.contextRequest`。

### 为什么宽窄布局只挂载一份详情

同一份详情在左右分栏和行内展开里渲染两次会让复制按钮、标签页状态与滚动位置各有一份，并且让窄屏也保留一个不可见的右栏。用 `ResizeObserver` 选一种布局、只挂载一份详情，切换宽度时状态跟随同一个组件。

### 为什么跨视图焦点只消费一次

从概览点进某条命令时，用户要的是那一条结果；快照后续刷新不应把选中项拉回旧目标。父组件保存一次性目标，轨迹控制器在自动扩容窗口并展开祖先折叠后立即清空，之后的刷新保留用户当前选择。

### 为什么工作区面板采用底板内嵌圆角卡片与外置拖拽层

贯通全屏的 1px 直线分割让主界面形成生硬的十字网格。改为共用 `bg-sidebar` 底板并用 6px 间隙承接 12px 圆角面板后，层级无需重边框就能看清，同时完全基于不透明四级中性色，不依赖毛玻璃或透明窗口。把圆角裁切放到 `ContextPanel` / `BottomTerminalDock` 的内部包装层而非 `<aside>` 根部，是因为 `WorkspacePaneSizer` 需要跨出边界停在 6px 间隙里并在拖拽时浮出尺寸徽标；直接把 `overflow-hidden` 写在 `<aside>` 上会裁掉拖拽热区与提示。

### 为什么会话累计不累加已加载消息

长会话只加载尾部消息，累加它们得到的数字会远小于真实累计值，而界面上没有任何标记能让用户看出这一点。权威值失败时显示 `--`，比一个看起来合理的错误总数更诚实。

### 为什么家族占用条只来自真实 contextUsage

每个子会话都请求一次上下文拆解会放大 RPC 与内存占用，而多数子会话没有实时读数。没有读数时只显示状态、时长、累计 Token 和成本，不画空进度条。

### 为什么对话拆分在服务端配平

前端逐条估算的取整误差会让四项之和对不上 `messages` 总量。服务端以权威总量为目标配平，前端因此可以直接展示完整拆解。

### 为什么概览用悬停原位接管大数字与图例栏读数替代悬浮卡片

右侧工具栏在常规宽度下只有 330px 到 520px，柱状图上的大浮窗会直接遮挡相邻柱体并随鼠标左右跳位，进度条和明细行各画一条迷你进度条也会重复编码同一份占比。将悬停读数收拢到当前上下文顶部大数字位和趋势图上方固定图例行后，指针经过每一项都能立刻看清细节，且不会遮挡图表或抖动卡片高度。

### 为什么数字滚轮只在数值变化窗口内挂载过渡列

给每个数字位常驻渲染 0 到 9 十个隐藏节点会成倍增加 DOM，并污染 `textContent` 与选区复制。`useNumberTicker` 仅在值变化后的 320ms 过渡窗口内对变动的数字位挂载两格滚轮列并播放 `transform`，静止和开启减少动态效果时退回单一文本节点。

## Header session tabs

`SessionTabsStrip.tsx` is the header's horizontal working set of sessions, in
the web and desktop header while `sessionTabsEnabled` is on.
关闭 `sessionTabsEnabled` 时，`Header.tsx` 显示会话标题。

- A click in the session list opens a preview tab that the next click replaces. The session menu's `Open in` -> `New tab` opens the session as a kept tab, the same as a double-click on the preview tab or a sent message; the item hides when the session already has a kept tab in the tab set on screen or is archived, and for a session kept in another project's set it switches to that tab.
- The store keeps ids and order only. An id whose session is not in the
  loaded list stays stored and does not render, so a partial session list
  never destroys the working set.
- Every tab has the same fixed width (`w-44`); tabs that shrink as more open
  were considered and rejected by the maintainer. Overflow scrolls, with an
  edge fade while tabs hide behind it.
- A long title fades out at its end (`.session-tab-title` in `index.css`)
  rather than ending in an ellipsis, which read as clutter next to the state
  mark. 仅外层 `.session-tab-title` 负责裁切标题，并通过上下扩展遮罩内边距配等量负外边距为字母下伸部留出空间且保持居中。标签可见时顶栏使用 `--surface-muted`，激活标签是 `--surface-elevated` 的 8px 圆角浮片加 `--tr-elevation-raised` 阴影；未激活标签图标降饱和并降低不透明度，标题渐隐在末端留出 4px 缓冲；末尾的 `+` 与标签同高 28px。
- 所有标签页放在滚动容器内一个按自身宽度裁切的内容容器（`overflow-clip`）中，避免拖拽标签页的位移撑宽可滚动范围，导致边缘自动滚动一直滑进空白区域。当标签页溢出时（`data-tabs-overflow`），滚动视口作为单一的 `no-drag` 区域，并将直接子容器（`<div role="presentation">`）和内部 `.app-region-no-drag` 的 `-webkit-app-region` 重置为 `initial`，防止不可见宽度覆盖侧边栏顶部拖拽区；仅视口内可见的标签间距（`data-gap-in-view`）恢复 `drag`。
- The running or unread mark sits at the tab's end and takes room only while
  shown. The project icon sits at the start; on hover or keyboard focus the
  close button takes its slot, so the tab reserves no room for a control.
- The session menu opens on right-click only, without changing the active
  tab (`SessionTabContextMenu.tsx`). Its first level keeps the tab-relevant
  session actions (`Open in side panel`, `Rename`, `Mark as unread/read`) and
  the tab lifecycle group (`Close`, `Close finished tabs`, `Close other tabs`,
  `Close tabs to the left`, `Close tabs to the right`, `Close all tabs`,
  `Reopen closed tab`). Remaining sidebar-origin actions (`Take over`, Lead
  controls, `Pin to`, `Move to folder`, `Export Markdown`, `Copy session ID`,
  `Archive`/`Restore`, `Delete`) live in a `More session actions` submenu via
  `HeaderSessionActionsMenuItems` (`variant="tab-more"`), keeping destructive
  actions separated from tab closing while staying reachable when the sidebar
  is hidden. The title's "⋯" menu, with tabs off, keeps the full expanded
  `HeaderSessionActionsMenuItems` menu for the current session.
- `Close finished tabs` closes every visible session tab (including the
  right-clicked and active tab) that is idle across its turn and background
  work (own turn, active subsessions, subagents, shells, images), read, and
  free of pending permission/form/question/dialog requests across its
  non-archived subtree. The menu evaluates eligibility while open and
  recomputes it at click time against authoritative stores so a session that
  starts running or raises a prompt mid-menu stays open.
- `Close tabs to the left` and `Close tabs to the right` follow the screen's
  physical left and right (mirrored over the visible tab order in RTL), and
  every close action without targets is disabled. A per-tab "⋯" button and
  controls visible at rest stay out. A new tab affordance follows the sidebar
  row patterns (`components/session/sidebar/DOCUMENTATION.md`): revealed on
  hover, menu on right-click.
- A "+" right after the last tab, outside the scroller so it stays in view,
  opens a new draft in the folder the tabs belong to. While tabs are shown the
  titlebar's New session button is hidden (`TitlebarLeftControls.tsx`), since
  it would be a second button starting the session in the project root; a
  full-page surface hides the tabs and brings it back.
- An open new-session draft is a tab at the end, titled with the first line of
  its saved text, else "New session". Leaving the draft removes the tab; the
  draft stays in the sidebar.
- In the desktop app Cmd/Ctrl+W closes the open session tab and activates its
  neighbour, and with nothing to close it closes the window. Web keeps the
  configurable `close_session_tab` shortcut (Alt+W by default), since the
  browser owns Cmd/Ctrl+W.

## SidebarFilesTree modules

`SidebarFilesTree.tsx` only composes; its parts live in `sidebarFilesTree/`:
`useFileTreeListing` (per-root listing cache, loading, re-listing on file changes),
`useVirtualFileTree` (rows, virtualizer, list width, reveal of the selected file),
`useFileTreeToggle` (expand/collapse motion), `useFileTreeDragDrop` (uploads dropped
in, row moves and their confirmation), `useFileTreeDialogs` (create, rename, delete),
`useFileTreeOpening` (opening files and find-in-files matches), `useFileNameSearch`,
`useFileTreeGitMarks`, and the row, search field, toolbar, fallback list, error row,
drop indicator and dialog components. The tree cache is module-scoped in `treeCache.ts`
so it survives the sidebar closing and reopening. A folder change remounts the tree
(the content component is keyed by runtime and directory), so no state is reset on a root change.

## Invariants

- Zone placement belongs to a whole surface. A rail icon, panel tab, header or
  nested terminal strip moves that surface once on drop. Targets are measured
  at drag start; only hover state changes before release. A gesture outside its
  source consumes the source action even when it misses a target.
- A zone renders only its own tabs. During closing it keeps the last visible
  tab, because store reconciliation can already select another surface.
- Zone frames register body and toolbar hosts and start layout animations
  before keep-alive panes attach. Settle hooks run after the effect that starts
  the animation, so detachment and interactivity settle in the same commit.
- 文件树列拖动只在按下时生效，并在窗口级 pointerup、pointercancel 或失焦时结束：指针移出窗口后释放不会留下一个仍然可拖动却点不中的覆盖层。宽度在结束时按最后一次实时值写回。
- A toolbar receives a header slot only while its pane is visible. Other hosts
  render it inline, and an empty or loading toolbar leaves the zone label visible.
- Docked sizes stay fixed across folders and surfaces. Expanded zones preserve
  the chat's size as the window changes. Both leave a usable chat column or row;
  side tree-only zones shrink to the tree while the bottom zone keeps its width.
- Fit calculations use the workspace row, the other zone's stored size and the
  sidebar's pending width. Measuring a departing zone mid-animation otherwise
  clamps a surface moved to the other side and makes it grow a second time.
- The fit arbiter restores displaced zones only in their original project and
  restores a folded sidebar only while the user has not toggled it. Expanded
  folds survive restart; transfers between zones retain the fold until its
  current owner releases it. Bookkeeping updates precede reentrant store writes.
- Cross-window synchronization adopts placement without changing what each
  window has open. A save lacking placement carries no placement update, so
  older clients cannot reset another window's moves. 窗口始终从共享存储读取最新落盘值，并通过 `adoptWithoutSaving` 接纳而不再写回存储，避免两个窗口并发移动面板后互相覆盖循环乒乓。
- The right slot interpolates one width for the context panel and work-status
  card. Card eligibility is calculated while the panel is closed too, so opening
  has its final destination immediately. Gutters belong to card margins and
  disappear when the slot closes; the slot establishes its own stacking context.
- Full-page surfaces hide the chat, its floating controls, the work-status card
  and the bottom zone. Selecting a session or draft closes the page, including
  switching between drafts whose open boolean stays true. Desktop Close acts
  on that page before session tabs or the window.
- The chat column keeps the `data-chat-area` attribute. A centered toast
  anchors to that box, so removing it sends the toast back to the window center.
- File and terminal Close handlers belong to their own editors or strips. File
  closure must retain the unsaved-edits prompt and reconcile the panel's tabs.
- A file surface always shows its tree or editor. A hidden tree forces the
  editor back, so hiding one column cannot leave a blank panel.
- Chat-tab titles read all live directories, select the most recently updated
  duplicate session and retain stored fallbacks for unloaded directories. A
  `chat` tab keyed `pi-subagent:<parent>:<child>` takes its title from the
  live subagent description with the stored label as fallback and its icon
  from the subagent status, and its visible parent sessions are loaded so a
  restored tab recovers both. Closed zones and zones showing other surfaces
  subscribe to no session titles.
- Browser tabs use the current page identity before the stored opening label.
  Their identity includes directory and tab id, so equal ids across projects
  cannot reuse a view or a space's session in another project.
- Restored browser tabs sleep until shown or explicitly opened or woken by an
  agent. Agent tabs expire after idle time; user tabs share one cross-project
  recent-use limit. Only Chromium hosts offer agent wake actions they can run.
- Agent browser opens and screenshots stay in the background under the calling
  session's project. Browser control reads the remembered user tab from the
  store even when the zone is closed, subject to that project's ownership.
- Loaded browser views retain stable directory/id order across project switches
  because moving a webview reloads its page. Background agent views retain
  layout for snapshots; changing a space session or browser profile remounts
  the view because its session and profile are fixed at creation.
- Drafts awaiting a space keep tab ownership under the project while files,
  browser sessions, branches and action execution use only the running space.
  Until it runs, host files and commands remain unavailable. Cross-project
  chats carry their own directory; tabs lacking one use the panel's directory.
- Knowledge tabs resolve their owner through the shared ownership hook. Unknown
  directories own nothing; a display-label lookup cannot borrow the active project.
- Rail visibility stores hidden surfaces, so newly added surfaces appear by
  default. Hidden entries leave digit shortcuts too. Settings retain temporarily
  unavailable extensions and runtime-filtered entries; groups remain contiguous.
- Rail modifier badges reset on release, blur or digit consumption. A digit
  stays consumed until the next hold, and the configuration control takes no
  digit or sortable position. Disconnected integrations close their surfaces.
- The Git rail badge uses the same root and nested repository selection as
  GitView. A remembered nested repository refreshes independently because the
  chat keeps only its root warm. Git activity does not leak to other surfaces.
- Guest badges clear when the visible panel opens, while microphone activity
  remains visible on that panel. Counts stay in accessible labels and tooltips;
  state indicators remain steady and selection remains neutral.
- Context fill uses the final round-trip's reported window, because accumulated
  multi-step token fields count cached prompts repeatedly. Cache hit rate includes
  non-cached input, cache reads and cache writes in its denominator.
- Context breakdown shares the readout's window denominator, growing to the
  character estimate when it exceeds that window so the unattributed remainder
  stays non-negative. Unknown fill, including completed compaction, uses the
  estimate even when the compaction record still carries old turn tokens.
- Session cost prefers the live session total because loaded messages may be
  only a history tail. Their sum is temporary until the live record arrives;
  persisted snapshots omit that total. Omitted tool results still contribute
  their server-reported length, and instruction text comes from system messages.
- Message measurements and raw rows use message-record identity, which sync
  replaces when parts change. Unchanged rows stay stable and removed records
  remain collectible. Context-fill subscribers update only on fill changes;
  the rail tooltip mounts its all-session cost reader only while open.
- Raw previews show message-id suffixes because the prefixes are shared. Text
  remains React-escaped, and zero token counts remain visible before streaming.
- The header leaves context usage to the visible card's Session section when
  that section shows it, and leaves project/branch metadata to visible Work
  Status. Each reading appears once; hiding the card restores the header's copy.
- Session-tab seeding waits for a complete session list. Multi-run lanes share
  one preview tab. Active-tab reveal leaves room for edge fades so hover
  controls remain readable; physical scroll geometry accounts for negative RTL
  scroll offsets. Activation colors snap to avoid suggesting a slow switch.
- Rename retains the requested session id across activation and session changes.
  A stable field ref selects text once; menu focus restoration yields to that
  field.
- Native window-control clearances and height floors stay in physical pixels
  because interface font scaling must not place content under traffic lights.
  RTL mirrors layout while native controls remain on their physical edge.
- The titlebar control cluster mounts once above the sidebar and header. Both
  reserve its measured footprint, including overflow through scrollWidth; its
  width is capped to the sidebar so larger interface text cannot cover the chat.
- Sidebar content stays mounted while closed and skips rendering after its close
  animation. Only its content landmark becomes inert; the surrounding column
  keeps its accessibility state, avoiding transcript accessibility reserialization.
- A sidebar drag resolves its overlay once and invalidates that reference on
  disconnection. Its local width override leaves React's maxWidth intact and
  clears only when the stored width and root variable commit together. Closing
  the sidebar mid-drag must release the drag even after its handle disappears.
- Sidebar transitions remain in classes so reduced-motion styles can override
  them. Hover peek leaves the column at zero width and accepts only a mouse;
  a file or selection drag at the edge is not a peek.
- Peek detection measures the edge below the titlebar without an intercepting
  element. Portalled menus and focused rename fields hold the sidebar open;
  matching roles inside the app root do not, because ordinary page controls use
  them too. Document exit handles a sidebar that slides under a stationary pointer.
- Project actions share one runner above header, dialog and palette, preserving
  output watches across views. Run observation is reference-counted, detects
  other clients' runs and pauses while hidden; a running action wins the header
  pick so its Stop control remains reachable.
- Action settings and trust belong to the project, while execution and discovery
  use the session checkout. Session lookup uses the store's own directory key
  normalization to avoid Windows path mismatches. Transient fetch failure retains
  known actions, and an unavailable saved pick falls back to the first action.
- Repository actions require shared-setup trust before execution; declining runs
  nothing. The action chooser sets its highlight only on opening so updates
  cannot move the user's selection.
- Auto-discovery collects announced addresses without guessing one from a command.
  It waits for staggered servers, opens a sole candidate and offers multiple
  candidates. While offering multiple candidates it keeps listening so late
  servers remain selectable; opening a sole candidate ends collection.
- Extension frames derive identity from the mounted guest and current
  contentWindow. Payloads cannot choose another guest, overlay entry or directory;
  overlay children inherit their owner's actual directory. Paused or unapproved
  guests keep frames and effects down, including teardown toasts.
- Only the rail panel consumes parked items and clears badges. Strict Mode's
  second mount effect preserves the first consumption; off-screen execution
  neither consumes items nor clears badges, retains generation answers or
  acquires a microphone. Visible entries use panel/page entries; hidden execution
  prefers background.entry with panel.entry as the compatibility fallback.
- A new guest document retires the previous document's generation waiters.
  Answers arriving after a document leaves are retained for the next listening
  frame. File delivery and command registration wait for hello or load; theme
  and session pushes cannot reload a file editor's contents.
- Catalog reparse alone does not request a new account. Package changes reload
  ordinary frames, but file editors defer them until reopening to preserve
  unsaved edits. Scoped authentication renews on navigation after expiry while
  healthy documents keep their in-memory state.
- Project switches retire header callbacks while mounted workspace observers and
  unrelated requests survive. Strict Mode reattachment precedes unmount cleanup;
  OAuth polling stops only when the frame truly leaves, so re-rendering during
  authorization cannot lose its result.
- A frame starts an agent turn only from focused user interaction inside that
  frame. Window activation alone is insufficient. A microphone ticket retires
  permission requests after closure, while active audio may continue behind
  another tab until the document, grant or extension ends.
- Shared extension surfaces acknowledge every received frame after attempting
  drawing, including decode failure, because withholding acknowledgment blocks
  later frames. Input batches and clipboard reads preserve socket order; copy
  reads after its chord and paste sends text. Focus suppresses host shortcuts,
  hover alone never takes agent control, and touch cancellation releases buttons.
- An unseen shared picture unmounts so it holds no socket and the service can
  idle; its docked extension page stays mounted. Page thickness respects its
  minimum and half-panel limit so the picture remains visible. Mobile popovers
  use modal sheets and close through user dismissal or an overlaid host dialog.

## Decisions

### Why one 180 ms animation and not a separate panel duration

The sidebar, the top bar and the context panel read one duration. Different durations let a chat column squeezed from both sides finish one edge before the other and stutter mid-animation; 180 ms reads as settled without feeling abrupt.

### Why lazy surfaces and not eager imports

Git, files, diffs, walkthroughs, settings and guest hosts load on demand because
their editor and view dependencies otherwise enter the startup graph. Successful
loads stay mounted where state must survive, and failed settings or surface
loads close so the next open can retry.

### Why movable keep-alive panes and not remounts

Editors, terminals, walkthroughs and extension pages retain undo, sessions,
reading position and unsent form state in one detached host element. Moving
that element between zone bodies preserves their React state; moveBefore also
preserves DOM state where supported, while Electron webviews still reload on moves.

### Why conditional measurements and not resize state on every frame

Zone area enters React state only while expansion or a binding ceiling needs it.
Sidebar-animation changes otherwise wait for settlement, avoiding repeated
renders of surfaces whose chosen size cannot change.

### Why direct drag styles and not inherited variables

Resizing writes the slot and card dimensions once per frame with transitions
disabled, measures once at drag start and holds dependent layout work until the
stored size commits. Inherited size variables would restyle the entire surface
on every pointer frame; interpolated updates would trail the pointer.

### Why a drag shield and not a document cursor

A window overlay supplies the cursor and intercepts embedded pages that would
swallow pointer events. Window-level release, cancel and blur handlers end the
gesture because capture alone can fail over iframes or disappear with a handle.

### Why settled interactivity and not immediate inert toggles

Most surfaces enter and leave inert after animation, keeping inherited restyles
and accessibility work out of its first frame. CodeMirror enters interactively
in the same commit as DOM reattachment and leaves with detachment at settlement;
separating these operations causes expensive accessibility rebuilds. Rendered
files follow the ordinary deferred path, and self-focusing surfaces wait for
interactivity. Inert alone supplies accessibility hiding without a second pass.

`Sidebar.tsx` 同样在收起动画结束后才随 `contentSkipped` 切换 `inert`。`ContextSurfacePanes.tsx` 记录已经打开过的右侧与底部面板状态，首次打开前不挂载 `FilesView`、`DiffView` 和 `TerminalView` 子树。`ContextSidebarTab.tsx` 通过叶级 `useSession` 分别订阅当前会话和父会话，避免同目录无关会话更新引发重渲染。侧边栏与上下文面板的开关宽度由 `useSidebarSpring` 与 `useContextPanelSpring` 驱动；`useVirtualFileTree` 与 `sortable-tabs-strip` 在布局动画期间推迟宽度测量。

### Why a separate focus target and not focus on the zone

An empty target outside the inert card receives opening focus. Focusing the
zone itself activates descendant focus-visible selectors across a large tree.

### Why clip overflow and not a hidden scroll container

The right slot clips both axes so tab reveal cannot scroll its wider hidden
content and drag the work-status card sideways. A size data attribute conveys
the target size without an inherited CSS variable that restyles descendants.

### Why local titlebar width publication and not a root variable

The changing control-cluster width is published only to its two spacer readers,
including readers that mount later. Sidebar open width and header height need
root publication, but only when their settled value changes, because inherited
root variables restyle the entire transcript. ResizeObserver supplies header
height directly so sidebar animation does not force layout reads.

### Why native header drag listeners and not React bubbling

Portalled toolbars sit in the header DOM while their React events follow a
different ancestry. Native listeners cover the header's empty drag regions
without taking buttons, fields or strips that already own their gestures.

### Why grouped hidden settings and not a visible allowlist

A hidden set lets future surfaces appear for existing users. The editor retains
unavailable registry entries so runtime differences do not erase choices, and
its keyboard bridge forwards arrows that the popup stops before dnd-kit sees them.

### Why a virtual file tree and not every expanded row

Only nearby rows enter the DOM, keeping large repositories' restyle and
accessibility work outside zone-opening animations. Dragged, focused and
animating rows remain mounted to retain dragend delivery, focus and continuity;
the virtualizer owns anchoring, so browser scroll anchoring stays disabled.

### Why the tree hook returns rows and not the virtualizer

React Compiler skips `useVirtualFileTree`, which calls `useVirtualizer`, but
compiles `SidebarFilesTreeContent`. Reading `getVirtualItems()` from the stable
virtualizer object inside the component let the compiler cache the row list,
so a rerender the virtualizer asked for drew the old rows: the tree stayed
empty after its tab came back. The hook hands the component values that change
with the range (`virtualRows`, `totalSize`) and the stable `measureRow`.

### Why a zero row height keeps the last size and not the measurement

An inactive context tab hides its pane with `display: none`, and the rows'
ResizeObserver then reports a height of 0. Cached, those zeros stacked every row
at the top of the tree once the tab came back, and the shared measured height
fed 0 into the estimate of rows never mounted. A row is never 0 px tall while
shown, so a 0 measurement keeps the row's cached size (or its estimate).

### Why remembered tree widths and not mounted-row widths alone

Widths remain keyed by path while rows leave view so horizontal scroll cannot
snap back. Width writes wait a frame outside ResizeObserver; row changes prune
old paths and remeasure from the pane width, restoring clamped scroll before
paint. Virtualization waits for its scroller, new rows use measured heights,
and selected files reveal once after ancestors load and the tree is visible.

### Why independent cached listings and not resetting the tree

Per-root cached children survive close and reopen, with independent state
references and synchronously retained loaded-path metadata. Cache reads reflect
user attention for LRU eviction; render writes do not. Unpopulated roots leave
on unmount, while populated roots retain their data. Refresh keeps visible
children, loads parents before children with bounded concurrency and invalidates
stale scopes; cancelling a queue still allows started same-scope reads to cache.
File changes reload visible eligible listings and invalidate hidden ones for
their next expansion, preserving unrelated folders.

### Why native drag recovery and not delayed draggable activation

File rows stay draggable because Chromium fixes eligibility on the first mouse
move. A targetless micro-drag ending near its origin becomes exactly one click,
and drops within that slop cannot move a neighboring row. One native drag at a
time permits shared drag state; drop-time data must match the recorded source
so an abandoned gesture cannot move an entry. Search results only attach to
chat, and touch retains scrolling and opens pinned tabs without double-click.

### Why row-local menus and precomputed Git marks

Each row owns menu state so opening one menu leaves sibling renders unchanged.
Git path and directory marks are indexed per status update so rendering each
node does constant work, even in deeply expanded repositories.

### Why the workspace origin and branch indicator lives in the right header cluster

`HeaderWorkspaceIndicator` marks both the project main directory and isolated
git worktrees next to `HeaderContextUsage` and `HeaderProjectControls`, replacing
the branch text that used to hide under the session title when
`workStatusPanelVisible` or `sessionTabsEnabled` was active. Keeping the origin
and branch visible in the header prevents editing the main checkout by mistake
when the work-status panel is collapsed or covered by a context panel.
Putting the distinction in the header's own title subtitle or duplicating it
inside the work-status card would either hide behind session tabs and panel
toggles or split the signal across two places. Clicking the indicator toggles
the Files surface for the session checkout; Git changes open from the rail and
the work-status card.

### Why Git decides the checkout type and the indicator never follows the Git tab

`useHeaderWorkspace` asks `git.isLinkedWorktree` for the session's own checkout
and passes the answer to `resolveHeaderWorkspaceInfo`, which lets it outrank the
worktree catalog. The published catalog leaves out every checkout that holds a
configured project (`partitionWorktreesByRegisteredProject`), so a worktree added
as its own project is missing from it and a catalog-only rule called that
worktree the main directory.

The label, branch and tooltip path all come from the session's checkout: its
worktree root, else its directory. The Git tab may show a nested repository
picked by the user, and reading the branch from that selection put another
checkout's branch beside the session's path. The work-status card keeps following
the Git tab, because its own document says so.

A worktree Git reports as `missing` outranks any cached `ready` copy and replaces
the branch with the missing-folder warning: a stale branch beside a removed
folder reads as a working checkout.

### Why the rail shares the canvas and spaces its icons evenly

The rail paints the canvas tone with no hairline on its inner edge, so the
right side reads as one surface with a column of icons instead of a separate
strip. Icons sit on a single 10px rhythm with no extra gap between surface
groups. Groups still bound drag targets and keep their surfaces contiguous,
but they no longer read as separate blocks: the extra gap made a short rail
look scattered and the group boundaries were hard to see anyway. 每个分组用独立的竖排容器包裹并配合 `restrictToVerticalRail`，拖拽排序时图标只在本组轨道内纵向移动，拖出轨道跨区停靠时预览芯片携带对应面板图标。

### 为什么右侧工具条上移到顶栏

右侧工具面板原本在 `40 px` 的 `RightToolsHeader` 里再放一轮标签、`＋`、更多、展开和关闭，顶栏下面多出一行 chrome，内容区少 `40 px`。工具条改由 `Header` 托管后与工具开关和工具页签共享顶栏这一行，面板内容直接顶到顶栏下方。标签模型仍留在 `ContextPanel`，因为关闭守卫、当前标签和标签菜单的状态都在它那一侧，所以工具条通过 `HeaderRightToolsHost` 的 portal 渲染。面板宽度由 `ContextPanel` 发布到 `--tr-right-tools-width`，拖拽分隔线时只更新 CSS 变量，顶栏不跟着重渲染；工具条区左边界与面板 `border-s` 对齐靠 `--tr-workspace-pane-gutter` 取得内嵌外框的 `6 px` 间隙。展开和窄单视图会整行切换，避免同时出现两套工具条。

### 为什么会话标签改用浮片和微底顶栏

激活标签原来用 1px 内描边，在白色顶栏里像嵌在顶栏里的输入框。会话标签可见时顶栏改用 `--surface-muted`，激活标签用 `--surface-elevated` 浮片配 `--tr-elevation-raised` 阴影形成明度差；标签宽度仍固定 `w-44`，不改成随数量收缩。滚动视口和 `overflow-clip` 内容容器各带 8px 内边距并用等量负外边距抵消布局，避免浮片阴影被裁切。未激活标签图标降低饱和与不透明度，标题渐隐在末端提前 4px 淡完，避免截断文字贴住运行状态点。标签栏模式顶栏把局部的 `--surface-subtle` 指向 `--surface-elevated`，使 Main 徽章在 `surface-subtle` 回落到与 `surface-muted` 相同的主题里仍有底色。

### 为什么侧边栏拖拽热区跨出裁切层对齐工作区卡片左边缘

桌面内嵌卡片布局去掉了侧边栏自身的右边框，改由右侧 `[data-workspace-root]` 的 `px-1.5 pb-1.5`（随 `--padding-scale` 缩放的 `0.375rem`）留白承接圆角卡片左边缘线。若拖拽手柄继续留在带 `overflow-hidden` 的侧边栏根部内侧，高亮线会落到卡片边线左侧的留白里。把 `overflow-hidden` / `overflowX: clip` 下移到包裹 `<aside>` 的内层容器后，`12 px` 拖拽热区与居中 `2 px` 指示条（`.workspace-pane-sizer__line`）可以按同样的 `--padding-scale` 留白公式跨出侧边栏（`insetInlineEnd: calc(-6px - 0.375rem * var(--padding-scale, 1))`），直接压在卡片左边缘线上，纵向收在顶栏下方与 `12 px` 圆角直边内；进入贴边模式（`insetWorkspacePane` 为 `false`，如窄单视图或面板最大化）时退回 `insetInlineEnd: -6px` 压在工作区贴边左边界上。手柄同时支持键盘焦点（`tabIndex={0}`、`aria-value*`、RTL 感知方向键与 `Shift` 双倍步进、`Home`/`End`）和双击复位回默认宽 `280 px`。

## 右侧工作区与底部专用终端

- **先列后行布局与单一内嵌工作区外框**：`MainLayout` 最外层、`Sidebar` 与桌面 `Header` 共用 `--surface-muted`（`bg-sidebar`）无边框底板，去除贯通全屏的十字分割线。桌面多面板模式下，`[data-workspace-root]` 留出 `px-1.5 pb-1.5` 外边距，内层 `[data-workspace-shell]` 用唯一的 `tr-workspace-pane overflow-hidden rounded-lg`（12px 圆角、极淡内环与暗色极微顶高光）包裹主对话与常驻工作状态卡、底部终端栏和右侧工具面板；先按右侧整列分出 `ContextPanel`（仅承载右侧工具），再将剩余主区域分为上行（主对话与常驻工作状态卡，需要上行宽 `>= 884 px`）和下行（`BottomTerminalDock` 独占左列全宽）。面板打开时不再各自带外框圆角或 `6 px` 间隙，改为在 `[data-workspace-shell]` 内以 `1 px` `border-edge-muted` 竖线（`ContextPanel` 的 `border-s`）与横线（`BottomTerminalDock` 的 `border-t`）分隔，右侧工具栏从顶通到底、左列上下交汇成 T 字形；替代之前多块各自 `tr-workspace-pane` 并留 `6 px` 间隙的方案，消除左右两个独立块之间的割裂感。`ContextPanel` 与 `BottomTerminalDock` 把内容 `overflow-hidden` 放在内部包装层，使 `WorkspacePaneSizer` 的 `12 px`（粗指针触屏 `22 px`）居中抓取热区跨在 `1 px` 边线上（`inset-s-[-6px]` / `top-[-6px]`）且尺寸提示徽标悬浮在面板内侧不被裁切；分隔线平时显示为 `1 px` `border-edge-muted`，指针悬停延迟 `100 ms` 浮现两头羽化的中性指示条，拖拽或键盘聚焦 `0 ms` 亮起主色条。`WorkspacePaneSizer` 支持 `Shift` 双倍步进、`Home`/`End` 跳极值、`Enter` 折叠，以及拖过最小尺寸 `50%` 武装吸附收起（高亮线与徽标切为警告提示文案，松手收起且保留先前记住的尺寸）。`ContextPanel` 通过 `useContextPanelSpring` 驱动开合与双击/键盘改宽的弹簧过渡并在打开/改宽帧同步 `--tr-right-tools-width`，内部卡片固定在 `--tr-right-zone-size` 上避免开关动画逐帧重排；`BottomTerminalDock` 在双击复位与键盘改高时启用 `220 ms` 高度平滑过渡，拖拽中保持 0 延迟跟手。常驻工作状态卡挂载在 `WorkStatusInlineHost` 内，由 `useRightSlotStore.workStatusReserved` 驱动外层宽度在 `324 px`（`WORK_STATUS_COLUMN_WIDTH`）与 `0 px` 间切换；首次完成宽度测量落位与切到草稿/空状态卸载时瞬时归位（不带过渡），后续开关或跨阈值变化才启用 `transition-[width] motion-reduce:transition-none` 并通知布局动画协调器，关闭时释放空间给会话区，且外层 `[data-workspace-upper]` 总宽不变、不会触发临界宽度振荡。底部终端最大化时解除左列裁切并隐藏右侧工具占位；任一面板最大化、窄单视图或移动端下，`[data-workspace-root]` 与 `[data-workspace-shell]` 均退回贴边 0px 全幅。
- **窄窗口自适应与顶层浮层**：工作区可用宽度 `< 710 px` 时先自动折叠左侧会话栏（恢复时增加 `16 px` 迟滞余量并合并单次状态更新，避免临界宽度开合振荡）；若仍放不下或视口 `<= 780 px`，切换到单视图覆盖模式并清除最大化状态。工作状态浮层挂载在 `MainLayout` 的顶层 `workStatusOverlayHost`（`z-40`），高于最大化面板、低于模态弹窗，跳回消息时统一收起浮层并还原主对话。
- **右侧默认比例与最小主区宽度**：`MAIN_AREA_MIN_WIDTH` 设为 `380 px`（`WORKSPACE_DUAL_PANE_MIN_WIDTH` 为 `710 px`）；未手动拖拽宽度时，右侧工具栏通过 `resolveDefaultRightToolsWidth` 取 `clamp(availableWidth * 0.46, 330, 684)`，防止 `1024×768` 等较窄横屏下右栏占去大部分宽度并挤压左侧输入框。
- **右侧工具栏与内联工具栏**：`RightToolsHeader` 由 `ContextPanel` 通过 `createPortal` 挂到桌面 `Header` 右端的 `HeaderRightToolsHost`（`data-right-tools-header-host`，`data-context-zone="right"`），统一承载跨类型标签、`＋` 打开工具首页、右键批量关闭/路径菜单与更多下拉菜单；右侧工具标签保留完整标题交由 `min-w-[88px] max-w-[168px]` 与 `SortableTabsStrip` 的 `fadeOverflowLabel` 在真实溢出时末端透明渐隐，激活态通过 `elevatedActivePill` 和 `activePillIndicatorClassName` 复用与左侧 `SessionTabsStrip` 一致的 `rounded-md`（`8 px`）凸起浮片（`bg-[var(--surface-elevated)] shadow-[var(--tr-elevation-raised)]`），并启用 `showInactiveDividers` 与 `@container/right-tools-header` 容器查询（`< 420 px` 时隐藏外露的全屏展开按钮，仍可在 `···` 菜单访问）；`BottomTerminalDock` 保持轻量的 `active-pill` 软底块并启用 `showInactiveDividers`；`SessionTabsStrip` 在内层标签行通过 `.session-tabs-dividers` 的 `::before` 伪元素（避让已有窗口拖拽缝 `::after`）绘制相邻未激活标签细竖线。面板打开时 `ContextPanel` 通过 `rightSlot` 发布 `rightToolsHeaderVisible` 与 `--tr-right-tools-width`，被底部终端最大化遮挡时 `toolsHeaderVisible` 为 `false`。普通模式下工具条区贴在 header 的 inline-end，宽度为 `--tr-right-tools-width + --tr-workspace-pane-gutter`（`MainLayout` 在列容器上按内嵌工作区外框的 `6 px` 间隙发布 `--tr-workspace-pane-gutter`），以垂直居中的 `18 px` 柔和短竖线（`data-right-tools-divider="inline"`）与下方 `ContextPanel` 的 `border-s` 对齐成一条视觉轴线；header 在此模式下把 inline-end padding 置零，改由工具条区承担 `padding-inline-end`（取 `titlebarEndInset`，保留 RTL 交通灯和 Web 窗口控制覆盖的内缩）。窗口控制留在流内时（`endEdgeOwnedByInWindowControls`），工具条区宽度再减去实测的窗口控制宽度与间距，左边界仍与面板对齐；空间不足时工具条区先收缩，避免挤出窗口控制。工具条区单独注册右区关闭目标，并让交互控件携带 `app-region-no-drag`，空白处保留顶栏拖拽，展开和窄单视图切换时主机元素不重建。右侧面板展开或进入窄单视图时，`Header` 的内容区换成 `HeaderRightToolsHost mode="full"`，只保留窗口控制与工具条。右侧停用顶栏子工具栏 portal 插槽；`DiffViewToolbar`、`ContextSidebarTab`、`FilesView`、`BtwTabView` 与 `TasksSurfaceView` 均在内容区首行渲染 `40 px` 带底边线的单行工具栏，非活动已打开视图通过 `hidden` 保活以保留滚动位置与草稿。窄工具面板下 `EditorTreeColumn` 将文件树切为覆盖浮层，点击 `[data-file-tree-path]` 自动收起。
- **统一关闭守卫与快捷入口**：`useGuardedTabClose` 先执行已注册的文件自动保存器（`flushFileDraftAutoSavers`），仅对仍残留未保存修改的文件和实质性旁问分支（含 `btwPendingComposerKey` 下尚未发送的草稿文本）弹出单次确认框；确认后由 `closeContextPanelTabs` 在确认无其他目录打开同一文件时清理草稿，异步 `closeBtwTab` 失败时保留该标签并提示重试。`QuickOpenFileDialog`（`⌥P`）与 `ToolsHomeView`（`⌥T` / `Mod+/`）使用 `ScrollableOverlay` 并支持键盘导航与 `scrollIntoView`。`ToolsHomeView` 复用 `@container/tools-content` 容器查询，采用最大宽 `456px` 的居中单列，顶部搜索框使用 `h-9`、`rounded-md` 和 `.tr-field-quiet` 安静聚焦样式（静息 1px 淡边，聚焦仅加深 1px 边线、不画 3px 粗外环，避免自动聚焦一打开页面就抢夺视线）；分组显示开关 `more-2` 收进搜索框内部右端并在有输入时让位给清空按钮，使搜索框与下方列表左右边界完全对齐。空态隐藏「工具」分组标题与底部提示栏，顶部工具行统一只渲染中性单色专属图标和名称（清空右侧增删行数、快捷键、`/btw` 和箭头提示），其中旁问入口使用独立文案键 `toolsHome.tool.chat`（避免与普通会话标签兜底文案冲突）；右侧标签栏同样使用中性单色图标。分组标题去除灰色数字胶囊，只留安静的浅灰文字，折叠箭头在悬停、聚焦、折叠或无 hover 触屏设备上显现。子智能体行采用 `SubagentStatusGlyph` 语义状态标与双行紧凑布局（第一行名称/角色与右对齐 `tabular-nums` 耗时/工具数，第二行对齐标题文字的三态摘要与可选 worktree 分支，排队与已结算行退到次级字色）；当待审批权限与表单总数达到 2 条及以上时，`ToolsHomeApprovalQueue` 将其收拢为紧凑待办队列，收起态不挂载 `PermissionCard` 以避免多张卡片同时抢占审批快捷键，快捷按钮以 `aria-busy` 代替 `disabled` 保护焦点并在点击行后通过 `.tr-collapse` 原位展开完整卡片。最近打开与文件搜索行在文件名后同行追加浅灰相对父目录名，并在悬停提示中显示完整相对路径。列表使用单个绝对定位滑动高亮浮片（`data-tools-home-highlight`，仅过渡 `transform` 与 `opacity` 并尊重 `prefers-reduced-motion`），鼠标滑过或键盘上下切换时平滑跟随，初次出现直接落位淡入，鼠标离开列表仅清除指针模式高亮而不影响键盘选中态；运行中任务以 `RunningTaskDot` 单独订阅 `useWaitingBlink`，并由 `ContextPanel` 以 `PauseClock` 在面板收起或被底部终端最大化遮挡时暂停。
- **底部专用终端栏**：`BottomTerminalDock` 复用 `SortableTabsStrip` 与 `TerminalTabRenameDialog`，支持同区拖拽排序、中键关闭与滚轮横向滚动，仅承载终端实例标签与新建终端按钮，`useTerminalStore` 是唯一实例数据源。关闭终端标签统一调用 `terminal.close` 销毁服务端 PTY 会话后再移除标签（失败时保留标签并提示），并由 `BottomTerminalDock` 注册 `⌘W` / `⌥W` 关闭守卫；右侧在容器宽 `< 570 px` 时隐藏 Shell/目录摘要，清空输出调用 `clearTabBuffer` 保留最新 `lastSequence` 防止旧历史复活；右键菜单无跨区移动项，关闭 `'starting' | 'running' | 'stopping'` 生命周期终端需确认，关闭最后一个终端自动收起底部。
- **右侧最大化快捷输入**：`MaximizedQuickComposer` 直接读写 `chatDraftPersistence` 中当前会话或草稿的真实草稿，通过 `readSessionComposerModel` 解析会话级模型与思考强度，并订阅 `useSessionActivity` 切换发送/入队按钮，不占用一次性 `pendingInputText` 投递通道。
- **顶栏三入口与溢出收纳**：桌面标准顶栏高 `46 px`（保留 macOS 交通灯下限），右侧工具条未显示时由 `HeaderProjectControls` 与 `HeaderWorkspaceToggles` 顺序渲染项目动作以及「工作状态」「终端」「工具」；全局搜索不在右侧单独外露图标，改由标题栏左侧 `TitlebarLeftControls` 中常驻的搜索图标按钮承担，`HeaderOverflowMenu`（`···`）内仍保留「搜索」菜单项。当右侧工具条可见且处于常规桌面会话视图（`rightToolsHeaderVisible && !activeSurfaceHeader && !isMobile`）时，保留 `HeaderWorkspaceIndicator` 徽章，将上述项目与面板开关图标收进 `HeaderOverflowMenu`（`···`），并省去与右侧关闭按钮重复的面板开关图标；关闭侧边面板或底部终端最大化遮挡右侧工具条时自动恢复完整按钮排布。`HeaderOverflowMenu` 持续挂载 `useWorkStatusToggle(true)` 与 `useObserveProjectActionRuns`，确保 `toggle_work_status` 快捷键不随 `HeaderWorkspaceToggles` 卸载而失效；触发器带 `data-header-overflow-toggle` 且工作状态菜单项带 `data-work-status-toggle`，避免 `WorkStatusPanel` 浮层在 `pointerdown` 阶段提前关闭并在 `onSelect` 时反向重开；任意项目动作运行或停止中时于 `···` 右上角渲染 `6 px` 闪烁状态点并优先显示 `stopping`（由独立的 `HeaderOverflowRunDot` 订阅共享时钟，避免整块菜单随每秒节拍重渲染）。选择 `rightToolsHeaderVisible` 而非 `contextPanel.isOpen` 作为折叠条件，确保底部终端最大化遮挡右面板及其关闭按钮时各入口自动回到顶栏。可编辑目标内仅豁免与光标按词移动冲突的单 `Alt+ArrowLeft` / `Alt+ArrowRight`，不阻断权限审批、`Alt+G` 或其他面板快捷键；`cycleRightPanelTab` 在 RTL 下翻转步进方向；终端焦点 capture 仅穿透 5 个 `Mod` 组合热键；`Esc` 按浮层 → 最大化 → 工具首页清搜索 → 工具首页返回逐层退出。`toggle_sidebar` 与 `toggle_tools_panel` 标记 `singleChord: true` 并随 `useMenuActions` 通过 `resolveEffectiveDirectory()` 作用于当前 worktree 会话。
