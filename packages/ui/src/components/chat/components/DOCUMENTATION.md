# Chat turn controls

## Ownership

This module owns turn headers, activity-fold presentation and motion, prompt navigation, and the scroll-to-bottom pill. [Turn projection](../lib/turns/DOCUMENTATION.md) owns row construction and final-answer selection. [Chat scroll](../lib/scroll/DOCUMENTATION.md) owns viewport positioning, and [chat column](../column/DOCUMENTATION.md) owns session binding and placement around the composer.

## Invariants

- The prompt header alone names the turn in the DOM and supplies its sticky row. 折叠摘要和最终回答各占独立的列表行。最终回复内部的工作步骤由分段摘要处理，不再挂到整轮折叠按钮上。
- Final-answer identity comes from the projected rows. Live parts can finish an answer before the turn record supplies its row, so independently detecting completion here can fold content before an answer row exists.
- Shown pages remain visible through folding, including turns that end without an answer. A message that carries a page, session notice or other in-place tool keeps a reply-only row in the collapsed turn, so the page stays in the message that drew it. Subagent rows are shown only while the turn is open; the collapsed total summary names how many ran.
- 折叠行用图标和箭头标识活动，按钮的无障碍名称包含本地化标题和摘要。缺少具体统计时显示工具调用数。只有推理时显示思考状态。容器窄于 560 px 时，如果还有其他摘要，优先显示其他摘要。如果只有文件统计，保留文件标签。
- 总摘要在展开态与收起态都显示「已工作 X 分 X 秒」（不再重复展示模型名，模型信息由最终回复底部的 footer 承载），只改变箭头方向；已结算收起态在后方追加整轮统计（修改文件数、`DiffCount`、步骤明细），展开态隐藏这组统计，与展开后分段内的 `FoldedActivityDivider` 互斥，避免重复展示。
  运行中不显示整轮总摘要，用户只能单独开合某一段分段摘要。
- 总摘要在展开态与收起态下方都保留一条低对比度的浅灰横线（`border-edge-muted`）与 12 px 留白，去掉左侧装饰图标并把箭头放在文案末尾；外层过程内容与最终回复保持在同一左基准线上，不额外整体缩进。
- 分段摘要在仅包含单个普通工具调用且非实时运行态时直接渲染该工具行本体，避免二次折叠（纯推理分段仍保持折叠）；多步分段按包含的主要活动选择图标（修改文件、命令、探索/研究、推理或通用分组），箭头放在行尾且桌面端悬停或展开时才显示；仅包含文件修改的收起分段直接展示可点击打开文件或 Diff 的文件芯片。展开分段后，子步骤容器在左侧 8 px（对齐组头图标中心）画一条细竖线并内缩 16 px，同时隐藏组内子项图标和子块自身的左竖线、收紧行距并用轻底圆角卡片包裹展开的工具详情，使子项文字与组头文案垂直对齐且不叠双线。分段摘要不画底部横线。
- 组摘要和运行中最新段共用 `ActivityScrollBox` 容器，其 DOM 观测、双节点尺寸监听与自动跟随状态机封装在 `hooks/useActivityScrollBox.ts`。因为传给 `ScrollableOverlay` 的 `fillContainer` 为 `false`，限高类直接落在实际滚动元素上。组摘要只控制本组的推理和工具调用，展开时关闭自动跟随，从顶部打开。运行中最新段默认开启自动跟随，标题栏显示「工作中」以及当前正在运行的工具描述或思考首行，两者都没有时回退为「N 步」，随后是文件标签和底部的未读回底提示。
  简洁档运行中的最新段在摘要行追加当前工具详情或思考首行；轮次结算或该段变为历史段后立即停止显示。
- 总摘要不统计最终回复或中间内容，只描述整轮工作时长；分段摘要仍负责描述每段被收起的工作步骤。
- The sticky header's fade stays inside the user row's reserved gap so it cannot wash over following assistant content. The page and header background tokens agree; the desktop fade fits the 44 px reply gap and leaves 8 px of solid background below the bubble, while the mobile fade clears the always-visible actions.
- Mobile sticky-header spacing lets taps reach content underneath the gap. Header data variants restyle the user row so changing the sticky setting rerenders turns without rerendering every message.
- Pinned navigators leave the main chat's shortcut state unchanged. An open navigator retains browsing history because loading earlier prompts can otherwise trigger trimming while the reader uses the rail.
- 提示词导航贴近聊天视口起始边缘（`inset-inline-start: 0.125rem`），圆点按单条提问排布，最多显示 12 个点；超过 12 条时均匀取样，当前轮次与键盘高亮始终映射到最近的圆点并展示对应条目的真实序号、标题、正文与发送时间。
- 圆点悬停微放大与淡光环在指针移入瞬间响应，不等待 120 ms 的卡片弹出延迟；悬停整条轨道时未激活圆点整体略微提亮，仅当前悬停或键盘聚焦的单颗圆点放大并显示浅色光环，不联动相邻圆点。预览卡片只在首次打开时播放入场动效，连续在圆点间滑动切换时不重播。
- Picking a prompt suppresses hover reopening until the pointer leaves the rail. Pointer departure leaves a keyboard-opened card available until selection, Escape, or blur.
- The navigator lets pointer events through outside its dots and card so unused navigation space cannot block the transcript.
- The scroll pill shares the composer's input column and replaces the hidden status row away from the live edge. Its background-work action remains a sibling of the scroll button so the actions remain separate buttons, and both status presentations share the action label and shortcut.
- The pill's desktop height includes its border and matches the 28 px status row. Minimum height permits the mobile 36 px touch-target floor to grow the pill, and the flexible arrow container keeps a bare widened button's icon centered. The status label keeps a 20 px line box because truncation at 16 px clips tall font descenders.
- 手动中断的轮次在总摘要追加本地化 stopped 标签，受影响的工具行显示中性 stopped，而不是错误块。
  真实失败仍显示原有错误提示。

## Decisions

### 为什么运行中只显示分段摘要

运行中的整轮统计会随每个调用变化，并把读者的注意力从最新进度上拉走。分段摘要只描述已经过去的一段，
最新一段在标准档直接展开、在简洁档显示当前步骤详情。整轮的模型与时长摘要只在回答结束后出现一次。
通用计数随调用开始更新，命令和文件统计随工具结果更新。只有推理时，摘要行用推理记录的结束时间区分「思考」和「已思考」。

### Why collapse immediately and not animate row heights

The virtualized list preserves the reader's position when rows above change size. Immediate collapse leaves that positioning to the list.

### Why one dot per prompt and not a fixed glyph

The dots carry the session's shape: a reader who sent nine prompts sees nine dots and knows where the sixth sits. A fixed five-tick glyph only approximated that position and hid the count. Twelve is the cap because a column taller than the transcript competes with it; past twelve the rail samples the prompts evenly and the card still names the true position.

### Why hover opens one card and not a list

A card beside the dot the pointer is on names that prompt without moving the reader's eye away from the rail. A fixed list had to scroll for long sessions and covered more of the transcript than one card does.

### 为什么导航圆点固定贴近视口起始边缘，而不是跟随消息列边缘

消息列在较窄视口下左右内边距只有 12–16 px，如果按列外缘加固定偏移定位，圆点会直接盖住左侧正文与代码块边框。把圆点固定在视口起始边 2 px 处并收窄点击槽到 12 px，圆点视觉中心落在 8 px（5–11 px），既贴近外框又在正文留白之内；宽屏、全宽和宽可视化模式下位置也保持稳定，RTL 布局下通过 `inset-inline-start` 自动镜像到右侧。

### 为什么圆点即时微放大与卡片延迟拆开，并只对单点加淡光环

预览卡片保留 120 ms 延迟是为了避免指针路过时乱弹浮层，但圆点本身需要 0 ms 即时反馈，否则指上去会显得没有响应。导航槽宽度只有 12 px 且紧贴视口起始边，横向拉长会顶到边缘或挤进正文留白，邻近多点波纹联动也会让边缘视觉过于活跃，因此只让当前悬停点原地微放大并浮出一层淡光环，当前轮次保持实心高对比自然区分。圆点、光环与卡片入场都只动画 `transform` 和 `opacity`，避免重排和 `box-shadow` 重绘；卡片入场在 RTL 下反转水平位移，并在 `prefers-reduced-motion: reduce` 下退化为极短淡变或静止。

### Why mirror status text and not reuse status-row animation

The scroll pill keeps a compact one-line status presentation because the status row's animation machinery does not fit its 28 px height.

### Why delay the background-work tooltip and not show it immediately

The button sits beside status text the reader follows while the agent works. The delay keeps passing pointer movement from covering that text with a tooltip.

### 为什么外层过程保持左对齐、只给展开的分段组画左竖线

外层整体缩进会和分段组内部的缩进、行首图标叠出多条左边界，使中间说明、分组与最终回复来回错位。
总摘要保留淡横线并留出 12 px 间距，顶层块（文件修改、中间说明、分段摘要、最终回复）统一贴齐主列左边界，
拉开约 12–16 px 的块间留白；只有点开单个分段组时，才在其内部画一条对齐图标中心的细左竖线并隐藏子项图标、收紧行距到 8 px，
靠块间距差异和单层左竖线建立清晰层级。

### 为什么 `ActivityScrollBox` 要限定高度并阻断内部行展开事件

运行中的最新分段可能包含几十步工作轨迹。`ActivityScrollBox` 统一固定封顶（桌面 540 px / 62 vh、移动端 420 px / 56 vh），能让对话正文与输入框始终保持可达，并让已结算历史分组展开后的阅读高度与运行中一致。曾用过默认 300 px 加标题栏「展开更高」按钮以及历史分组单独限高 300 px / 240 px 的做法，但多数轨迹只比 300 px 多几行，用户要先点或频繁滚动才能读完；统一上限后查看长步骤更顺畅，内容仍可滚动。

当容器已经发生内容溢出时，点开内部的单条工具或推理记录只影响子滚动区高度，外层时间线无需随之取消跟随；若直接放行 `pialo:row-expand`，外层会误判为需要释放粘底并弹出回底条，因此由 `ActivityScrollBox` 在溢出状态下拦截该事件。
