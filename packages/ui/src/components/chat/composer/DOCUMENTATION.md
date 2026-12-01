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
need a session. `btw` and the magic prompts such as `summary`, `workspace-review`,
`plan-feature` and `schedule-task` build a prompt and can run from a draft.
The full list is `MAGIC_PROMPT_COMMANDS`. A local action keeps attached
context with the draft. A prompt command sends its attached context.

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

- 每个编辑器实例的 undo 历史放在独立 Compartment 中。切换会话、进入/退出 /btw 或新建会话导致整段草稿替换时，重新配置该 Compartment 清空历史，`Cmd+Z` 不会撤回上一个草稿；同一草稿内的补全、发送失败恢复和历史搜索不受影响。
- Windows 桌面启用浏览器原生自动更正（`autocorrect=on`），其他平台保持 CodeMirror 的句点保护值。
- `.cm-content` 在物理右侧预留 12px 通道给覆盖式滚动条；点击 `[data-overlay-scrollbar-thumb]` 不移动光标，避免拖拽滚动条时把插入点拉到点击位置。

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
- The permission dock, form dock and BTW panel mount inside the composer form
  and outside both editor variants, so showing one does not resize the
  transcript or the composer.

## Decisions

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

### Why the composer does not own extension dialogs

An extension dialog belongs to the session and can outlive one composer
mount, for example while a chat is pinned or moved. `ExtUiPromptDialog` sits at
the chat container level and reads the session's ecosystem state. Keeping it
inside the composer would unmount a waiting dialog whenever the composer
changed shape.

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
