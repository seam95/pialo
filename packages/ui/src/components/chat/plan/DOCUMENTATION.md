# Main Session Plan Card (`components/chat/plan`)

## Ownership

本目录拥有 Plan 模式在主会话中的默认展示卡片，嵌入最新一轮助手回复正文之后、模型耗时脚标与文件变更卡片之前，直接渲染当前会话绑定的计划文件、评审意见与操作栏。它复用 `components/views/files/view/` 中的 `derivePlanFileViewState`、`PlanFileBar`、`PlanReviewDrawer` 作为状态判定与操作实现，不维护第二份计划正文副本或第二套评审/审批逻辑。

## Invariants

- 外层 `SessionPlanCard` 只订阅 `usePlanModeStore` 与开关状态，非规划会话或无绑定计划文件时直接返回 `null`，避免向普通消息或未提供 `RuntimeAPIContext` 的组件测试引入额外上下文依赖。
- 计划文件首次绑定或路径变更时不再自动弹开右侧文件侧边栏；只有用户点击卡片底栏「在文件中编辑」或输入框上方 Plan 状态条中的路径时，才通过 `openContextFile(..., { markdownPreview: true })` 手动打开文件标签页。
- 首次在运行中的回合绑定计划文件时，卡片保持隐藏且不拉取正文，等当前回合结束后再出现并默认停在限高折叠预览态；若当前计划此前已稳定展示过，后续回合运行期间卡片保持可见并回到折叠预览态，同时暂停中间版本重拉，回合结束后自动恢复并拉取最新正文与哈希。
- 卡片不渲染重复文件名顶栏；正文首行本身承载标题，完整相对路径挂在「在文件中编辑」按钮的悬停提示中。折叠预览态限制最大高度 `152px` 并使用透明渐变 `mask-image` 淡出底部，避免跨主题色差。
- 操作按钮始终固定在卡片底栏右侧，左下角放置「展开全文 / 收起」切换按钮，折叠与展开过程中不卸载 `PlanFileBar`，不丢失进行中的提交态或脏工作区弹窗状态。
- 卡片通过 `useFileDraftsStore` 感知右侧文件标签页中针对同一计划文件的未保存草稿；草稿存在时禁用评审与执行并提示保存，草稿清除后自动重拉磁盘正文与权威计划状态。

## Decisions

### Why the card renders before `AssistantTurnFooter` instead of in `listFooter`

计划卡片属于本轮助手回复的交付结果，放在回复正文之后、模型耗时脚标和变更文件卡片之前符合阅读顺序；放在 `listFooter` 会落到脚标与文件变更卡片外面，显得与当前回复脱节。

### Why collapsed state shows a faded preview without a title bar

计划正文第一行本身就是标题，再叠一行文件名顶栏会重复占据高度；保留约 `152px` 的正文预览与底部透明遮罩淡出，既能扫一眼确认内容又控制了消息流高度，也让底栏操作按钮位置始终固定。
