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
  收起时机不再单独保存。
- 标准档把连续的推理和普通工具调用交给 `activityGroups.ts` 的 `segmentActivity` 按活动阶段分组，直接渲染在主虚拟列表里，不套组内滚动框。
  Pi 的 `find`、`ls` 与现有探索、网页工具归为 `explore`，`edit`、`write`、`patch` 归为 `edit`，`bash`、`shell` 归为 `run`，其余归为 `other`。
  会话通知、独立工具、原位展示、提问和后台命令或后台 shell 属于独立边界，会截断分组。
  同一条消息里连续出现的后台命令完成通知（`isBackgroundCommandNoticePart`）在 `buildStandardTurnRows` 中并入同一个 `standalone` 行，且在 `emitStandaloneItem` 与 `messageCuts` 中跳过 `PARTS_PER_ROW` 拆分，使渲染层始终将其折叠为一行汇总。
  不超过 5 次调用的 `explore` 组优先并入紧随其后的 `edit` 组，否则在已结束时并入前面的 `edit` 或 `run` 组，最后再合并相邻同阶段组；合并保留首组的 `key`，运行中末尾仍在进行的 `explore` 组保持可见。
  带有 `protectedRowKeys`（当前选区或评论模式）命中的 `key` 或 `messageId` 的组跳过吸收和相邻同阶段合并，防止受保护行被移出或重排。
- 标准档运行中 `activityState` 默认为 `preview`，保留最后 6 个可折叠顶层项可见（`STANDARD_VISIBLE_ITEMS`），更早的项收进顶部无横线摘要并显示隐藏项数。
  运行中最后一段活动组或含进行中步骤的活动组（`isLiveGroup`）默认预览最后 7 条工具或推理步骤（`LIVE_GROUP_PREVIEW_STEPS`），更早步骤由组头的独立按钮展开或收起。
  未结束的末尾实时正文在出现工具调用或 `finish === 'tool-calls'` 之前视为必显项，不受 6 项窗口裁剪。
- 标准档已结算且可折叠项达到 2 个时，或默认展开的最新中断无回复轮次至少有 1 个可折叠项时，显示整轮总摘要（`turn-fold`）。
  只有单个多步组时直接显示它自己的组头，只有一个已完成或运行中步骤时直接渲染步骤行。
  总摘要的 `activityExpanded` 反映当前真实视觉展开状态（`activityState === 'all' || (activityState === 'preview' && hiddenItems === 0)`），点击切换始终反转当前所见状态。
  `preservedReply` 消息同时含中间叙述和工具时，含文件附件、包含该消息最后一段正文，或位于该消息最后一个非必显组或工具之后的文本段保持必显，更早的叙述参与折叠。
- `MessageSlice.endsMessage` 把消息附件、错误和底部操作栏的渲染位置与 `!slice?.to` 解耦：缩进组子步骤行始终 `endsMessage: false`，避免尾部隐藏工作吞掉正文附件、错误或页脚。
  `protectedRowKeys` 里的切片键只保护对应分片，只有不带分片后缀的整条消息键才写入 `messageIds`，避免保护单个切片时锁住整条消息。
  选区或评论保护只在受保护项会被收起隐藏（非必显项）时推迟已结算轮次的自动收起；正文等必显项受保护不改变折叠状态，避免点选或双击正文把默认折叠的过程整轮展开。
- 简洁档运行中每一段都保持摘要，最新段显示当前步骤详情；已结算展开态下显示分段摘要，`TurnFold` 展开时隐藏统计标签。详细档全部展开且不显示任何摘要。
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
  `replyOnly` 行在展开态显示文本、会话通知、子智能体和原位工具输出，在收起态只显示文本、会话通知和原位工具输出。
  简洁档按 `getFoldedReplyGroups` 划分连续的推理和普通工具调用，首段由 `leading` 承载，最新段由 `trailing` 承载，历史分段摘要计入所在列表行。
  `rowSizeEstimate.ts` 为标准档移除局部滚动框高度封顶，改为按 `STANDARD_FOLD_HEADER_PX`、`ACTIVITY_GROUP_HEADER_PX`、`GROUP_EARLIER_BUTTON_PX` 和 `GROUP_STEP_GAP_PX` 估算真实列表行高度；`slice.from` 未命中时返回空片段数组，并为 `EMPTY_MESSAGE_END_PART_ID` 尾部错误行预留占位高度。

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

### 为什么标准档把分组直接放进主虚拟列表并取消局部滚动框

局部滚动框让几十步过程挤在 540 px 或 420 px 窗口里，嵌套滚动与主列表高度估算和回底逻辑相互干扰，同时展开长步骤仍需在窄框里反复拖动。标准档改成按活动阶段（探索、修改、命令、其他）把连续工具和推理直接投影为 `turn-group` 标题行和单层缩进的 `turn-message` 子步骤行，运行时用 6 项顶层窗口和 7 步活跃组预览控制默认长度，全部展开时直接由主虚拟列表承载，不再出现组级滚动条。单条工具输出和长推理块自身的滚动能力保持不变。

### 为什么必显正文的选区保护不展开默认折叠的轮次

选区与评论保护的本意是避免收起或合并分组把受保护的过程行藏掉，而最终回复正文在收起态本来就会保留。
如果按整条消息或任意命中项触发整轮展开，选中或双击正文就会让过程区突然全部冒出来，取消选区后又缩回去，造成误触和布局跳动。
因此只有折叠后会隐藏的项被保护时才推迟自动收起，必显正文受保护时保持原有折叠状态。
