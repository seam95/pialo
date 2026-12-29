# Chat composition

## Ownership

This module connects chat columns, message rows, composer controls, discovery
pickers and session feedback. The nested column, composer, message, Markdown
and timeline modules own their respective contracts. Sync owns authoritative
session records and execution state; runtime adapters own filesystem and
Pi host access.

## Invariants

- `ExtUiPromptDialog` renders Pi extension dialogs for the shown session,
  keyed by request id. Pi's `ask_user_question` calls render through `FormDock`
  and `TranscriptForms` like host form requests, so they follow the Questions
  placement setting and share the draft and reveal paths, while each keeps its
  own submit call.
- `ProjectTrustBanner` appears only while a project has pending `.pi/`
  resources or alias skills, and never blocks the transcript.
  `deferred` hides it after `Review later` until a pending item outside the
  deferred snapshot appears; the snapshot is persisted per project on the
  server.
- `ToolsHomeView` merges Pi subagents from `subagent.list` with the legacy
  child-session rows directly inside the right panel's tools home view. Pi rows
  read their transcript on demand and stop by child session id. Pi work-status
  rows and `Agent` tool rows open a read-only `subagents` tab keyed
  `pi-subagent:` on web and desktop, while the phone keeps the transcript
  dialog.

- A column's composer and transcript follow the same shown session. Pinned
  columns keep navigation, selection, draft input and focus local; app-wide
  pending input belongs to the main chat unless explicitly addressed.
- A nested BTW transcript can read another directory's store while its actions
  still belong to the containing column. Store directory and action target
  remain separate concepts.
- A pinned column follows a moved session's authoritative directory. Restoring
  a pin cannot admit an unknown folder; live session admission owns that step.
- Deferred selection takes an empty origin and a same-session directory change
  immediately. Deferring either can remount the composer or read a moved session
  back into the store it left.
- Review-session metadata determines independence even when an older record
  retains a parent ID. Only its presentation can make a review read-only.
- Chat text-size variables stay scoped to the column so interface text outside
  the chat retains its configured size.
- `chatLineHeight` (75% to 150%, default 100%) follows the same scoping: the
  chat column sets `data-chat-line-height` and `--chat-line-height-scale` only
  when the clamped value differs from 100%, leaving the default line-height
  rules untouched. Replies and Markdown scale from `1.625em`; user text parts
  marked with `data-user-text-part` scale from `--markdown-body-line-height`.
  Engines without CSS `round()` fall back to the unrounded `calc(...)` value.
- Message search mounts under a session key so an old hit cannot focus a
  message under a new session ID. Search reads the server index, including
  unloaded history, and navigation uses message links to load the target.
- Hidden reasoning is excluded from search. A reasoning target opens both its
  activity and reasoning folds before navigation; only the latest target stays
  active, and non-reasoning navigation clears it.
- Search highlights leave Markdown unchanged and repaint remounted rows.
  Matches stay within text nodes, and lowercasing that changes string length
  cannot supply source offsets.
- Timeline actions apply only to user prompts. Injected context folds back onto
  its prompt so a quote-only prompt has a searchable title; background reports
  remain independent entries.
- The timeline dialog keeps loaded prompts from being trimmed while open. Its
  initial selection agrees with its opening scroll so a second scroll cannot
  jump back to the first row.
- The branch view follows the host's current leaf and shows a hidden entry when
  it is a branch point. Linear entries stay aligned; selecting a row does not
  navigate until the user chooses an action.
- Dialog shells keep queries across opens, but message and goal subscriptions
  mount only while their bodies are visible or closing. Closed dialogs add no
  work to streaming session updates.
- Non-active message rows avoid context-store updates. Extension actions read
  their record at click time so part updates do not rebuild action lists.
- Long-answer slices share their message identity for search and quoting while
  only the first slice owns the navigation anchor. Turn-level copy includes the
  earlier assistant steps before the final answer.
- A recovered assistant step can carry a connection error while the turn
  continues in another step. That superseded step error cannot label the whole
  turn as failed.
- An error boundary recovers only a fallback that already exists when the
  session changes, preserving an error first caught in the new session.
- Session error feedback waits for a successful status snapshot before treating
  an absent status as idle. Synthetic and switch records cannot hide an
  unanswered conversation prompt, and an inline assistant error is not repeated.
  A recorded interruption is neither an error nor unanswered: it renders the
  neutral stopped state, so no error notice or no-reply recheck appears.
- No-reply verification rereads the session before showing its notice and keeps
  a bounded schedule of later reads. A failed read still settles verification;
  cancellation prevents an old prompt's result from affecting the current one.
- Assistant completion stamps finish turns; other roles use creation stamps.
  Applying assistant completion semantics to a prompt can make a fresh send
  appear unanswered since the epoch.
- Long errors mount only their preview until expanded. Expansion belongs to the
  specific error, and its full text has `aria-live="off"` to avoid announcing
  an entire provider response inside a status region.
- Goal creation requires an available progress-checking model and the web
  server's loop; managing an existing goal remains available without that model.
- Goal dialog updates seed only untouched input, including an asynchronously
  loaded file objective. Completed goals remain read-only because saving over
  the outcome would create another active goal.
- Goal usage stays absent until accounting supplies a number or a budget makes
  it useful. The goal's audit can continue after the agent becomes idle.
- Review offers inspect the whole working tree because sessions sharing a
  directory cannot separate their changes. A finished or disputed review stays
  visible until dismissed so its outcome remains available.
- Pointer interaction with mobile model, effort and goal-arm controls
  preserves editor focus. A blur can close the keyboard and move the tapped
  control before its click; opening a management sheet intentionally releases
  that focus, and the opening finger cannot select a sheet item.
- Model catalogs belong to the directory the composer sends to. Controlled
  selections never restore from the main chat's catalog or history. Loading a
  catalog establishes neither absence nor invalid effort.
- Display-only model metadata can come from another known catalog while the
  active catalog loads. Validation and sends still use the target directory's
  catalog.
- The model and effort shown describe the next send. Effort has 3 distinct
  states: a named level, `null` for explicit Default, and `undefined` for
  inheritance. A host-stored `"default"` also means explicit Default.
- 主聊天按会话读取下一次发送的模型和思考级别。桌面、移动端、快捷键和提交共用这份选择。
  宿主记录提供模型，记录缺少模型时可以读取已保存的会话选择或已加载的回复。
  运行提示读取正在执行的回复。消息标签优先显示当前消息的思考级别，
  首个 assistant 步骤的思考级别可供同一轮中的其他消息回退。
- Unreconciled session-record model switches supersede saved selections.
- Persisted selections hydrate once. History reloads cannot replace a newer
  saved pick or turn inherited effort into an explicit choice. A record that
  supplies no effort leaves the saved choice intact.
- Saved Auto remains authoritative over the routed model in history because the
  server replaces the sentinel before storing a message. Restore waits for
  routing availability, and live router model changes leave Auto displayed.
- Variant-array identity follows content so unrelated store updates cannot
  rerun effort restoration and flash inherited effort over a local pick.
  Missing discovery data preserves a choice; a genuinely unsupported level
  clears to inheritance, without creating an explicit Default.
- Only user model picks write the fallback model for new sessions. Restores
  cannot change that default, and BTW effort changes cannot change the main
  chat's remembered level.
- The composer has one menu for the model and its thinking level. The trigger
  shows the model name and the level; the level text is not a second entry
  point. The model tooltip names the level only while it is inherited (the
  model's or the user's default, or the last level used with the model); a
  level the user set says nothing the trigger does not. On a phone the two
  keep their own sheets.
- The level slider in the model menu runs from Default through the catalog's
  levels in catalog order, and a level outside the catalog leaves the thumb on
  Default without writing a choice. Moving it commits on the path a picked
  level takes and keeps the menu open. It shows only where a level can be
  committed: not in the BTW menu, whose level items never commit.
- Mobile sheets and composer layout use the same UI-store mobile flag, including
  tablets.
- Autocomplete registries update independently of query ranking. Commands use
  case-sensitive built-in precedence over plugin commands; skills match exact
  registry casing because their names reach the model.
- Mention searches keep results paired with their query. Session ranking uses a
  snapshot per query so live session updates cannot move the keyboard target.
  Extension and extended filesystem searches settle independently, and one
  failed search kind cannot discard another kind's hits.
- While a new query searches, settled rows retain popup geometry and selection.
  A new answer selects its best match before paint; additions to the same
  query preserve the selected row. Closing or replacing a query cancels its
  filesystem walk.
- Spaces continue mentions only for session titles. Session matches require
  literal title matches to avoid near-matches across many chats; the current
  session and subagent runs are excluded. File search sends the longest token
  and filters remaining tokens locally because its upstream query is single-term.
- File paths retain left-to-right layout in every locale because their marquee
  and fade geometry use that direction. Extension results follow file results
  so an existing Enter choice remains stable.
- Autocomplete height clamps apply only to fixed-bottom popups. Caret placement
  already supplies bounds, and downward-growing lists would feed their changed
  bottom back into measurement. Bounds include visual-viewport panning, with a
  minimum visible height during transient keyboard geometry.
- Snippet creation always opens its dialog before writing. An unmatched token
  such as `#42` cannot save a snippet through an accidental Enter.
- Draft headings remain shared for one visit to the new-session screen, including
  changes of draft ID. Their index is reactive state, and project-name
  substitution treats replacement metacharacters literally.
- File reference ranges parse before single-line suffixes so `:10-20` cannot
  truncate to `:10`. Fenced-output matching requires an extension-bearing path
  and does not recognize backslash-separated Windows paths; inline-code
  resolution reads the complete literal path and has no such limitation.
- Stat requests carry the session's directory header because the server's last
  browsed directory can differ. Directory-qualified cache keys use NUL to avoid
  path collisions; ambiguous basename matches remain plain text.
- Saved image citations use plain Markdown links because a leading `!` enters
  shell mode. Windows paths use forward slashes, and spaces and parentheses
  require angle-bracket destinations. Unconvertible HEIC stays a linked file
  because providers reject it as an image attachment.
- Modified web-session clicks retain browser navigation. Commit existence is
  checked asynchronously only on desktop, whose bridge can open a fallback
  after the click gesture; a web popup after that read can be blocked.
- Permission shortcuts run in capture so the composer cannot consume Alt+Enter
  as a newline. The newest pending request owns its column's keys, and Always
  requires save patterns because an unsavable rule behaves like Allow once.
- Form resets compare content, not object identity, so pending-list rebuilds
  cannot discard answers. A fading-out dock retains its mounted runtime key
  and cannot save old answers under a newly selected runtime.
- A dock whose only field is a plain choice sends the pick as the answer. A
  preselected option stays unsent until the user picks, a pick that opens a
  further question leaves that question to its own step, and a field with the
  Other input keeps the Submit step, so neither a default nor a mistyped
  custom answer can be sent without a click.
- The dock shows its step dots and `current of total` only when more than one
  question is visible; a single question gets neither.
- Form exports omit local routing IDs, while a recovered question's new-turn
  context includes only answered fields and preserves their typed values.
- Status-label width uses horizontal clipping so subpixel overflow cannot create
  a scrollbar and vertical clipping cannot cut descenders. Working-status
  presentation stays separate from the composer's own status bar.
- The status row times a running turn from the last user message and times the
  current action from the part that names it. The action time appears only
  after `ACTION_ELAPSED_SHOWN_MS` (10 s, `@/lib/elapsedDisplay`), the same
  threshold subagent tool rows use, so a short call cannot flash `0s`.

## Decisions

### Why composer highlighting uses positional emphasis and not every delimiter

Emphasis requires word boundaries so ordinary arithmetic and identifiers stay
literal. Weight and slant add to the winning construct's color; decoration
classes preserve font family and size so editor geometry remains coherent.

### Why highlight resolution sweeps boundaries and not every range per segment

Only active ranges compete at each boundary, with equal priorities preserving
input order. Adjacent identical segments merge once for all renderers to reduce
overlay spans and editor decorations without changing source offsets.

### Why fenced highlighting bounds synchronous parsing and not all languages

Only synchronously available language parsers color a bounded block; large,
unknown or failed parses retain the neutral base so typing cannot wait on a
language load or an unbounded parse. Container tags stay out of token colors
because they would tint ordinary prose across their entire subtree.

### Why diff highlighting retains line geometry and not an initial plain paint

The worker tokenizes the flattened diff once, and unchanged lines retain their
ready colors while updates finish. Cold lines reserve their layout until ready,
avoiding a visible plain-to-colored flash unless highlighting fails.

### Why the command menu retries a failed catalog load and keeps its own failure state

The menu opens against a directory that may differ from the one `ChatContainer`
loads through `usePiCatalog`, so it loads the catalog itself. That hook writes
an empty catalog on failure, which marks the directory as loaded and leaves the
menu empty for good; the menu retries twice, one second apart, and only then
shows its empty row. The retry timer comes from `createPiRetry` in
`lib/timing/pi-timers.ts`, which owns the timer and drops a cancelled retry
before it can touch the state of an unmounted menu.

### Why Pi questions share the form surfaces and not their own floating dialog

`ask_user_question` answers through a Pi tool response while host forms answer
through a form request, so the two keep separate submit calls. They still share
`FormDock` and `TranscriptForms` for placement, drafts and reveal, because a
fixed dialog ignored the Questions setting and covered transcript rows. The
`piQuestion` prop tells the panel which submit call to use.

### Why the thinking level is a slider in the model menu and not its own menu

The level belongs to the model of the next send, so it sits under the model
list and the composer keeps one trigger for both. The levels are ordered from
off to max, and a slider shows that order where a list of items does not.

The top step carries the 21st.dev Effort Slider treatment as the reward for the
model's maximum: a dot lattice grows out of the thumb toward the inline start
of the track with travelling light pulses, a particle burst fires on arrival,
the thumb breathes a glow, and the level name shimmers. The lattice replaces
the old star-filled fill. The levels stay the model's own variants plus
Default, not the six fixed levels of the original component: models differ in
what they offer and Default is the absence of an explicit pick. The top step
is therefore whatever `levels.at(-1)` is, and a model with a single level gets
no trail.

It is a native `range` input (`EffortSlider`) as the interactive layer, which
brings touch, right-to-left direction and the menu's key contract with it. The
visual layer is drawn by the component: two canvases for the lattice and the
burst effects, a drawn thumb, rings and flash under the input, whose own track
and thumb are transparent so the drawn thumb shows through while its thumb
keeps the hit area. Arrow keys move one level at a time because the native
step is `1 / levels.length` and rounds back to the current level; Left and
Right swap meaning in RTL. Up, Down, Home and End still stop bubbling so the
menu around it keeps its list navigation.

The model menu's list leaves 9rem of the available height when the slider is
shown (4rem otherwise): the search row and the footer with the slider measure
about 137px together. The list's own limit then matches the room the popup
gives it, instead of leaving the popup's max height to cut the list after its
first layout.

Default takes the first step. It has no level name and is not "weaker than
off", which is how the order can read; a separate Default control next to the
slider would say it better, at the cost of a thumb with no step to stand on.

### Why the top level keeps a running animation

The original component's top step is alive while it is on screen: light
pulses run along the trail, the thumb glow breathes on a 2.6s loop, and the
name shimmers. The animation contract normally treats a long-lived infinite
animation as a cost, and an earlier version of this slider kept the fill and
stars still for that reason. The maintainer chose to match the original
slider's experience in full, so the loops stay. The cost is bounded: the loop and both
WAAPI loops (thumb glow, name shimmer) run only while the slider is in view
(IntersectionObserver) and the menu is open (closing unmounts the slider), and
`prefers-reduced-motion` stops the loops, the trail's pulses and the arrival
burst, leaving the trail drawn still. The effects canvas extends 1.5rem below
the track and 0.75rem to each side, the room the menu footer already gives,
so its overflow never grows the popup scroller's scrollable area. The effort ramp uses the indigo `--effort-energy` tokens rather than
the original's violet so it stays inside the neutral chrome; the glow, rings
and particles are mixed from that token.

### Why the fill follows the pointer and submits on release

The input's step is a fraction of a level (`1 / levels.length`), so while the
pointer is down the native control reports where the thumb really is. The
component keeps that value in local state, moves the drawn thumb to it, and
previews the level name; on release it rounds to the nearest level and calls
`onSelect` once. A keyboard step never enters that preview, so arrows and
Home/End submit immediately. The browser also fires `change` after a release,
and that repeat is skipped so a drag submits once. A press glides the thumb
on the spring to the press point before pointer moves take over, as the
original slider does.

### Why a lone choice submits on the pick and a preselected option does not

A form with one plain choice has nothing left to confirm, so the dock sends
the pick and saves the click. The send belongs to the click rather than to a
value change: `initialFormValues` seeds a field's `default`, so an effect that
watched the value would answer the question on mount and pass the agent's own
suggestion off as the user's. A field with the Other input keeps the Submit
step, because picking an option there may be followed by typing that answer.

## 会话内查找与子代理聚焦

活动聊天列接管 `find_in_file`：焦点在文件编辑器、Diff 或其他查找表面时让渡。`useChatSearch` 按会话和目录隔离查询与游标，防抖 150 ms 调用单会话正文路由，上一条和下一条通过现有历史加载与消息滚动定位。消息滚到视野后，`scrollSearchMatch.ts` 会先滚内层可滚动容器：纵向始终居中，横向（宽表或未换行的代码块）仅在匹配片段被截断时移动并忽略 `overflow-x: hidden` 容器，避免把已经可见的列挤出视线。`ChatSearchBar` 在合成输入期间不处理 Enter。

统一面板和归档页的子代理命中会发布实例隔离的聚焦请求，由子智能体详情视图消费并通过 `piClient` 读取目标窗口；重启后在线列表为空时仍可渲染历史窗口。目标被移除时显示过期提示。

## External transcripts

`ChatView` and `ChatContainer` accept an `externalTranscript` source for a
read-only transcript that is not a normal session: a Pi subagent record, a
search target window, or another host-provided slice. The source carries its
own loading/error state, working state, retry and optional focus entry. The
external branch mounts before any session hook, so a Pi child ID never reaches
the ordinary session loader, read marking, editing or send paths. Only the
session channelled through `ChatContainer` (no external source) keeps the
session composer and its writes.

`btwBoundaryMessageID` trims a pinned `/btw` transcript to the messages after
the fork's inherited-history boundary. The same column still owns its own
composer and sends to the fork.

## 审批对话框拒绝说明

`ExtUiPromptDialog` 仅在 `purpose === 'approval'` 的 `select` 或 `confirm` 对话框中提供按需展开的拒绝说明输入框，默认折叠。用户点击同意或非拒绝项时不发送 `reason`，仅在拒绝或关闭（`null`）时裁剪并透传非空说明；输入框内按 Enter（非输入法合成期间）阻止提交和冒泡，按 Escape 清空并失焦而不关闭对话框；切换 `dialog.id` 时重置输入状态，请求失败时保留草稿便于重试。
