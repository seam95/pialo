# Chat column

## Ownership

The column binds one shown session to its transcript, composer, navigation, loading state, and work-status placement. The sync layer owns session records and history loading; the timeline controller and scroll hook own row navigation and viewport positioning. Composer state owns inset calculation and publication, and the layout right slot owns the shared width animation for work status and the context panel.

## Invariants

- `ExternalTranscriptView` renders a read-only source with the shared
  `ChatMessage` rows and never mounts the session composer or sync hooks. Its
  focus entry scrolls to the matching row and marks the query, and it keeps a
  retry for a failed source. `BtwTabView` uses the same rows inside its own
  `/btw` tab; `ChatContainer` never sees a Pi child ID from that path.

- Session ID and directory travel together through deferred selection so timeline keys, subscriptions, and loader targets always refer to the same session. The live selection updates the sidebar, URL, and tab before the interruptible transcript transition finishes.
- A switch that the deferred value has not committed after 300 ms commits the target anyway. While another session streams, its store updates are urgent and keep interrupting the transition; the cap turns a multi-second wait into a short one, while a quiet switch still settles in its own time. Clearing the selection is never forced.
- A pinned column navigates locally and resets only when its owner supplies a different origin. Its timeline dialog is local; the main column uses app state so the global shortcut can open it. Returning to a parent is hidden at the pinned origin because that parent is already in the main chat, but remains available in deeper subtasks.
- Mobile message selections use a controller owned by their column so quoted comments reach that column's composer.
- A pinned session demands bootstrap for its own directory because app bootstrap covers only the current directory and globally selected session. History retention follows the actually rendered session through the deferred switch until commit.
- Automatic draft opening reads the live selection and rechecks the store inside the effect because routing or effect replay can select a session after render. The automatic flag preserves the persisted last-session pointer used by cold-launch restore.
- Archived space sessions are read-only, with execution also refused by the server. A new draft can still inherit the archive directory before sending, so archive read-only state requires a session ID.
- Read-only chats keep permission and form docks answerable even though they do not mount `ChatInput`. Parent and child views share those requests, so answering in either clears both; a running subagent also remains stoppable.
- Prompt ownership falls back to the global session record when the selected directory's live store has no record. Cross-worktree workers can read their transcript through the parent's directory; they stay read-only until Take over removes their operator-child metadata.
- Blocking requests cover the current session and descendant subagents. Unrelated sessions in the directory cannot block this column.
- Once the directory status snapshot arrives, an absent session status means idle because stopping the host can leave an incomplete persisted turn. Before authoritative status arrives, the incomplete-turn fallback uses the last conversation message because synthetic, skill, shell, and switch records can follow it.
- Part-update suspension applies only to the streaming message. The live tail overlays suspended parts.
- A failed initial history load shows its error and retry even if live notices already arrived. Partial records cannot hide an unresolved transcript's load failure.
- Only command subagent reports create separate transcript turns. Call reports finish their tool row, runs predating loaded history remain in the subagent list, and commands launched from reply code blocks stay in those blocks, preventing duplicate rows and transcript shifts.
- History trimming reacts to both turn starts and ends because queued prompts and agent loops can immediately start another turn. Its delay exceeds the send and turn-end glide windows; prepending history does not rearm it, and a reader away from the end retains history across columns.
- Loading older history releases live follow before prepending so content growth cannot pull the reader back to the end. Short, non-scrollable histories remain manually pageable, and hash navigation releases follow while its handler owns positioning.
- Linked-message probing precedes history traversal to avoid paging through a session for a nonexistent target. Only a 404 establishes absence; other failures leave existence unknown.
- Work-status readouts follow a draft's pending worktree or directory override so they describe where the draft runs. Pinned columns leave app-wide work-status flags to the main chat, which clears them on unmount so the header can restore its own readouts.
- Transcript edge fades track the scroller. Dragging its overlay scrollbar transfers ownership from automatic follow to the reader.

## Decisions

### Why prompt ownership also reads the global record

A cross-worktree worker can load its transcript through its parent's directory without joining that directory's session list. The global record already carries its ownership metadata, so a missing live record cannot expose an editable composer.

### Why hold the previous transcript and not immediately show a skeleton

A bounded hold avoids a skeleton flash between conversations while an uncached session loads. It ends when the target is renderable or the hold expires, and applies only when a previous session is visible and the target is not a newly materialized draft.

历史记录为空时，无论会话是否处于运行中，加载占位与加载失败重试卡片都会正常显示，避免运行中会话的历史尚未加载完成时出现无法重试的空白页；一旦运行中会话已有实时消息行，失败的历史读取不会遮盖正在展示的实时回复，仅在会话空闲时由错误卡片覆盖。

### Why close search during render and not in a passive effect

Search results belong to the session that opened them. Synchronous closure prevents a commit from focusing an old hit under a new session ID and producing a false missing-message notice.

### Why route search by focus and not a global chat shortcut

The focused editor retains its own search; an unfocused page routes the shortcut to the last pressed chat column. Disabled search leaves the shortcut alone.

### Why share the reply's speech key and not create an automatic-reading key

Automatic speech uses the reply message ID so its message button shows playback and can stop it. Busy and retry status keep the automatic-reading baseline active during permission waits even when `sessionIsWorking` pauses; pinned columns do not start automatic speech.

### Why retain timelines by session ID and not the full session key

The directory can settle after opening, so caching by the full key can retain a second hidden copy of the same session. The list still remounts on a full-key change; mobile retains only the open timeline because retained DOM increases web-view memory pressure, while other surfaces reuse recent timelines.

### Why keep a fixed history header and not toggle its slot

The load-older button toggles inside a permanently reserved header. Changing the height above the rows shifts an end-pinned transcript during sends and reverts.

### Why reserve composer space in the footer and not add list overlay height

The footer reserves the floating composer, its gap, and docked panels so the last line stays readable. Passing additional composer overlay height to the list double-counts that space; while working, the footer also covers the full composer height because the status row and live fade occupy its growth allowance.

### Why publish insets to readers and not through column state or inheritance

Resize observers write `--chat-composer-inset` and `--chat-composer-tail-inset` directly to registered readers so composer growth resizes the footer without rerendering the timeline or restyling every transcript descendant. The list's footer observer then accounts for the new height.

### Why observe the slot node and not only component mount

The session gate can mount the composer slot after the first commit. Node-based observation attaches when the element actually exists.

### Why learn resting height from the natural composer and not transient content

Read-only banners, mobile comment composers, and morph-pinned inline heights cannot establish the resting height. Their shorter measurements can otherwise leave the natural composer permanently classified as grown, hiding the recap until reload.

### Why place the recap in the tail spacer and not an answer row

Row paint containment clips content outside each row. The recap is absolutely positioned in the spacer so showing it never shifts the transcript, and it hides while work, composer growth, or a docked panel occupies that band.

### Why anchor composer riders together and not position them independently

A shared zero-height anchor on the slot's top edge makes the status row and scroll button follow keyboard movement and the mobile pill morph without jumps. The status row shares the pill's column and distance from the input; its glass chip lives inside `StatusRow` because the size-container root cannot shrink-wrap.

### Why reserve status height before measurement and not only after it appears

A fixed minimum reserve keeps the transcript end stationary when the status row appears a commit after opening. Measurement only extends that reserve and includes the external 8 px margin that the node's box omits.

### Why settle geometry before reveal and not fade an unsettled timeline

Each opened session has a reveal gate held until viewport positioning completes; the timeline then stays end-pinned unless the reader releases it, while measured row heights settle. A bounded settle still reveals continuously growing content, and immediate visibility after settling avoids delaying reading with a fade; Markdown highlighting only recolors its already laid-out geometry.

### Why close the reveal gate in a microtask and not directly in the layout effect

Rows can acquire holds in layout effects during nested synchronous mounts. A microtask runs after those effects and before paint, so the gate includes every hold for the commit.

### Why wire the history loader during render and not in a passive effect

The scroll hook needs history loading while the timeline controller needs scroll commands, so a ref connects them. Entry restoration runs in a layout effect of the same commit; the current loader must already be assigned, and linked-message traversal retains browsing history so trimming cannot restart its search.

### Why jump between turns and not smooth-scroll across virtual rows

Virtualized row remounts can cancel a long smooth scroll before its target. Prompt navigation uses an immediate jump; synthetic turns select the preceding real prompt to keep the rail stable, and 2 real prompts are enough to show the dots because two turns already need jumping back and forth.

### 为什么上下方向键只在用户自己的提问间步进，不经过其他会话发来的汇报

其他会话通过 `session.send` 投递的汇报（带 `metadata.pialo.promptedBy`，由 `readPromptOrigin` 读取）以及后台汇报回合在消息流中表现为 `user` 回合或独立回合；若按全部 `turnIds` 步进，会停在用户从未输入过的汇报上。普通的上下方向键保留对话区域原生逐行滚动；按住 Alt 的 `Alt+Up`/`Alt+Down` 在 `document` 上先于 `window` 级变更文件导航处理并阻止冒泡，统一消费 `usePromptRail` 产出的 `promptTurnIds`（由 `buildPromptPreviewsByTurnId` 构建）在用户提问间跳转：普通会话仅保留首个已加载提问（让代理创建的会话仍能跳回开篇任务）以及无 `promptedBy` 的用户提问，受管控子会话（`isOperatorChildSession`）保留上级发来的全部提问。当前视口停留在非用户提问回合内时视为位于前后两条用户提问之间，上键回到上一条、下键跳到下一条，位于最后一条用户提问下方时按不滚回底部的下键不触发跳回。

### Why preserve layout capacity and not measure the visible work-status card

The containing row supplies width independently of panel visibility, preventing visibility from changing its own fit measurement. Eligible panels stay mounted for animation, the right slot reserves the column while the context panel covers it, and an enabled panel that cannot fit remains available as an overlay.

### Why hold stopped-space loads and not wait for request timeouts

Session messages live inside the space, so stopped or unreachable spaces show their placeholder while loading is held. Space recovery and reauthentication retry held or failed loads so the error view ends with its cause.

### Why blink loading rows and not continuously pulse them

Hydration can wait minutes for host startup. Loading rows use the shared 1 s blink and stop animating behind the expanded composer.

### Why keep a minimum scroller width and not allow it to collapse to zero

The scroller keeps a 1 px minimum width because zero-width rows lose scrollable height and their saved scroll position.

### 为什么未消费子会话汇报条只在父会话空闲时显示，且读取失败保留旧快照

正常自动唤醒期间，待读备注会在父会话下一回合确认注入后清空；在 `sessionIsWorking` 为真时隐藏底部汇报条可以避免常规唤醒流程在末尾短暂闪现。当自动唤醒因上限或上次中断暂停、或子会话被手动停止而不会自动续跑时，父会话保持空闲，底部汇报条稳定呈现未消费备注并提示回复继续。`useSubsessionQueuedNotes` 在瞬时读取失败时保留上一份同会话的权威快照，避免网络抖动把待读汇报误清成空。

## Composer lifetime while the prompt is read-only

`ComposerSlot` keeps the composer mounted and marks it `hidden` with
`data-composer-hidden` when the prompt is read-only or the session is in message
selection. The banner or selection bar takes the visible place. Unmounting the
composer there would cancel a dictation in progress, drop the draft's editor
state and restart the editor when the session becomes writable again.

### Why the hidden composer is marked instead of only hidden

Dictation reads that marker when it confirms a recording: a send from a
composer the user cannot see would deliver a message with no visible cause. The
marker also lets the composer tell "hidden by this slot" apart from "off
screen", which a layout check cannot do in tests or inside a collapsed panel.

## 聊天视口容器

聊天视口的非滚动外层带 `data-chat-viewport=""`，并在 `typography.css` 中声明 `container-type: inline-size; container-name: chat-viewport`。它不挂在 `.chat-scroll` 滚动元素上，避免影响 `LegendList` 的吸顶与滚动测量。

宽可视化用 `@container chat-viewport (min-width: 52rem)` 判断能否外扩；根节点已有 `data-chat-width="wider"`/`"full"` 时不重复外扩。外扩时列宽本身保持在 `48rem` 上限，只有帧越过列宽并居中于视口。`typography.css` 因此不给聊天列写死内边距，宽窗口下用百分比（`3%`，夹在 1rem 与 1.5rem 之间）：百分比按父宽度解析，聊天被挤在展开的上下文面板旁时自动收到 1rem，全宽时才是 1.5rem。`/btw`、子代理侧栏和手机因为容器窄于阈值而保持列宽。内联宽画布会在 `[data-chat-viewport]` 上累计 `data-has-wide-viz`，`<React.Activity>` 隐藏旧会话时计数随 effect cleanup 清零；`tr-prompt-navigator` 始终固定贴近视口起始边缘（2px 内边距），常规间距下无论聊天列宽或是否存在宽画布都不会压到正文。
