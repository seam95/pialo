# Chat input composition

## Ownership

This directory owns the ChatInput composition, its local state, event handlers
and rendered form and dialogs. The parent composer directories own the prompt
language, editor, attachment conversion and outgoing-message builders.
`ChatInput.tsx` keeps its existing props and memoized export. It connects named
domain objects; each consumer's dependency type selects only the fields it uses.
Draft text, editor lifetime, completions, drag state, history search, mobile
panels and pending attachment work have separate owners. Runtime detection and
preferences are inputs to these owners.

## Invariants

- `BtwComposerOwnerContext` decides which composer owns `/btw`. On web and
  desktop the main composer stays on the main session, and the side `/btw` tab
  mounts its own `ChatInput` with the parent scope. Mobile keeps the old main
  composer takeover because it has no context panel. A `/btw` request from the
  main composer hands its text and attachments to that side composer; a
  request with a question uses the pending request's `autoSubmit` to send the
  first turn there, and sets `replaceExisting` when a fork already exists so
  the side composer switches to the pending draft and replaces the old fork
  from the parent's latest history. Side composers match requests and store
  state by `btwPanelSessionId` rather than `currentSessionId`, because an
  established fork's composer has the fork ID as `currentSessionId`. The side
  scope treats its composer as the `/btw` owner even before a fork exists, and
  a creating or destroying panel blocks the send instead of routing it to the
  parent session.

- Hooks run unconditionally in the same composer instance. Effects retain their
  ordering, including draft restoration before pending text is consumed.
- The text store, editor view, refs and stable handlers keep the original
  composer lifetime. Moving state into a hook adds no subscription.
- Render helpers return the existing JSX without introducing component or DOM
  layers. The file picker stays mounted outside the pill/full-editor branch.
- Submission captures its target and recovery state before asynchronous work.
  Extracted action and failure handlers receive that same captured state.
- 历史用户消息编辑保留原输入框的草稿。编辑框从用户正文填充。重新发送时按正文里的链接重新读取会话引用。只有提交编辑稿时才导航会话树。导航取消或发送失败时保留编辑稿，重试先核对当前分支。
- 编辑框就是主输入框加上顶上一行引用。正文区与主输入框编辑区同样高、同样随内容增长到八行封顶，底栏与主输入框底栏同高并承载取消和发送；一行消息的编辑框恰好比主输入框高一个引用行。
- 主聊天输入框和发送入口按同一会话读取模型与思考级别。新会话草稿从配置读取默认值。
  入队时捕获该消息的模型和思考级别。
- Dependency types select the fields a module consumes. Type-only imports do
  not introduce runtime dependencies between the composing hooks.
- `useComposerSending` creates and publishes both outgoing handler refs. Queue
  and submission mechanics receive those refs, and external submit requests
  follow draft restoration. Dictation handles only recorded transcripts.
- 发送与入队共享 `preparationsRef`（普通操作按草稿键加锁，`queuedOnly` 按 `[draftKey, queuedMessageId]` 加锁）。异步等待附件或输入期间重复触发或相互抢占只提交一次，不同队列项互不阻塞；内部续跑透传 `endPreparation`，在跨分支转交、执行动作命令或清空草稿前释放锁；待发内容统一由正文、引用附件与评论草稿决定，不再因残留 `attachedFiles` 误判可发送。
- Abort prompt ownership follows the session being left. Abort acknowledgement
  and shortcut reach belong to controls; file-drop eligibility belongs to drop.

- New Chat text keys on its Chats bucket while its prepared directory changes,
  so the first keystroke's directory preparation cannot clear or strand text.
- Draft restoration precedes pending-input consumption. Deferred focus is
  replaceable and cancelled when history search opens, so an old frame cannot
  steal search focus; pinned chats focus only when already being worked in.
- 聊天重新激活时，仍打开的模态弹窗保留焦点。正在关闭的弹窗允许焦点回到聊天输入框。
- Input handlers read the live document even before React renders the previous
  key. IME composition bypasses autocomplete interception, including WebKit's
  keyCode 229 fallback.
- A leading `!` stays in the message draft. The Pi host has no inline shell
  session, so typing or pasting `!` no longer switches the composer to shell
  mode. A shell draft restored from an older build can still leave it with
  Escape.
- Empty-composer history recall edits the newest queued message when present;
  recalling a copy would queue it twice. Local and extension action commands
  execute before attached context or queue items are consumed.
- A new worktree stays pinned while its list refreshes so target validation
  cannot reset the draft to the project root. Target dialogs retain the project
  they opened for even if the draft changes.
- Attachment and reference callbacks retain the draft they started with.
  Completion after a switch updates that draft's saved state, never whichever
  composer now owns focus. References that fail to load leave no empty chip.
- File intake reserves a citation before inserting its text, follows converted
  filenames, and cites rejected files only after successful attachment. Sends
  and queue writes wait for current intake to settle.
- Text and attached comments determine which files leave with a send, with
  annotation screenshots included. Deleting a citation omits its file while
  undo can bring it back; names survive reload as unavailable chips.
- Mentioned documents and images convert at send or queue time because later
  queue delivery cannot read those sources. Queue capture resolves confirmed
  mentions, snippets and context against what the user saw when typing.
- Session-link and reference resolution publishes results synchronously to refs
  so an immediate send sees them. A second send cannot overtake an outstanding
  resolution, and an unreadable link remains literal text.
- Shared-page keys go only to server intake and never remain in queued or sent
  text. A pasted shared page replaces a selection directly; wrapping it as a
  Markdown link could leave its key in the draft.
- The outgoing send captures identity, selections, effort revision and recovery
  context before any asynchronous preparation. A later session switch cannot
  redirect either the send or its bookkeeping.
- Every failed send restores consumed text and context under its captured owner
  while preserving newly typed content and new attachments. A failed queue
  write restores its captured items by the same rule. A queued-only send has
  already taken its text out of the queue, so a failed one returns that text to
  the composer instead of dropping it.
- Sending during a turn asks the host to steer, and the queue row's Send is a
  send too. An explicit steer request is not downgraded to a prompt when the
  composer's own activity reading looks idle; the host owns idle versus
  running. Ctrl/Cmd+Enter keeps meaning send now, so it steers while the
  configured follow-up behaviour stays with plain Enter.
- The queue target is the session the composer's input belongs to: the btw
  fork while btw is active, the main session otherwise. On mobile the composer
  stays bound to the parent, so the target follows the fork's own id and
  directory, and the running check reads the fork's phase. A queued message
  carries the btw model, follows the direct send's context rules (the boundary
  instruction, none of the parent's pending context, references or file
  mentions), and running actions are not attached to it. Before the first
  question creates the fork there is no target, so Enter submits plainly and
  the submission path creates the fork.
- A send that takes several queued rows removes them from the host one by one,
  each removal carrying the revision the previous one returned. A row the host
  refuses to give up stays queued on both sides and is left out of the send.
- Stop puts queued messages back as queue rows with their files and context,
  and leaves the draft as the user left it. Writing them into the draft as well
  sent them twice on the next send.
- Editing a queued message removes it from the queue and restores its complete
  content from the owner, including attachments and armed goal, into the draft
  that showed the row even when the user has since switched drafts. Scheduled
  or already-delivering items stay outside manual delivery to prevent
  duplicates.
- A queued goal travels with its captured message. A queued-only send leaves
  the normal composer's armed goal and remembered effort unchanged.
- A question that still holds a turn requires inbox delivery because waiting
  for idle would deadlock the queued reply. Deferral follows successful message
  admission, while shell and local action commands cannot defer that question.
- Comment mode's only submit attaches the comment. Normal sends and queue
  actions remain inert, normal draft state stays intact, and the comment's
  recording cannot deliver a transcript to the normal draft.
- Dictation belongs to its starting draft. Its composed text reaches draft state
  before submission so failure recovery retains it; an absent mobile editor
  cannot stand in for the pending draft. All dictation exits release submit holds.
- Mobile panel state publishes before blur so keyboard dismissal cannot collapse
  the editor beneath the sheet. Native picker handoffs avoid briefly restoring
  the keyboard between overlays, and iOS focus restoration stays inside the tap.
- The mobile dictation engine and model-sheet hosts stay outside pill/editor
  conditionals so a morph cannot interrupt a recording or hide an open sheet.
  Salvage text height respects editor and screen bounds before becoming a floor.
- Reference-picking and large-paste choices remain scoped to their original
  draft. Delayed paste actions read live text and attachments, but insert at the
  selection captured when the paste was intercepted: the choice buttons take
  focus, and a collapsed live selection would move the citation to the start of
  the draft. Unmounting a focused composer disables native image commits for the
  next keyboard field.
- Programmatic text restoration does not open typed-token pickers. Completion
  marks its occurrence before the synchronous edit callback resolves another
  trigger, and caret edits place text and selection in one transaction.
- Command completion replaces the word under the caret, keeps the surrounding
  text and leaves the caret ready for a requirement. An inline `/skill:` search
  passes its inline flag to the command popup; a start-of-message search does
  not. The command word is read from the live editor document, because the draft
  store does not yet carry text an IME is still composing; picking a command
  mid-composition must not fall back to replacing the whole draft.
- 选中后立即执行的命令（`compact`、`tree`）先删掉光标处的斜杠词再执行，
  因为搜索词只是查找入口，不是草稿内容。
- A native first-message request waits for the target project's defaults. Existing
  draft content receives its text without auto-send, and a request for a different
  draft is dropped so a shortcut cannot clear or send user-owned content.
- Pending form and permission scope follows the column and descendant sessions.
  BTW sends and Stop use the fork's activity while queue actions still belong
  to the parent; promoted forks explicitly retire their retained boundary text.
- A stopped isolated space is rejected before catalog checks because its catalog
  cannot load. Folder probing skips container paths because host stat cannot
  establish their existence.
- Bookkeeping references are attach-time snapshots whose failures cannot turn an
  accepted send into an error. New-session bookkeeping reads the minted ID only
  when the captured send had no session, preventing a switch from redirecting it.
- Extension chips reopen the declared panel or dialog with their item; opening an
  already open panel cannot toggle it closed. Removed or unsupported extensions
  report unavailability rather than opening an empty host.
- Model metadata, visible-agent arrays, language registries and controlled
  selections retain identity when their content is unchanged so typing cannot
  repeatedly scan catalogs, retokenize the editor or rerender controls.
- The goal counter passes changing text length only while armed so ordinary
  typing cannot rerender the footer. Acknowledging an abort clears the previous
  run's hold so working feedback can resume for the next run.

## Decisions

### Why the edit box is the composer plus a quoted line and not a box of the composer's exact height

The edit box reuses the composer's rows: a text area with the editor's padding and
height rules, and a footer with the composer footer's height that holds Cancel and
Send where the composer keeps its actions. The quoted line and attached
filenames sit above the text in one row; a filename row of its own was one more
line than the composer.

Two shapes were tried and dropped. A box pinned to the composer's exact height
stopped the transcript from moving, but a message of more than one line then
scrolled inside a single line of text area. Folding Send into the quoted line
and dropping the footer kept the box short, but it no longer looked like the
composer: Send left its usual corner and the footer was gone. The edit box being
one quoted line taller than the composer at rest is the accepted cost of it
being the same control.

The form carries `data-composer-transient`, like the mobile comment composer and
the read-only banner, so the transcript's resting composer height is not
replaced by the edit box's while an edit is open. The text area's cap is
`calc(12em + 1.5rem)`: eight lines at the 1.5 line height plus its padding, so it
follows a larger interface font where a pixel value would stop at five lines.

### Why the file picker keeps one node and not one per composer variant

The input stays outside pill and full-editor branches so variant changes cannot
detach an open native picker or clear its shared ref. Its memoized wrapper also
avoids React reapplying unchanged name and type attributes during streamed updates.

### Why optional dialogs mount on first open and not merely render closed

Attachment previews bring the diff and Shiki stacks, and guest dialogs bring the
extension bridge. A closed lazy component still loads its chunk, so these bodies
mount only after their first open and remain available for closing animation.

### Why mobile composer state outlives the editor node

The collapsed pill has no editor node, so preset and dictation submissions carry
explicit text and read pending draft state. The kept CodeMirror view avoids
rebuilding an editor inside the expansion tap before the browser can paint.

### 为什么入队保持当前阅读位置而不跳回底部

入队消息直接展示在浮动输入框上方的队列条中，不会向聊天记录插入新行。直接发送仍保留 `scrollToBottom` 让新发出的消息进入视口，而入队操作保持用户当前的滚动位置，避免打断正在翻阅历史或阅读长回复开头的读者。

### 为什么补全选中时先聚焦再在单次编辑器事务内替换

会话引用、表情与文件补全在点击列表行时可能已让编辑器失焦，若先改草稿再等下一帧设光标，期间键入的字符会失去触发词或跳回文首。选中项统一先聚焦编辑器，再在同一次 `replaceRange` 事务中替换输入词并落定光标。

### 为什么等待后恢复的发送或入队必须校验起始草稿

当发送或入队因等待附件读取、输入读取或表单关闭而异步挂起后，通过 handler ref 恢复时屏幕上可能已切到另一个会话。恢复调用携带起始草稿键 `startedInDraft`，若当前草稿已变更则直接丢弃本次恢复，避免误把另一个会话未写完的草稿发出去；同时发送清空草稿前通过 `clearDraft` 校验文本未被新输入覆盖，发送失败或编辑队列消息时按所属草稿与运行时完整恢复文本、附件、评论与隐藏上下文（`useHeldQueuedSendStore` / `useHeldQueuedSendRestore`），并保留当前输入框里已写好的草稿内容。

### Why stable callbacks are event-only and not render helpers

Their identity lasts for the composer lifetime while the closure updates with
the latest render. Calling one during render can observe the previous closure;
event-time draft reads use the live text store or editor.

### Why hooks and render helpers share the composer instance

Keeping the existing state and effect lifetime preserves editor focus, pending
work and memoized child props. Separate stateful component trees or a new shared
context would change those lifetimes or their update boundaries.

### Why dependencies travel as domain objects

The composition connects owners without destructuring and reassembling their
implementation fields. Render helpers consume the same typed slices, keeping
form and dialog wiring independent of a state's internal declaration order.

### Why `!` no longer opens shell mode

The Pi host has no inline `!cmd` session protocol. Entering shell mode created an
empty session and then failed at the client. The interactive terminal panel and
the agent's `bash` tool already cover shell work, so the trigger is removed
instead of gaining a second command path.
