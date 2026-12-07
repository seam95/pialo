# Chat turn projection

## Ownership

This module projects prepared message records into turns, activity summaries
and virtualized transcript rows. [Message preparation](../DOCUMENTATION.md)
owns context folding and notice classification. [Chat scroll](../scroll/DOCUMENTATION.md)
owns the viewport contract, including row identity, answer chunk spacing and
height estimates.

## Invariants

- Ordered messages establish turn ownership because assistant records have no
  parent ID. Replies before an opening message stay ungrouped. Windowed
  projection follows the full projection's opening rules so turn IDs agree;
  a skipped notice that opens an earlier turn requires the full pass.
- Re-projecting a single turn preserves its first non-assistant record as its
  opener, even when that record is a notice whose preceding answer lies outside
  the input. Full ordered records retain hidden user prompts merged into the
  turn, so their replies keep their ownership.
- Live-tail resolution reads live parts for every assistant message in the
  turn. A previous step's record can lag after the stream advances, and using
  it drops completed tool parts before remounting them with another reveal
  animation. An empty live array is ambiguous and cannot erase populated
  record parts; attached notice rows retain their placement around live parts.
- Unchanged message/live-parts pairs, history entries and timeline rows retain
  their object identity, and unchanged row arrays retain theirs. Display
  normalization and row memoization depend on these references. Earlier
  assistant text is cached by its settled parts array so live updates do not
  reread every completed step; the last assistant record carries that text for
  whole-reply copy and export.
- Projection cache entries hold weak references because projections contain
  message and part references and must not retain evicted transcripts. Cache
  versions use each message's info reference and parts-array reference; store
  updates replace these objects, so in-place mutation invalidates the contract.
- A queued prompt alone does not retire the preceding live turn. Final-answer
  lookup skips trailing compaction, synthetic, skill and shell records and
  uses assistant completion, because intermediate summary text is not proof
  that the turn finishes.
- 一轮在回答结束后能否收起，由 `hasFoldableTurnContent` 判定：除最终回复的正文和附件外，
  只要存在可见推理、任意工具调用（含子智能体、会话通知、生成图片、密钥请求、
  工作流提案）、中间正文或中间附件，就可以收起。只有一条纯文本最终回复的轮次没有总摘要。
- 可见内容包括正文、文件附件、子智能体、会话通知、原位提案、生成图片、密钥请求、
  工作流提案和含可视化引用的正文。运行中和展开态按原顺序显示。已结算收起态下，带会话通知
  或原位工具展示的消息保留为仅回复行，连同其中的正文；其余中间正文和附件收进整轮总摘要。
  子智能体行只在展开态显示，收起态由总摘要的「使用了 N 个子智能体」代表。
  整轮总摘要只显示工作时长，不再统计可视化、通知或中间回复。
- `pialo-visualize` 围栏按 `extractVisualizationRefs` 计数：只有读者可见的顶层围栏才算一个可视化，引用块、列表、缩进代码块和 `literal` 围栏仍是代码样例。行高估算与渲染一致：能解析出引用的顶层围栏预留一帧的高度（`SHOWN_PAGE_PX`），`literal`、解析失败或嵌套的围栏按代码块行数估算，紧随其后的代码块照常计入。
- 通用工具调用数按调用去重，包含进行中的调用。独立子智能体和会话通知有自己的展示，因此不计入通用工具调用数。
  子智能体缺少会话 ID 时按调用键兜底计数。
- Tool metadata parsing accepts only fields with meanings established by the
  edit and patch renderers, including older MCP and plugin field names.
  Malformed fields cannot discard unrelated valid calls. Tool paths are already
  resolved and assistant messages supply no working directory; a write without
  a result diff still obtains its path from the input. Renames preserve an
  already touched file's identity and first-touch order.
- Answer chunk offsets are valid only when parsed Markdown blocks reconstruct
  the source exactly. Row cutting and size estimation agree with the parts
  MessageBody actually renders, so
  estimates describe the content the list measures. Only visible user prompts
  supply sticky headers; notice-opened turns have no prompt to pin.
- 工作步骤只有三档：简洁（`compact`）、标准（`standard`，默认）和详细（`detailed`），
  收起时机不再单独保存。回答结束后三档统一收起：整轮总摘要、保留为仅回复行的消息、最终回复。
- 运行中按可见内容切段。标准档在尚无可见内容时把运行中的连续推理和普通工具步骤放进独立的 `turn-live-activity`
  列表行并限高滚动；出现内容后，内容上方的历史段收进分段摘要，最新一段继续由 `turn-live-activity` 承载并按高度上限滚动。
  简洁档每一段都保持摘要，最新段显示当前步骤详情。详细档全部展开且不显示任何摘要。
- 已结算展开态下，`TurnFold` 只显示工作时长并隐藏统计标签；标准和简洁档显示
  按内容切分的分段摘要，详细档直接展开全部步骤与消息，不生成分段摘要。
- 轮次是否结束由三件事共同决定：最后一轮的运行已停止且该轮有助手消息、同一会话中后续轮次已有助手消息，
  或已记录的结束结果。运行中的轮次只按当前流式助手消息关联，宿主发起的新运行在消息到达前不会把上一轮算作运行中。
  停止、失败和长度截断的轮次不再把 `finish === 'tool-calls'` 的中间文本或后续仍带普通工具调用的段落当作回答提拔到收起态；
  只有末尾不再带普通工具调用的非 `tool-calls` 回复才视为保留的半截回答。没有正式或保留回复的最新中断轮次保留 `TurnFold` 且默认展开，
  用户可手动收起；历史中断轮次默认收起，带非停止错误的消息始终保留为可见行（包括标准和简洁档的展开态）。
  已结算且没有正式 `stop` 回答的中断轮次，若在此前已完成文件修改工具，在轮次末尾通过 `turn-changed-files` 行展示 `TurnChangedFilesCard`。
  收起整轮后显示总摘要、保留为仅回复行的消息、最终或保留回答以及（若有）改动文件卡片；没有正式或保留回答时省略回答行。
- 回复行和高度估算共享 `isReplyOnlyVisiblePart` 与 `isReplyOnlyVisibleToolPart`，两者都接受
  `turnCollapsed`：收起态不保留子智能体行，展开态保留。`TurnRow` 通过 `MessageTurnCollapsedContext`
  把 `row.activityExpanded` 传给消息体，`timelineRows` 在收起态生成行时传入同一个值。
  `replyOnly` 行在展开态显示文本、会话通知、子智能体和原位工具输出，在收起态只显示文本、会话通知和原位工具输出；
  推理和普通工具调用在运行中标准档归入
  `turn-live-activity` 行（`leading` 或 `trailing`，由 `liveActivityRowHeight` 按桌面 540 px / 移动端 420 px 封顶），
  结算后按边界收进分段或整轮摘要，不再使用消息内 `foldBeforePartId` 局部切段。
  `hasReplyOnlyToolRow` 决定收起态保留哪些中间消息：消息里要有收起态仍显示的 `isReplyOnlyVisibleToolPart`
  认可的工具行，即会话通知或原位展示（子会话提案、生成图片、密钥请求、工作流提案）；子智能体行和正文本身
  都不构成保留理由。保留下来的行不带分段摘要。
- `getFoldedReplyGroups` 按可见回复和文件附件划分连续的推理和普通工具调用，并返回
  `lastVisibleContent` 锚点。每组保存自己的摘要和原始步骤，可以单独展开。历史分段摘要的高度计入它所在的列表行；
  首段由 `leading` 承载，最新段由 `trailing` 承载；运行中的标准档由 `turn-live-activity` 行承接展开与限高滚动，简洁档把它渲染为摘要。

## Decisions

### Why turn details are lazy and not eager

Summary, activity and changed files are derived on first read because a long
transcript mounts only a few rows. Hydrated turn inputs stay fixed and changed
messages produce another record, so cached getters remain valid; patch parsing
waits for a finished or interrupted/failed turn because changed-file details are not shown while streaming.

### Why the changed-files card opens the working tree and not a tool-only diff

The file list and available line counts come from the turn's own edit, write
and patch calls. The card opens the Git changes surface for the file, because
that is the list a reader checks the working tree against; a file the turn
touched but that is no longer a working-tree change opens as a file instead of
an empty diff panel. A tool-only diff was rejected because it omits write
results and delegated edits the same turn made.

### Why a whole-call patch replaces per-file counts

A top-level patch describes the whole call, so adding its counts to per-file
numbers double-counts edits. Its counts belong to a single file only when the
call touches one file; multi-file calls retain unknown per-file numbers.

### 为什么收起态保留带通知或原位提案的消息，而不保留子智能体行

子会话提案和通知是这一轮的产出，读者收起工作步骤后仍要用它，所以它们所在的消息在收起态保留仅回复行，
连同该消息的正文，提案卡片才不会脱离说明。子智能体行收起后由总摘要的「使用了 N 个子智能体」代表，
展开整轮再从原位置点开子会话，收起态不再占一行。只有正文的消息不保留行，因为中间正文说的是模型在做什么，
收起后由总摘要代表。保留所有带可见内容的中间消息被否决：那样每个编程轮次收起后都会留下
「我先看看」这类句子，和展开态几乎一样。

### 为什么以工具调用结束的回合用模型响应结束时间

Pi 只为最终回复写 `time.completed`，带工具调用的步骤把模型结束时间写在 `time.responseCompleted`。
被 steer 打断的回合以工具调用步骤结束，只读 `time.completed` 就没有结束时间，总摘要显示 0 秒。
投影取两者中较晚的一个作为回合结束时间，因此测到的是模型响应结束，最后一段工具执行不计入，
与轮次统计里工具调用步骤的口径一致。

### 为什么没有回复的最新中断轮次保留 `TurnFold` 且默认展开

把 `tool-calls` 中间独白提拔到收起态横线下方会让一段过程说明冒充最终结论，并藏掉它之后真正执行的所有步骤；
而直接省略 `TurnFold` 又会让用户失去收起按钮以及总时长、`已停止` 状态标识。
因此最新一轮中断且没有正式或保留回答时，保留 `TurnFold` 并默认置为展开态，让用户第一眼看到按时间顺序还原的步骤现场，
同时仍可点击顶部折叠条手动收起；历史轮次默认收起且不再把 `tool-calls` 独白挂在横线下方。
被停止但仍带非停止错误的消息在展开和收起态都保留为可见行，避免掩盖失败原因。

### 为什么运行中未折叠工作步骤使用独立的 `turn-live-activity` 行

标准档运行中如果把连续的推理和普通工具调用拆散在消息行内逐条平铺，几十步轨迹会把当前回复和输入框挤出视线；之前通过 `foldBeforePartId` 在消息行内部跳过部分片段也会把列表行尺寸估算和真实局部滚动耦合在一起。改成在最新分段处投影一条独立的 `turn-live-activity` 行，渲染层统一交由 `ActivityScrollBox` 限高滚动并估算固定上限（桌面 540 px、移动端 420 px），既让未折叠工作区始终可滚动浏览，又把消息体过滤收敛回单一的 `replyOnly` 路径。
