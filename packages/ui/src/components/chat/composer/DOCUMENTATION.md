# Composer

The chat composer: the prompt language, the editor that renders it, and the
path from typing to a sent message.

`components/chat/ChatInput.tsx` composes the hooks and render helpers in
`input/`. `input/` owns the composer's state and event handlers and connects
the language, editor, attachment and submission modules. `input/` has its own
`DOCUMENTATION.md` for the hook-by-hook composition.

Extension UI dialogs from Pi are not part of the composer. `ChatContainer`
mounts `components/chat/ExtUiPromptDialog.tsx` for the active session, and that
dialog reads extension requests and `ask_user_question` forms from
`sync/pi-ecosystem-actions.ts`.

## Module map

| Directory or file | Owns |
|---|---|
| `attachments/` | Reading dropped and pasted files, internal file-path transfer types, path normalization, and inline mention attachment filtering |
| `comment/` | The mobile comment composer, its draft, and its mode hook |
| `editor/` | The CodeMirror editor view, language decorations, theme, bidi handling, IME newline cleanup, height limits and DOM helpers |
| `input/` | The `ChatInput` composition: draft target, send availability, submission, queue actions, file intake, autocomplete state, mobile panels and rendered helpers |
| `language/` | Mention scanning, path scanning, prefix tokens, autocomplete triggers and the tokenizer that produces editor decorations |
| `state/` | The external composer text store, draft and pending-text hooks, mention completion, prompt history search, mobile viewport pinning and layout inset readers |
| `submit/` | `buildOutgoingMessage.ts`, `slashCommands.ts` and `forkCommand.ts` |
| `ui/` | Presentational controls: action buttons, attachment controls, autocomplete popups, context rows, floating panel, footer, draft target selectors, large-paste choice, mobile pill and history panel |
| `keyboardPolicy.ts` | Enter-to-send decisions per surface and modifier state |
| `largeTextPaste.ts`, `largeTextPasteOffer.ts` | Large-paste thresholds, pasted-context file creation and the offer gesture |
| `pastedSessionIds.ts` | Tracking pasted session ids so they can become session links |
| `sessionReferences.ts` | Building and loading session and session-message references |
| `text.ts` | Text insertion helpers for append, slash commands, inline insertion, image paste, links, Markdown pairs and ordered lists |

## Outgoing message

`buildOutgoingMessage` turns the composer state into one primary text, its
attachments, and additional synthetic parts:

1. Queued messages come first. Their text, attachments and context join the
   outgoing message.
2. The composer text comes next. `extractFileMentions` converts file mentions
   into attachments and removes their tokens from the text.
3. Inline comments, synthetic texts, session references and the skill
   instruction become additional context parts. A context part that carries
   instructions becomes two synthetic parts, one for the instruction and one
   for the payload.
4. The result is empty only when it has no text, no attachments and no
   additional parts.

`submit/slashCommands.ts` owns local command planning. `undo`, `redo`,
`timeline`, `handoff-review`, `compact`, `fork` and `clone` are local actions and
need a session. `btw` is the only prompt command and needs a session too. A local
action keeps attached context with the draft. A prompt command sends its attached
context.

`submit/forkCommand.ts` runs `/fork`: it forks the session, sends the prompt
into the fork, and restores the text to the fork's draft if the send fails. A
stale runtime returns `stale` and sends nothing.

### Why `/clone` is an alias of `/fork`

The planning step maps `clone` to `fork`, so the autocomplete shows both names
and everything after planning sees one action. Pi's terminal has `/fork` and
`/clone` as two commands: `/fork` drops the chosen user message and puts its
text back in the editor, `/clone` copies the branch as it stands. Pialo's
`/fork` takes the `/clone` fork point, and `/clone` is its name for users who
learned it in the terminal. A second action with the same body would only add a
name to keep in sync.

## Invariants

- 每个编辑器实例的 undo 历史放在独立 Compartment 中。切换会话、进入/退出 /btw、切换新会话草稿的目标项目或目录，或新建会话导致整段草稿替换时，重新配置该 Compartment 清空历史，`Cmd+Z` 不会撤回上一个草稿；同一草稿内的补全、发送失败恢复和历史搜索不受影响。清空键在挂载时也会重新配置，因此移动端折叠后重挂载的编辑器不会带回旧历史。
- Windows 桌面启用浏览器原生自动更正（`autocorrect=on`），其他平台保持 CodeMirror 的句点保护值。
- `.cm-content` 在物理右侧预留 12px 通道给覆盖式滚动条，滚动条本身固定在物理右侧，因此该通道用物理 `padding-right` 而不是 `padding-inline-end`；外层容器不再重复留同侧内边距。点击 `[data-overlay-scrollbar-thumb]` 不移动光标，避免拖拽滚动条时把插入点拉到点击位置。
- 中日韩文字之间没有空格，CodeMirror 会把一整段连同标点当成一个词。`editor/wordBoundaries.ts` 把每个中日韩字符当作一个词单位：双击选一个字，词级前后移动与词级删除按字推进。相邻字符不是中日韩文字、或所在行含从右到左文字时，命令返回 `false`，交给 CodeMirror 自己的分组命令，因此拉丁词、bidi 段落和选区行为保持原样。
- `replaceRange` 未显式给出光标时按变更集映射当前选区：光标落在被替换区间内才移到插入文本末尾，落在区间外保持原位。程序化替换（补全、粘贴转附件、字段选择器）不会夺走用户放在别处的选区。

- A leading `!` stays in the message draft. The Pi host has no inline shell
  session, so typing or pasting `!` does not switch the composer into shell
  mode. A shell draft restored from an older build can still leave that mode
  with Escape.
- The editor text lives in an external store, and the CodeMirror view
  subscribes to it. React state does not carry each keystroke.
- A submission captures its draft, target, runtime, selections and effort
  revision before any asynchronous preparation. A later session switch cannot
  redirect the send or its failure recovery.
- A failed send restores the consumed text and attachments under the captured
  owner, and keeps content typed after the send.
- File intake reserves a citation before inserting the file's text. A rejected
  file receives no citation. Sends wait for current intake to settle.
- A mention that cannot be resolved stays as literal text. A resolved file
  mention becomes an attachment, and a resolved document or image mention is
  converted at send or queue time, because later queue delivery cannot read
  the source.
- A large plain-text paste can become an in-memory `text/plain` attachment
  named `pasted-context-N.txt`. The first paste stays in the draft and offers
  the conversion; a second identical paste within one second converts it. The
  attachment then uses the normal send path.
- One composer instance serves a column across its draft-to-session
  transition. Remounting it would lose focus and interrupt the transition;
  `draftPresentationExiting` lets the draft chrome fade without moving the
  editor.
- A recognised slash command carries a command mark in the editor: the theme
  colour on a light fill. The names are the Pi catalog plus Pialo's own
  commands (`LOCAL_COMMAND_NAMES`), so `/btw`, `/fork` and a prompt command mark
  the same way.
- `language/triggers.ts` owns what opens an autocomplete list: a command word at
  the start of the draft, an inline `/skill:` word after a word boundary, an
  `@` mention, and an emoji trigger. `$` and its IME spellings no longer open a
  picker; they stay inline skill references. A pasted input source never opens
  the emoji list.
- A command selection replaces the word under the caret and keeps the text
  after it. An inline `/skill:` search filters the command menu to the skills
  the current directory offers for inline reference. The start-of-message list
  also carries manual-only skills, because `/skill:<name>` is their invocation
  path.
- Text inserted programmatically does not open a typed-token picker.
- The mobile pill and the full editor share the same draft. A morph between
  them keeps dictation and open panels mounted.
- 移动端在发送与入队等待 `waitForPendingInput()` 期间通过 `useMobileComposerShell.holdSend` 保持展开态，防止首次点击发送或入队触发 `pialo:keyboard-intent` 收起键盘时在真正提交前折叠输入框；若释放前编辑器重新获得焦点，则取消延后折叠。
- 聊天引用草稿在 `ComposerContextRows` 中按出现顺序分配从 1 开始的编号，折叠与展开行均用 `ChatQuoteNumberCapsule` 替换普通图标，并通过 `usePublishedChatQuoteMarks` 把同一份编号与编辑/删除回调发布到高亮层；未挂载高亮上下文时只渲染普通行而不分配编号。
- Android 浏览器中 `useMobileViewportPin` 会约束 `[data-composer-rows]` 的 `maxHeight` 并调用 `ComposerEditor.setHeightBound` 与 `revealCaret()`，让长草稿和顶部上下文行停留在软键盘上方且底部操作栏紧贴键盘顶边。
- The permission dock, form dock and BTW panel mount inside the composer form
  and outside both editor variants, so showing one does not resize the
  transcript or the composer.

## Decisions

### Why the draft target picker labels standalone chat and separates it from projects

Listing standalone chat as a flat row labelled "Chat" above the projects with a trigger that fell back to "Choose project" made it look like a menu header or an unselected state. Both desktop and mobile pickers now label it "Standalone chat", show that same icon and label on the trigger when selected, separate standalone chat, the "Projects" group, and "Add project…" with dividers, and keep "Standalone chat" searchable by either the standalone label or chat terms while hiding non-matching segments during a search. `ProjectPickerSheet` keeps the flat layout when no chat entry is passed, so project-only pickers such as Settings stay unchanged.

### Why a slash command is a marked token and not a chip
`@file` and `/skill:` become chips because they stand for an object the user picked. A slash command stays editable prose: the user retypes it or inserts an argument at the caret, and a chip would make the word atomic and unclickable inside. The decoration keeps the characters in place and adds only a colour, a light fill and a radius. It adds no horizontal padding either: inline padding on a CodeMirror mark shifts caret probing away from the character the user clicked.

### Why the draft text lives outside React state

Each keystroke would otherwise re-render the composer and its controls.
`state/composerText.ts` publishes text changes to the editor and to the few
subscribers that need the current value. Handlers read the live value instead
of the value from the render that created them.

### Why `!` no longer opens shell mode

The Pi host has no inline `!cmd` protocol. Entering shell mode created an
empty session and failed at the client. The interactive terminal panel and the
agent's `bash` tool already cover shell work, so the trigger is removed instead
of gaining a second command path.

### Why skills share the command menu

The command menu already owns filtering, ranking, keyboard navigation and row
labels. A separate skill popup duplicated those pieces and used a second trigger
set. Skills now arrive as `skill:<name>` command entries, so a leading `/` finds
commands and skills together. A mid-message `/skill:` search narrows the same
menu to the current directory's inline-reference skills. Manual-only skills stay
in the start-of-message list because `/skill:<name>` is how they load.

### Why attachment conversion happens at send time

The composer previews an image or document and keeps it attached while the
user edits. Converting at attach time would lose the preview and would run
extraction for files the user removes. The send path has the final model and
the final text, so it converts once, and the queued path uses the same builder
before the host stores the queue item.

### Why session links are tracked separately from pasted text

A pasted session id can become a `pialo://session/<id>` link only after the
session record is known. `pastedSessionIds.ts` records the range of the pasted
id. When the record arrives, the composer rewrites that range. Tracking the
range avoids scanning unrelated text and avoids changing an id the user typed
as prose.

### Why the permission control names the mode instead of using an icon

The shield glyph told nothing about the active mode, so the user had to cycle it
and read a tooltip to find out. The composer footer shows the mode name in a
chrome-less trigger, borderless at rest with a hover fill and status tint for
non-default modes, avoiding a box inside the elevated composer surface while
keeping the footer's compact height and type scale. Clicking it opens a menu, or
a sheet on a phone, that marks the current mode so one click reaches the wanted
mode. A phone uses the sheet because the footer sits at the bottom edge and
losing editor focus would collapse the composer under a menu. The keyboard
shortcut still cycles, which keeps the one-key route. The safety net stays out
of the menu while no classifier is available; a mode the session cannot run with
would be a dead choice.

### Why a CJK character is its own word unit

CodeMirror groups text by character category, and its category table has no
entry for Han, Kana or Hangul: a whole Chinese sentence, punctuation included,
is one "other" run. Double-clicking selected the paragraph, and word-back or
word-delete swallowed it in one step. Teaching CodeMirror's categorizer about
those scripts would mean feeding it tens of thousands of literal characters.
The commands therefore act only when the character next to the caret is CJK and
decline otherwise, so Latin words keep CodeMirror's grouping. Lines that contain
right-to-left text decline as well: a CJK character is left-to-right even inside
an RTL paragraph, so moving by one does not match the visual direction there,
and CodeMirror's bidi-aware command stays in charge.

### Why a write during IME composition waits for its end and is not dropped

输入法组字期间直接替换文档会打断输入法并丢失光标位置，但直接丢弃应用回写会导致发送失败恢复的文本在组字中被吞掉。`ComposerEditor` 在组字期间把带新 `valueRevision` 的写回暂存为 `heldValueWrite`（同草稿增量按 `ChangeSet` 映射到后续组字变更上，跨草稿切换按整篇草稿暂存），并在组字结束后通过空事务先刷出浏览器尚未读取的 DOM 变更再落盘，同时清空跨草稿的撤销历史。在落盘前，`settledValue` 与 `getSettledValue()` 反映合并后的文本；发送与入队前通过 `waitForPendingInput()` 等待浏览器与 CodeMirror 完成下一帧的延迟输入读取，确保最后提交的字符与恢复的失败消息一起发出。

### Why the large-paste choice inserts at the paste point

The paste offer renders two buttons, and pressing one moves focus out of the
editor, which collapses the selection to the start of the document on some
platforms. Reading the selection at click time then inserted the citation at the
top of the draft. The selection is captured when the paste is intercepted and
both choices use it, so the citation lands where the user pasted.

### Why the composer does not own extension dialogs

An extension dialog belongs to the session and can outlive one composer
mount, for example while a chat is pinned or moved. `ExtUiPromptDialog` sits at
the chat container level and reads the session's ecosystem state. Keeping it
inside the composer would unmount a waiting dialog whenever the composer
changed shape.

## Formatted paste

当剪贴板带有 `text/markdown` 或 `text/html` 时，`useComposerPaste` 通过 `richTextPaste.ts` 将富文本默认转换为 Markdown 粘贴，并保留大文本粘贴提示、会话链接识别与 `@` 补全抑制。

- 优先级：`vscode-editor-data` 或自身复制标记（`data-pialo-copy`）保留原始 `text/plain`；其次使用非空 `text/markdown`（仅解开参考链接）；再次转换 `text/html`；其余回退到编辑器原生的纯文本粘贴。
- 转换覆盖加粗、斜体、链接、标题、列表、行内代码、代码块、换行、段落与非电子表格的表格行，并在代码编辑器来源及以 `!` 开头可能误触发 shell 模式的片段上保持纯文本。
- `ComposerEditor.insertText` 支持 `{ paste: true }` 以发出 `input.paste` 事件，使整次富文本粘贴成为一次撤销步骤。

## Testing

Run the composer suites with:

```sh
bun test packages/ui/src/components/chat/composer
```

The tests cover the tokenizer, autocomplete triggers, editor DOM edits, IME
and height limits, attachment intake, large paste, message building, slash
command planning and the mobile comment composer. `__tests__/text.test.ts`
covers the insertion helpers. `input/DOCUMENTATION.md` names the invariants
that follow the hook composition.
