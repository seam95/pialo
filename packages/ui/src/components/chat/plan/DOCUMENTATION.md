# Main Session Plan Card (`components/chat/plan`)

## Ownership

本目录拥有 Plan 模式在主会话中的默认展示卡片，直接在聊天列表末尾渲染当前会话绑定的计划文件、评审意见与操作栏。它复用 `components/views/files/view/` 中的 `derivePlanFileViewState`、`PlanFileBar`、`PlanReviewDrawer` 作为状态判定与操作实现，不维护第二份计划正文副本或第二套评审/审批逻辑。

## Invariants

- 计划文件首次绑定或路径变更时不再自动弹开右侧文件侧边栏；只有用户点击卡片内的「在文件中编辑」或输入框上方 Plan 状态条中的路径时，才通过 `openContextFile(..., { markdownPreview: true })` 手动打开文件标签页。
- 首次在运行中的回合绑定计划文件时，卡片保持隐藏且不拉取正文，等当前回合结束后再出现并默认展开；若当前计划此前已稳定展示过，后续回合运行期间卡片保持可见但临时收起为单行，同时暂停中间版本重拉，回合结束后恢复展开/用户先前的折叠偏好并拉取最新正文与哈希。
- 卡片标题栏主标题显示文件名，辅助等宽文字仅显示父目录路径（悬停提示保留完整路径），避免长文件名重复截断。
- `SessionPlanCard` 在切换展开与收起时必须保持 `PlanFileBar` 位于同一个父容器的固定最后槽位，确保折叠状态变化不会卸载 `PlanFileBar`，从而不丢失进行中的提交态或脏工作区弹窗状态。
- 正文读取始终携带 `fresh: true` / `cache: 'no-store'` 并由递增请求序号和 `scopeKey`（runtime + sessionId + absolutePlanPath）守卫；读取失败时清空 `loadedFileSha256` 并展示重试入口，不伪装成空内容。
- 卡片通过 `useFileDraftsStore` 感知右侧文件标签页中针对同一计划文件的未保存草稿；草稿存在时禁用评审与执行并提示保存，草稿清除后自动重拉磁盘正文与权威计划状态。
- 同一计划文件修订（`planHash` / `planRevision` 变化）时原地保留已显示正文直至新内容到达，避免闪烁；切换到新计划路径时重置为展开态。

## Decisions

### Why the action bar moves between footer and header instead of staying at the top

用户从上往下读完计划正文后视线停在底部，把「在文件中编辑」「评审计划」「开始执行」放在展开态底栏可以直接决策，无需滚动回顶部；收起成单行摘要时按钮回到行末右侧，避免用户为了点击执行先展开全文。

### Why the card lives in `ChatViewport`'s `listFooter` instead of inside message turns

当前绑定的计划是随修订演进的单一活文件，而非某一条历史聊天消息。放在 `listFooter` 可以始终呈现最新版本并随滚动贴近底部输入区，同时避免改动消息 reducer 与虚拟滚动行索引，也不会在多次修订后留下多张过期计划卡片。
