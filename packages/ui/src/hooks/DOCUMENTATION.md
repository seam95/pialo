# UI hooks

## Ownership

`packages/ui/src/hooks` holds React hooks that connect shared surfaces to app state: session activity and status, the chat timeline's scroll ownership, TTS and dictation playback, URL routing, keyboard shortcuts, directory and project resolution, worktree resolution, background synchronization, and the desktop tray bridge.

A hook here owns the lifetime of what it subscribes to. Mechanics that another module already documents stay there: chat scroll detail in `components/chat/lib/scroll/DOCUMENTATION.md`, read-aloud playback in `lib/voice/DOCUMENTATION.md`, URL semantics in `lib/router/DOCUMENTATION.md`, and worktree reads in `lib/worktrees/DOCUMENTATION.md`.

## Invariants

### Session activity and queued sends

- A pending permission or a form that still holds the turn makes a session idle, so the send button stays a send and the user can supersede the prompt. A form whose tool call has ended holds nothing, and the turn keeps Stop and Queue.
- The trailing assistant message is a transient fallback only until the directory's authoritative status snapshot arrives. Once that snapshot has landed, an omitted status means idle. A turn the host stopped under keeps its assistant message incomplete forever, and must not read as busy.
- A running background subagent does not hold the prompt queue: the parent session is idle and accepts a prompt, as the server queue does.
- The queue re-reads its state at dispatch time instead of trusting the render-time snapshot, and keys in-flight sends by session rather than directory, so a session that moves mid-send cannot start a second send from its new directory.
- A queued message is delivered as captured: mentions resolved, attachments kept, and the send configuration recorded at queue time. Legacy items without captured configuration retry until configuration hydration finishes instead of being stranded.
- `useHeldQueuedSendRestore` 负责在用户回到对应草稿时把失败发送或队列消息携带的隐藏上下文（`SyntheticContextPart`）交还输入框，并在切离草稿时把已带 ID 的待发送隐藏上下文按草稿暂存回 `useHeldQueuedSendStore`，避免污染其他会话。
- The host records the provider and model on the assistant message, and a send switches the session record before the prompt goes out. The session record therefore names the next turn's model before any answer exists, and the composer's model only counts before the first answer.
- A retry's delay comes from the host's `auto_retry_start`, and a provider's rate-limit reset comes from the error body's `resets_at`, as an ISO date or epoch seconds or milliseconds. A reset later than the scheduled retry is shown, so a limit that lifts later does not present a retry bound to fail again. Response headers do not reach the client.
- The tray merges status by session: a missing or idle entry from one store never overwrites a busy or retry entry from another. A session counts as active when either the synced child stores or the cross-project status map says so.

### Visualization follow-ups

- `useVisualizationFollowUp` 只在帧可见、可写、没有待确认草稿且冷却结束时接受新请求；被拒的请求返回 `rejected`，不打开确认框。
- `request` 与 `confirm` 返回 `sent | cancelled | rejected | failed`。取消返回 `cancelled`，冷却/超限返回 `rejected`，真实发送失败返回 `failed`；调用方只在 `failed` 时弹一次错误。
- 冷却从发送或用户取消开始计时；`active` 变化或卸载导致的静默关闭不计时，否则切走再切回会无谓地挡住一次追问。
- 确认框显示本地化后的 `displayText`，模型收到英文 `prompt` 与转义后的参考数据；`context` 按 UTF-8 字节限制在 16 KiB，超限在打开确认框前拒绝并提示。
- 连点发送由同步的发送中集合拦截；每次确认带单调 id，会话切走再切回后，旧发送完成时只结算自己的 id，不会关闭新草稿。
- `sessionId` 或 `directory` 变化时取消草稿；卸载清理只结算等待者，不调用 `setState`。
- 用户切走会话时 `active` 变 false，hook 返回 `cancelled` 只表示“这次确认不再继续”；请求可能已经走完 `piClient.sendMessage`，气泡和模型上下文仍会到达，界面不能把它当作未发送。

### Terminal keepalive

- Terminals are touched once per directory. A terminal inside an isolated space is touched in that space, so its own runtime sees the activity and does not idle-reap a session whose tab is still open.
- `useTerminalSelectionForChat` owns attaching the main terminal's selected output to chat and registers it with `addSelectionToChat.ts` so `useKeyboardShortcuts` only consumes `add_selection_to_chat` in the terminal when a selection exists; otherwise `Ctrl+L` reaches the shell unchanged.

### Catalog reads

- A failed catalog or model-list request keeps the previous answer. An empty successful answer and a failed request are different states and never look the same.
- Model lists are re-read when the provider catalog changes, on a provider login and on a runtime switch. A panel restored at launch otherwise keeps the empty answer the host gave while it was still starting.
- Directory-scoped lists name the current directory. Without one, the answer describes the host's own working location, which need not hold the project's models.
- A directory-scoped MCP status read that fails or is still pending stays unknown. A surface that only counts servers omits the reading instead of showing zero.
- `useAgentDefinitions` 只交出与当前设置目录相符的角色快照。目录变化后旧目录的快照立即失效，运行时端点变化后快照清空并重读，同一目录的刷新失败保留原有内容并给出错误。
- `useSkillsSettings`、`useMcpSettings`、`useAgentDefinitions`、`usePluginsSettings` 和 `useProjectTrust` 按当前 `directory` 和 `runtimeKey` 隔离快照与错误。未缓存且尚未完成首次读取（包括切换到未缓存的新目录当帧）时保持 `loading = true`，避免渲染假空状态或误清 `useMcpPendingSelection` 的待跳转目标；命中 `SettingsDataCacheProvider` 缓存时首帧直接展示快照并静默刷新，不将 `loading` 置为 `true`。
- 角色保存以编辑器打开时的目录为准，见 `components/sections/DOCUMENTATION.md`。保存期间到达的 `catalog.changed` 不会触发读取，保存结束后补读一次，所以列表最后等于宿主在推送之后的状态。

### Git graph history

- 图谱请求绑定弹窗、运行时、仓库和筛选状态。切换这些条件会取消上一条请求。关闭或切换仓库后，从无筛选的第一页开始。
- 筛选控件只更新自己负责的字段。搜索框防抖结束时，查询词会和最新的高级筛选条件一起提交。
- 加载更多沿用当前查询的续页位置。刷新从第一页开始，重试使用失败的那一页。首屏故障也会显示错误和重试操作。

### Live readouts

- One shared clock drives every live readout and waiting indicator. Spinners step on a 250 ms beat; everything else changes on every fourth beat. A page with only a counter or a blink draws one frame a second, and a page with no indicator draws none.

### Chat timeline scroll

- `useChatTimelineScroll` decides which of two modes is active, `following-end` or `free-scrolling`, and issues one deterministic scroll command for the list. The list's own `maintainScrollAtEnd` stays off so only one writer moves the viewport.
- Opting out of automatic movement follows real gestures (wheel, touchmove, pointerdown, key, frame scroll, row expand), not inferred intent from scroll positions. Each gesture bumps a generation counter; in-flight automatic movement compares its captured generation and aborts when they differ. There are no guard, settle or entry-stick timers.
- A remembered reading position is captured before the list is hidden, because ref cleanup can run after the hide when nothing measurable is left. An unknown at-end measurement never clears the record, and a hidden container never overwrites it.
- A message link is an explicit request: it loads history until the message is found or the history ends. A remembered position is a convenience and gives up after a few batches.

### 滚动悬停暂停

- `useScrollHoverPause` 在聊天滚动容器因滚轮或触控板触发滚动（距 `wheel` 事件 100 ms 内，排除嵌套可滚容器内的滚轮与横向主导滚动）时标记 `data-scroll-paused`，并在最后一次滚轮滚动结束 150 ms 后清除；`index.css` 据此暂停滚动内容区的指针事件，避免静止指针下消息行持续切换 `:hover` 触发 Tailwind `group-hover` 的全子树重算。程序自动跟随、拖动滚动条、按键、触摸以及按住按键拖动选区不会触发暂停；任意指针移动或按下会立即解除暂停。

### Read-aloud, TTS and dictation

- Mobile Safari only unlocks audio inside a user gesture. Playback uses one shared `AudioContext`, resumes it when suspended, and plays a silent buffer to unlock; preparation must happen before the first asynchronous step.
- Local TTS synthesizes sentence chunks in a pipeline: the first chunk plays while the next synthesizes. Only the first chunk gets a clause split; splitting every sentence would chop prosody once playback hides synthesis time.
- Dictation streams microphone chunks while recording and keeps the server's partial transcript plus the audio segments so a failed dictation can be salvaged or retried instead of recording again.
- Cancelling dictation dismisses the overlay immediately. Tearing down the audio graph can take about a second on mobile WebViews and must not delay the visible response.
- `useDictation.confirmDictation(onAccepted)` 仅在确认门允许停止录音后调用 `onAccepted`，避免重复点击或非录音态下误开启发送保持态。

### Polling and control-stream synchronization

- The live event stream is authoritative for the session list. The timed snapshot only finds deletions the stream could not report, and runs while the app is visible.
- On desktop a hidden window still reports the document as visible because background throttling is off, so the poll follows the shell's own visibility events. A queried starting state can leave a window that starts hidden stopped for good.
- After a stream gap the head of the list is read, because sessions created during the gap arrive in no event. Deletions wait for the next full sweep.
- Hooks that mirror server-owned catalogs (guests, marks, source control, trackers, quota providers) re-read after a control-stream reconnect. A change made during the gap was announced to nobody.
- Notifications read the app's control stream; a separate `EventSource` would consume another HTTP/1.1 connection slot in every browser tab.
- A hook that only reads a store leaves catalog loading and runtime switching to the surface that owns it.
- A search drops an answer to anything but the current request. `useConversationSearch` never shows content from an earlier key, while `useMessageSearch` keeps the previous hits visible while the next query loads so the list does not flash empty.
- 展开后台命令的 `start` 卡片时按 `200` 行、`16 KiB` 读取尾页，运行中每秒带 `ifTotalBytesChanged` 轮询，无变化不替换输出，读到终态（若终态帧标为 `unchanged` 则补一次无条件尾页读取）后停止轮询。读取失败后最多退避至 4 秒并保留已读内容，宿主明确返回 `SESSION_NOT_FOUND` 时停止读取。日志响应同时为同步模块提供该命令的状态，保证刷新后展开卡片仍能操作正在运行的命令。调用 `loadEarlier` 时暂停跟随并按 `beforeLine` 向上加载（卡片内上限 1,000 行），`followLatest` 恢复尾页追踪；历史 `output` 与 `stop` 卡片不订阅实时日志。切换宿主、会话、命令或折叠时丢弃过期响应。

### Read-aloud automation

- Every finished answer present when a session opens belongs to the baseline. Opening a conversation never starts playback, and trimming back to an older answer does not read it for the first time.
- A reply claimed in one window is not read by another.

### Routing

- A route write is suppressed while a route is being applied, and only the latest applied request may normalize the current history entry.
- The session named in the URL is retained until directory and message bootstrap catch up. A route that startup would drop is not acknowledged.
- An empty route supersedes pending startup and closes Settings.

### Directories and projects

- Directory priority is session, worktree attachment or metadata, draft override, chat root, then the global directory. The hook and the imperative resolver share this one ordering.
- A managed chat never falls back to the active project, because that project's files, commands and skills would leak into the chat, and project actions would run inside the chat folder.
- A concrete directory that resolves to no project owns nothing. Falling back to the active project there shows one project's knowledge under another project's name; the fallback exists only for states with no directory at all.
- Settings has its own project selector and never activates a project, so reading another project's MCP servers does not relocate the rest of the app.

### Worktrees and git surfaces

- A secondary worktree is probed at its toplevel, not the active subdirectory, so worktree operations receive a valid root.
- A cached "not a repository" answer goes stale when a terminal or agent runs `git init`, and a cached "no commits yet" goes stale at the first commit. Opening the surface probes again; it does not poll.
- Repository discovery runs per opening because a submodule added outside the app leaves no event behind.
- A selected repository that no longer resolves is dropped and discovery runs again. Repositories that already failed a probe are not auto-picked again, which would loop probe and discovery.
- An established root keeps its own data and offers its submodules in the picker. Only a root with no repository auto-selects a nested one. That guess is not persisted and yields once the root has its own commit.
- A worktree whose creation has not finished looks dirty: its setup commands and initial git reset are still running. Surfaces that report uncommitted changes consult the pending state and show nothing instead of reporting bootstrap noise.

### Keyboard, focus and window behavior

- Shortcut handling is scoped by surface: the phone layout and the desktop shell each receive only the chords their UI can act on.
- A completion key typed into an editable target is a deliberate sequence only when the prefix was armed from that same target. Otherwise it is typing and must not be swallowed.
- Double Escape from a chat's composer stops that chat's run; the first press arms the prompt and the second within three seconds stops it. An Escape already prevented was spent by the composer itself.
- The Shift flag follows `shiftKey` on every keyboard and pointer event rather than pairing Shift keydown with keyup, because a keyup can be swallowed. Window blur resets it.
- The document root never scrolls. Chromium still scrolls hidden-overflow ancestors programmatically, most visibly to reveal a textarea caret, so root scroll is snapped back to zero.
- `useContextPanelSpring` 驱动右侧上下文面板的开关和双击/键盘改宽弹簧过渡，拖拽期间通过 `runner.syncSize` 同步起点宽度而不覆写正在拖拽的 DOM 样式，并经由可选 `onFrameSize` 回调让调用方按帧同步关联顶栏宽度。
- `useHorizontalOverflowAttr` 通过 `ResizeObserver` 监听单行容器的水平溢出（`scrollWidth > clientWidth + 1`）并同步 `data-overflow="true"`，让末端渐隐遮罩仅在内容真实截断时启用，避免短文本边缘被淡化。
- `useTabCloseFocusRestore` 在键盘 `Delete`/`Backspace` 请求关闭标签后等待提交确认目标已移出列表，再把焦点移向最新的权威激活标签（无则回退相邻标签），避免关闭守卫取消时误漂焦点或与 MRU 切换冲突。

### Desktop and mobile platform

- The tray and dock badge admit only sessions with a sidebar row. Sessions from unconfigured directories cannot be opened or cleared from there, and pending approvals follow the same rule.
- Tray status comes from the status map, not the session list: a session can have a live status before it appears in a list, and several stores can list it. A session is active when either the synced child stores or the cross-project map says so.
- Push visibility reads the document's visibility and focus, reports changes, and sends a visible heartbeat every 20 seconds while the page stays open. `pagehide` reports hidden.

## Decisions

### Why the chat timeline uses gesture generations and not timer windows

Timer windows had to infer whether a scroll write came from the hook or the user. A generation counter records the user's gesture directly, so in-flight automatic movement can abort on its next frame. This removed the guard, settle and entry-stick timers.

### Why a form whose tool call ended no longer holds the turn

The permission and form indicators take priority so the user can answer a blocking prompt. Using the mere presence of a form as a hold kept the status idle after the tool call had ended, which took Stop and Queue away from a running turn (#5391).

### Why the queue falls back to the trailing assistant message

A missed busy event leaves no status entry while a turn still streams. The trailing in-flight assistant message is live evidence of that turn, so the queue treats it as busy and drains when the message completes or an idle status lands.

### Why Settings reads a project without activating it

Selecting a project in Settings used to call `setActiveProject`, which moves chat, sessions, files and git. Reading another project's MCP servers silently relocated the user, so Settings keeps its own selected project and leaves activation to the rest of the app.

### Why a chat draft never inherits the app's project directory

The chat root is managed by the server and is not the project the user was last in. Inheriting the active project exposed its files, commands and skills inside a managed chat. Until the server names the root, the draft has no directory.

### Why local TTS splits only the first chunk at a clause boundary

A long opening sentence delays the first audio. Splitting it at a comma or semicolon helps only there; clause splits inside every sentence chop prosody, and later chunks are hidden by playback of the previous one.

### Why the timeline loads a message link until the message or the history start

A link is an explicit request, so a typo or a reverted message has to be ruled out rather than silently leaving the reader at the end. A remembered reading position is a convenience and stops after a few history batches.

### Why `useOnDemandComponent` exists instead of `React.lazy` and `Suspense`

React keeps content that replaces a fallback hidden for at least 300 ms. Loading the module before rendering shows no fallback, so the first open of an on-demand surface is not held back.

### Why the provider logo glob is failable

Vite rewrites `import.meta.glob` at build time; a runtime without that transform, such as the Bun test runner, throws on the call. Keeping the call failable lets the hook fall back to the remote logo URL.

### Why the tray counts only sessions with a sidebar row

A session without a row cannot be opened or removed from the tray, and its dock count could never be cleared. It would also take one of the tray's limited slots.

### Why the tray reads the cross-project status map and not a directory snapshot

The cross-project map covers every session the tray can list, including one whose directory store has not loaded yet, and live events keep it current. Reading each directory's own snapshot would miss that startup gap and duplicate the same authority.

### Why a failed model-list request keeps the previous answer

An empty list reads as "nothing available" and leaves a restored walkthrough picker broken. A transport failure is not an answer, so the known list stands until a read succeeds.

### Why one clock drives every live readout

Each indicator with its own timer drew on its own schedule, and a page with many indicators produced a frame for each. One clock puts them in the same frames: a spinner beat every 250 ms, and one second for counters and blinks.


### Why popup previews register a dismiss layer

An image or diagram preview can open over a dialog or another preview. Each open preview pushes a dismiss callback, and one Escape listener closes only the newest; the shortcut handler stands aside while any layer is open. A handler per preview would close every layer at once, and a dialog-level listener would act on the page underneath.

### Why the markdown tool popup is owned by a host component

`MarkdownRendererToolPopupHost` renders its child with the popup handler and mounts `ToolOutputDialog` only after a preview was asked for. Markdown surfaces outside the transcript, such as the Files preview, get the same viewer without importing the dialog into the startup graph.

### Why auto-cleanup listens for interaction

The retention interval is measured in days of use. A page that nobody touches, or one in a hidden window, must not spend a day of that budget, so the hook starts a run only at startup or on a pointer, key or wheel event after the cooldown.

## 可视化帧的宿主

### Ownership

`useVisualizationTheme.ts` 把当前主题和字体度量转成 iframe 的主题变量；`useVisualizationDocument.ts` 负责解析请求、壳资产装配、按视口懒加载、`MessagePort` 握手与跨 `<React.Activity>` 保活；`useVisualizationStateSession.ts` 与 `useVisualizationTweakSession.ts` 让帧在 `runtimeKey` 就绪后 `observe` 状态与调参草稿，transient key 下不建立条目；`useVisualizationWideMode.ts` 维护聊天视口上的 `data-has-wide-viz` 计数。

### Invariants

- `entryId` 缺失或围栏未闭合时只返回骨架状态，不发 `/resolve`；`resolve` 失败与空结果（`missing`/`invalid`/`disabled`）是不同状态，分别显示错误卡和局部提示卡。
- 解析成功但壳资产失败时保留错误与重试；同一 `snapshotId + vizAssetsVersion + offlineOnly` 已经装配好的 `srcDoc` 在 `<React.Activity>` 重新显示时直接复用，不重置 iframe。
- 握手在 8 秒内未完成时进入错误态，不无限等待；abort 会同时移除宿主窗口监听。
- 握手 effect 只依赖帧身份与文档；变动回调（`onHeight`、`onFollowUp`、`onWidgetStateWrite`、`onTweak*`）经 ref 读取，不能用它们的身份重建握手，否则 cleanup 会与已发出的端口竞争。
- 已握手端口与 iframe 元素绑定缓存；effect cleanup 只解绑消息监听，iframe 仍连接时保留端口，离开文档时关闭。cleanup 后到达的端口立即 `close()`，等待状态就绪的 waiter 也从集合中移除。
- 状态与调参入口用 `useSyncExternalStore(subscribeRuntimeEndpointChanged, getRuntimeKey)` 读取运行时，`resolve` 键包含 `runtimeKey`；运行时切换后不会复用上一个端点的结果。
- 视口接近判断失败或容器不可测量时按“接近”处理，宁可比预期早加载，也不永久停在骨架。
- 宽画布计数只在帧处于宽模式期间持有；隐藏或卸载会减一，计数归零时移除属性。

### Why the port timeout lives in the hook and not in the bridge

`visualizationBridge.ts` 处于组件目录，不能使用 `setTimeout`；同时桥接只负责一次性握手，没有生命周期来决定“多等一秒是否还有意义”。超时属于宿主策略，放在 hooks 里通过 `withAbortDeadline` 实现，bridge 只接受 `AbortSignal` 以便清理监听。

### Why the assembled document is keyed by snapshot and asset version

`<React.Activity>` 重新显示会重新执行所有 effect，包括装配 effect。如果每次都先写 `loading`，iframe 会被卸载再重建，已握手端口随之失效。用 `snapshotId + vizAssetsVersion + offlineOnly` 记住已完成的装配，重新显示时直接保持 `ready`，端口缓存才有意义。

### Why the follow-up cleanup still calls setState

`<React.Activity>` 隐藏时间线时运行 effect cleanup，但组件仍然 mounted；切回时 effect 重新执行，草稿 state 不会自动清空。cleanup 里 `setDraft(null)` / `setSending(false)` 清掉隐藏前打开的确认框和“发送中”状态，避免切回后 `open` 为 true 而 `pendingRef` 已空，导致取消、Esc 和发送都失效。真正卸载组件时，React 19 对已卸载组件的 `setState` 是 no-op，不会产生警告。

## 思考等级滑块的动画循环

### Ownership

`useEffortSliderMotion.ts` 拥有模型菜单思考等级滑块的整套动画生命周期：spring 拇指、canvas 点阵轨迹与落位粒子、最高档的常驻脉冲/辉光、按压 glide、拖动草稿以及指针事件驱动的提交值；`useEffortLevelName.ts` 拥有等级名称的滚轮翻转、最高档流光和落位弹出；`usePrefersReducedMotion.ts` 订阅系统的减少动态偏好。绘图和关键帧的纯函数在 `components/chat/effortSliderMotion.ts`，组件只做渲染和事件接线。

### Invariants

- 帧循环、拇指辉光和名称流光都只在滑块可见（`IntersectionObserver`）时运行；`step` 返回 false 或元素离屏即停止或取消，重新可见时恢复，卸载时取消待执行帧并中止未完成的 WAAPI 动画。
- 受控值被父级拒绝时，松手后拇指弹回受控 `index`；`index` 的同步在 layout effect 里完成，父级接受新值时拇指从松手位置直接弹向新档位。
- `max` 变化（切换模型）时重置位置、速度、轨迹和爆发状态，新档位不是最高档就不会沿用旧档位位置触发到达特效。
- 拇指宽度、轨迹端点与特效层偏移都从实际布局测量，根字号缩放后绘制层与原生输入保持同一坐标系。
- `prefers-reduced-motion` 打开时不跑帧循环、不启动流光/辉光/落位动画；轨迹仍按静态绘制。
- 最高档的常驻循环（轨迹光脉冲、拇指呼吸、名称流光）是维护者选定的体验对齐项，只在菜单打开且停在最高档时存在，关闭菜单即卸载停止。
- RTL 下拇指位置、轨迹方向与粒子喷射方向按 `isRightToLeft` 镜像；左右方向键的加/减含义随之翻转。

### Why the animation loop lives in hooks

组件目录不允许新增 `useEffect` 和 `requestAnimationFrame`：同步 DOM 与外部资源的生命周期属于具名 hook。帧调度通过 `@/lib/timing/nextFrame` 的 `scheduleAnimationFrame` 完成，不在 hook 里直接调浏览器定时器；`step` 身份变化时取消旧帧并按最新一步重排，切换模型导致档位数量变化不会沿用旧档位数计算最高档。
