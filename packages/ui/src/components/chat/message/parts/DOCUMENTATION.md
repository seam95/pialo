# Chat message parts: rendering architecture

This folder renders chat message parts: user text, assistant text, reasoning,
tool calls, generated results and placeholders. It also holds the shared tool
presentation helpers. `message/MessageBody.tsx` composes the part list.

## High-level flow

1. `message/body/useAssistantRenderedParts.tsx` walks an assistant message's
   parts. Text, reasoning, notices and tools each take their own branch.
2. A session notice part becomes a `SessionNoticeBlock`. The notice rules live
   in `@/lib/chat/session-notices`, outside this folder.
3. Every tool call renders through `ToolPart.tsx`, which selects a specialized
   row for a background command, a background shell, a subagent, a foreground
   shell or a general tool, and wraps it in `ToolPartErrorBoundary`. Only a
   host command id in `bg-<uuid>` form takes the command row; an older numeric
   id keeps the transcript text. The expanded body shows the host log while the
   command runs and when it fails, not only on a clean exit.
4. `toolRow/ToolPartContent.tsx` draws the collapsed row. Expanded content is
   `toolRow/ToolExpandedContent.tsx`, which chooses the view for the tool's
   input, output, diff, search results or todo list.
5. `toolPresentation.tsx` maps a tool name to its icon. `toolRenderUtils.ts`
   classifies a tool as static navigation or expandable; both draw through
   `ToolPart`.

There is one tool rendering path. Pi tool results render through
`ToolExpandedContent` and the shared result views.

## Module map

The folder has 42 non-test modules at its root and 29 under `toolRow/`.

### Entry and shared tool helpers

| File | Responsibility |
|---|---|
| `ToolPart.tsx` | Picks the row for a call and memoizes it on render-relevant part fields |
| `toolRenderUtils.ts` | `isStaticTool`, `isExpandableTool`, `isStandaloneTool` and the Pialo tool constants |
| `toolPresentation.tsx` | `getToolIcon` for built-in and Pialo tool names |
| `toolOutput.ts` | ANSI terminal rendering, output extraction, last-line and streaming append helpers |
| `toolDiffUtils.ts` | Patch parsing, diff entries, primary path, first changed line and quick-open target |
| `toolDiffPreview.ts` | Bounded plain-text diff preview limits |
| `ToolPartDiffPreview.tsx` | Lazy rich diff preview for a tool row |
| `PlainDiffFallback.tsx` | Plain-text diff used while the rich preview loads or when it fails |
| `ApplyPatchFileButtons.tsx` | 展示多文件补丁的文件名和增删行数 |
| `ToolResultParts.tsx` | Shared result primitives: `Field`, `QuietAction`, `Actions`, `WebLinkRow`, `ListRow`, `List`, `Section` |
| `toolResultContext.ts` | `RawToggleContext` for the raw-answer switch |
| `useShellOutput.ts` | Polls `piClient.readShellOutput` for a running shell, starting from the last 64 KiB; the Pi client returns an empty page, so live output stays empty |
| `backgroundCommandPart.ts` | `readBackgroundCommandID`, `inputCommandOf` and the running/ended projection of a `background_command` row |
| `toolRow/BackgroundCommandToolPartContent.tsx` | Command row whose running and ended state comes from the resource snapshot and whose stop request is shared with the strip; its log comes from `hooks/useBackgroundCommandOutput` |
| `useToolContentCompletion.ts` | Completes a shell result whose history copy was trimmed |

### Tool row modules

| File | Responsibility |
|---|---|
| `toolRow/ToolPartContent.tsx` | Collapsed row: permanent left icon, title, description, diff counts, trailing duration/meta labels and chevron |
| `toolRow/ToolExpandedContent.tsx` | Expanded body for every tool family, plus popup trigger inside nested activity scrollers |
| `toolRow/ToolScrollableSection.tsx`, `ToolScrollableTextOutput.tsx`, `StreamingPlainTextOutput.tsx`, `JsonToolOutput.tsx`, `CommandOutput.tsx`, `DiffPreview.tsx` | Output views used inside the expanded body |
| `toolRow/toolDescriptions.ts` | Localized `toolDisplayName` (`chat.toolPart.name.*`) and rendered descriptions (`#Lstart-end` ranges, `subagent_result` targets, stripped commands) from `@/lib/pi/tools` |
| `toolRow/useToolRowTiming.ts` | Live and final duration |
| `toolRow/useToolRowOpenActions.ts` | Open-file and open-diff actions |
| `toolRow/useShownToolPart.ts` | Replaces a single-call `execute` script with the tool call it made |
| `toolRow/deferredExpandedContent.ts` | Defers mounting large expanded content after a toggle |
| `toolRow/ToolPartErrorBoundary.tsx` | Keeps one broken tool row from taking down the transcript |
| `toolRow/ShellToolPartContent.tsx` | Foreground shell row and its stop action |
| `toolRow/BackgroundShellToolPartContent.tsx` | Background command row, live output and stop action |
| `toolRow/SubagentToolPartContent.tsx` | Subagent row, child session link, live status and stop action |
| `toolRow/toolChangeSummary.ts` | Diff statistics and write previews |
| `toolRow/toolDiagnostics.ts` | LSP diagnostics section |
| `toolRow/questionOutput.ts` | Parses `ask_user_question` output for the row |
| `toolRow/subagentChildSession.ts` | Resolves the child session id for a subagent call |
| `toolRow/useOpenSubtask.ts` | Picks the target a subagent row opens: a Pi subagent tab, the subagent modal on mobile, or a child session tab |
| `toolRow/SubtaskTitle.tsx` | The clickable title of a subagent row, which opens the child session |
| `toolRow/toolPaths.ts`, `toolPathRendering.tsx` | Relative path rendering and path-like change summaries |
| `toolRow/toolRowStyles.ts` | Shared row styles |
| `toolRow/types.ts` | `ToolPartProps`, `ToolRowHeader`, JSON view modes |
| `toolRow/LiveDuration.tsx` | Live and settled duration label at row end (hidden under `1s`) |
| `toolRow/CopyToolOutputButton.tsx` | Copies tool output |
| `toolRow/ToolScrollableTextOutput.tsx` | Bounded scroll region for long output |

### Text, reasoning and context

| File | Responsibility |
|---|---|
| `AssistantTextPart.tsx` | Assistant Markdown, streamed reveal and generated commit or PR result card |
| `assistantTextVisibility.ts` | Decides when a part streams and which text to show |
| `ReasoningPart.tsx` | Reasoning summary, expanded body, live duration and streaming state |
| `MinDurationShineText.tsx` | Keeps a busy label visible for a minimum time |
| `UserTextPart.tsx` | User Markdown, agent and skill chips, attachment citations and context rows |
| `userTextPartContent.ts` | User text preparation and skill mention scanning |
| `attachmentCitationChips.tsx` | Turns attachment citations into chips |
| `sessionMentionChips.tsx`, `SessionMentionChipButton.tsx` | Session-link chips inside user text |
| `UserContextPart.tsx` | Quote, comment and terminal context cards |
| `BlockLine.tsx` | The connector line and body shared by collapsible blocks |

### Result views and small parts

| File | Responsibility |
|---|---|
| `JsonSummaryView.tsx` | Collapsible JSON summary, tree and link rows |
| `GeneratedJsonResultCard.tsx`, `generatedJsonResult.ts` | Commit and pull request results parsed from a JSON answer |
| `generatedImageDestination.ts` | Names the saved destination for a generated image |
| `saveFile.ts` | Saves a blob or file through the active runtime |
| `WebSearchResults.tsx` | Web search answer rows |
| `TodoWriteList.tsx` | Rendered todo list from a `TodoWrite` call; the item in progress shows its active form |
| `VirtualizedCodeBlock.tsx` | Line-virtualized code view for the tool output dialog |
| `ChatExternalLink.tsx` | External link used by result rows and JSON views |
| `WorkingPlaceholder.tsx` | Working, waiting, retry and limit status line |
| `taskToolModel.ts`, `taskSessionIdParser.ts` | Subagent output preparation and child id parsing |

## Invariants

- `@/lib/pi/tools` owns tool names, predicates, input and metadata parsing,
  descriptions and file-diff extraction. A row branches on its predicates such
  as `isShellTool`, `isSubagentTool`, `isEditTool` and `isPialoTool`, and
  does not compare raw tool names except through `normalizeToolName`.
- `toolRow/toolDescriptions.ts` renders a description; it does not invent one.
  A description is a path, text, question count, file count or tool-call list,
  while built-in tool names map through `chat.toolPart.name.*` across all 15 UI locales.
  Shell descriptions prefer `input.description` before the raw command and strip redundant leading `cd <dir> && ` prefixes; `read` adds `#Lstart-end` / `#Lstart+` line ranges; and `subagent_result` formats the target agent plus its localized status.
- Collapsed tool rows and reasoning headers keep their leading icon visible at rest (colored with `var(--status-info)` while active without error), move duration (`>= 1s` only, settled reasoning shows `thoughtForSeconds` / `thoughtForMinutes`) and secondary badges to row end, and show a subtle trailing chevron (`arrow-right-s` / `arrow-down-s`).
- Inside `ActivityScrollBox` (`useInsideActivityScrollBox`), `ReasoningPart` omits its inner `ScrollableOverlay` and streaming resize observer so live and expanded reasoning scroll in one layer, while `ToolScrollableSection` clamps tool previews to `max-h-36` and `ToolExpandedContent` renders a `"Full output"` popup button so readers can inspect long output in full.
- A tool row uses the part it is given after `useShownToolPart`. A finished
  `execute` script with exactly one direct call shows that call. A running
  script, a script with several calls and a script with a call outside the
  rule set stay the script row.
- `ToolPart` must not statically import the rich diff stack. The preview is
  lazy so the chat startup graph stays small. `PlainDiffFallback` covers the
  loading and failure states.
- A final tool status wins over a later non-final update. A part with an end
  time is not replaced by one without an end time.
- A `write` row shows the diff the tool reported. `details.patch` or
  `details.files` reaches the row as `metadata.patch` or `metadata.files`, and
  only a row without them falls back to counting the input content as added
  lines. An expanded `write` row that draws a reported diff does not draw the
  input preview again.
- A shell row reads live output only while it is expanded and only while the
  shell is listed as running. `piClient.readShellOutput` returns an empty page
  with the Pi client, so live output stays empty and a settled call shows the
  host's stored output.
- A background command row takes its running and ended state from
  `sync/background-shells.ts` while the index lists the command, and from the
  host's `backgroundCommand.output` answer otherwise, so a card reopened after
  a reload still shows the log the host kept. A command the host no longer
  retains answers `SESSION_NOT_FOUND`, and the row keeps the transcript text.
  The collapsed row shows the first line of the command and the expanded row
  the whole command, in place of the `action` and `commandId` input. The text
  comes from the same authority as the state: the resource snapshot (running,
  ended, or dropped from the index), then the host's answer, then the
  `command` input of a `start` call. An `output` or `stop` call whose command
  neither the index nor the host retains shows no command.
- A subagent report whose child has a call row is dropped from the timeline.
  A report for a child with no call row renders as its own notice.
- A subagent row reads the child session's state and report. The child
  transcript stays in the child chat. Clicking the row's title opens the
  child session; no separate open icon sits beside it. The stop action calls
  `piClient.stopSubagent`; cancellation detection comes from
  `@/lib/chat/subagent-run`. A foreground call stopped by the user reads
  `stopped`.
- A subagent call row is titled with the role it ran under, so parallel work
  names who did each part. A call without a role falls back to its name, then
  to the live summary's role, then to the localized tool name. The synthetic
  `subagent` value an older timeline record carries counts as no role. When
  the row has no description and the description column would repeat the role,
  it stays empty.
- An assistant text part with `time.end` renders in full immediately, even
  while the turn waits on a question or a permission. A part without it
  streams through the throttled reveal.
- Reasoning renders from the live stream phase and the part's own timing. A
  persisted part without `time.end` is not live. Streamed reasoning applies the
  100 ms throttle without `commitStreamedText`, so an expanded single-paragraph
  block shows text as it arrives rather than staying empty until a blank line.
  With `expandReasoningWhileStreaming` on, a live block opens automatically and
  folds when the stream ends; a toggle the user made stays as they left it.
- Text that draws nothing takes no space. `lib/invisibleText.ts` is the shared
  predicate for whitespace and default-ignorable characters.
- 已确认的文件引用保留用户输入时的拼写和工作区绝对路径。气泡用文件名显示标签，点击时打开保存的路径。图片引用用对应消息的图片文件名匹配预览。
- User text citations resolve by attachment basename. A chip for a missing
  file stays a chip with its unavailable state.
- User text links `$name`, its IME spellings and `/skill:name` against the
  current directory's skill catalog. Fenced and inline code stay text, and an
  unknown name or an ordinary path keeps its prose form.
- The first word of a user message is marked as a command when it is a known
  slash command. Only the leading word counts, so a path or a later `/word`
  stays prose, and the mark is plain text with no link target.
- A vertical block's content starts at the same inset from the connector line
  in every block. Content adds no inline padding of its own.
- Code text uses the mono role and prose uses the sans meta role across blocks.
  Tool input and output boxes have no fill; boxes that carry their own fill
  keep their inner padding.
- JSON view mode is persisted in the UI settings. A new or refreshed JSON
  result reads the saved mode and falls back to Summary when it is missing or
  invalid.
- Direction handling uses `dir="auto"` and the line-level helpers. An English
  name in an Arabic interface keeps its own order and still aligns with the
  surrounding rows.
- A rendered page and an assistant reply carrying `openui-lang` blocks stay visible outside a closed activity fold, including while the page still waits for an answer.
- A `pialo_render` page runs in `sandbox="allow-scripts allow-forms"` with no
  `allow-same-origin`, so it has an opaque origin and cannot read the app's
  cookies, storage, DOM or `/api` routes.
- Every message from the page passes `readHtmlRenderFrameMessage`, is checked
  against `event.source === iframe.contentWindow`, and only a click on a
  waiting page submits. Two clicks in one render pass send one answer; a failed
  send releases the lock.
- `window.pialo` is the page's only bridge: `submit(data, summary)`,
  `decline()`, `onAnswer(listener)` and `answer`. Links leave the sandbox only
  through the app's `openExternalUrl`.
- Every page carries the Tailwind runtime and a `text/tailwindcss` sheet. The
  kit's base rules and the theme variables sit in `@layer pialo`, and the layer
  order `theme, base, pialo, components, utilities` is the first thing in the
  document's first sheet: the kit beats Tailwind's preflight, a utility beats
  the kit, and the page's own unlayered styles beat both. A theme switch
  rebuilds that sheet with the same wrapping.
- A quote selected in a page carries `anchor.page`, so the main document skips
  it and the same page receives it as a mark. A quote chip reveals it inside
  the page through `pageQuoteBridge`.
- A collapsed user message takes at most two lines whatever its markdown
  holds, and the rest waits behind its show more link.

## Decisions

### Why a collapsed message caps its height as well as clamping lines

`line-clamp-2` shortens prose and draws the ellipsis. A markdown table is a
flex column around a table, and line clamping cannot split it. The clamp then
kept every row visible, so the collapsed message filled the viewport and pushed
the reply off screen. `max-h-[2lh]` bounds the same box to two lines and
collapses any markdown shape. A height cap alone was rejected: prose would end
mid-line with no ellipsis. The collapsed state also hides the table's copy and
download row, the way it already hides the code block's header, so the two
lines carry the user's content instead of controls.

### Why a page is its own sandbox document

The chat must show arbitrary HTML the model wrote without trusting it. An
opaque-origin iframe removes every route to the app: no same-origin storage,
no credentials and no `/api` calls. The theme, the answer state and the quote
marks reach the page as `postMessage` data, which keeps the page self-contained
while still following a live theme switch.

### Why the page's body size is the resolved `--text-markdown`

`useHtmlRenderTheme` reads the body size from a probe element styled with
`var(--text-markdown)`, not from a formula over the base size. The touch
stylesheet pins `--text-markdown` to its own rem value, and the interface font
size setting multiplies it through `--font-scale`; a formula over one of them
would give the page a body size the chat around it does not use. The probe runs
in the effect, so the first render uses the desktop formula and the effect
corrects it before the frame paints.

### Why Tailwind runs inside the page and under the `pialo` layer

Models write Tailwind classes reliably and know its preflight, so the page
gets the real thing. `@tailwindcss/browser` compiles inside the page from a
`text/tailwindcss` sheet, with no network request, and recompiles when a script
adds a class. The `?raw` import inlines the script into every page. Fetching it
at runtime was rejected: a remote script does not load in every client, and the
sandbox has no network session. Compiling in the host and injecting the CSS
was rejected too: it misses classes a script adds later and needs a second path
next to the page document.

The kit's base rules used to be unlayered, and an unlayered declaration beats
any `@layer` whatever its specificity: `a{color:var(--primary)}` would have
beaten `text-red-500`, and `img{max-width:100%}` would have beaten
`max-w-xs`. Moving the base rules and the `:root` variables into
`@layer pialo`, declared between `base` and `components`, fixes both
directions. The kit still beats the preflight, including Tailwind's own
`--font-sans` and `--font-mono`, and a utility beats the kit. Running Tailwind
without the preflight was rejected: models expect `button`, `th` and `p` to
start unstyled. Preflight turns headings into plain text, and the host reads a
page's title from `h1` to `h3`, so the kit gives `h1` to `h3` a weight and a size
back. The `::highlight` rules stay outside the layer: they style a
pseudo-element no Tailwind rule touches.

### Why every tool goes through `ToolPart`

A tool can change families while it streams, for example a foreground shell
that moves to the background. One entry component keeps the row mounted across
that change and lets the specialized content read the current state.

### Why the rich diff preview is lazy

The `@pierre/diffs` stack and its highlighter are the largest part of the
tool rendering graph. Most messages contain no diff. Loading that stack on
demand keeps the composer and the first transcript paint small, and the plain
patch covers the gap while the chunk loads.

### Why a single-call `execute` shows the called tool

Pi reports Code Mode as one `execute` call whose metadata names the real tool
calls. A script that made one call reads better as that call's row: its icon,
its description and its own output view. A script with several calls keeps the
script row because no single row can represent them, and a running script stays
the script row because it can still make another call.

### Why the subagent row never loads the child transcript

The child session has its own chat and its own message loader. Loading it into
the parent row would duplicate state, slow the parent and break when the child
is not admitted in this client. The row reads the child's live status and its
final report, and opens the child chat for the work itself.

### Why the role leads the subagent row title and the name follows

The role is what the call was delegated to, and the report and the subagent
panel name the child by it. A call without a role comes from a resume or an
older record; its name still tells two parallel calls apart. The live summary's
role comes last because it loads asynchronously and would otherwise replace a
title that already exists. The title is capped and truncates so a long role
cannot push the description out of the row.

### Why shell output polls instead of streaming through the event channel

The row reads a command's output through `readShellOutput` with a cursor.
Polling only while the row is expanded and the command is running keeps an
unopened row from consuming output, and the cursor makes each read
incremental. The poll backs off to 4 seconds while the command is quiet. The
current Pi client returns an empty page, so this path stays ready for a host
that serves command output.

### Why a background command row passes its command through the header

`toolDescription` reads only the input and the metadata, and an `output` or
`stop` call carries just the `commandId`. The command lives in the resource
snapshot or in the host's answer, which the row already holds, so the row
passes it as `header.command` and the shared row draws it instead of a
description. Writing it back into `state.input` would present a value the model
never sent as the call's input, and every input-based reader would see it.

### Why notices are not rendered here

A session notice is a Pialo-owned synthetic row with placement rules that
span turns. `@/lib/chat/session-notices` owns which notices show and how they
attach to a step. The message renderer only draws the block the notice decides
to show, so a new notice kind does not need a change in every part renderer.

### Why a card's first row holds no end-aligned button

The switch row of `JsonToolOutput` is absolutely positioned over the top-right
of the content. A button at the end of the card's first row sits under it, and
the click lands on a switch. A card therefore puts its actions as text buttons
on the first row, flush with the start, and keeps the end of that row free.

## Safe editing checklist

1. Change tool behavior in `@/lib/pi/tools` when it is about names, parsing or
   descriptions. Change it in `toolRow/` when it is about layout.
2. Keep `ToolPart` free of static imports from the diff and highlighter stacks.
3. Add a row action through `ToolRowHeader` so it sits with the title and
   duration.
4. Keep a new part renderer free of store reads that should be scoped to the
   session. Use the existing directory hooks.
5. Check a long output path: streaming, finalized, trimmed history and an
   oversized patch.
6. Check a narrow phone width and an RTL interface before calling a row done.

## Testing

Run the folder's suites with:

```sh
bun test packages/ui/src/components/chat/message/parts
```

`ToolPart.test.ts` covers tool family selection. Tests in the folder cover
descriptions, diffs, output and shell completion, including
`taskToolModel.test.ts`, `backgroundShellPart.test.ts`,
`foregroundShellStop.test.ts` and `toolDiffUtils.test.ts`. Row behavior that
depends on a live session belongs in a dev instance: open a shell, a
background command, a subagent and a long diff, then inspect the row collapsed
and expanded.


## Render-page images, loading and the sandbox storage shim

### Ownership

`renderPageImages.ts` finds local image paths in a rendered page and owns the shared read budget. `useRenderPageHtml.ts` turns the paths into data URLs and decides what is cached. `HtmlRenderFrame.tsx` draws the waiting state. `lib/sandboxStorage.ts` owns the memory-storage shim injected into sandboxed pages.

### Invariants

- One 30 second budget covers the image grant and every local image read. When it expires, the page draws with the images that arrived; a page whose reads return nothing draws its original HTML. A timed-out or empty result is not remembered, so scrolling back retries.
- The reserved page height shows the loading label while the frame waits, and the full-screen action is absent until the page is ready.
- The storage shim script is injected before the page's own scripts and never when the page already has working storage. The iframe sandbox attributes are unchanged and never gain `allow-same-origin`.
- `packages/web/server/lib/fs/preview-bridge.ts` carries a byte-identical copy of the script; its test compares it against the UI source.

### Why the shim ships twice

The chat renderer builds a `srcDoc` in the UI process, while the preview bridge answers a server route. Sharing a module across the process boundary would put UI code into the server bundle, so the copy is checked by a test instead.
