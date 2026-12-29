# Changes view modules

## Ownership

`DiffView.tsx` 承载统一的「更改」面板（原桌面端 Git 面板与更改面板已融合），负责范围切换（上一轮、工作区、分支对比、提交记录）、宽窄自适应布局以及差异条目编排。工作区 Git 操作、分支管理、同步传输与弹窗状态由 `git/useGitWorkspaceController.ts` 与 `git/GitWorkspaceDialogs.tsx` 拥有；本目录拥有对比、刷新、导航、选中、视口懒挂载、文件栏调宽、查找、顶栏自适应及单文件差异条目。对外仍保留原有的 `DiffView` 和 `MultiFileDiffEntry` 导出路径。

## Invariants

- 统一更改面板无显式范围（`diffScope: null`）时默认进入工作区（`working`），并同时展示已暂存与未暂存分组；旧入口传入的 `staged` 范围归一到工作区视图并定位到目标文件的已暂存侧。
- 容器宽度 `>= 560px`（非移动端）且用户开启文件列表（默认开启）时，工作区以左右分栏呈现：左栏为带选中态的 `ChangesPanel` 与固定底部的 `CommitSection`，右栏为选中文件的单文件 `MultiFileDiffEntry`。窄于 `560px` 或收起左栏时，工作区切换为按已暂存 / 未暂存分组的单列堆叠差异与底部可折叠 `CompactCommitBar`。
- 单列工作区堆叠视图中，已暂存条目使用独立 `staged` 前缀 section key，避免同一文件处于部分暂存状态时在展开状态、滚动对齐和视口挂载上发生键冲突。
- 工作区干净但仓库有效时，顶栏仍保持分支选择、同步操作与更多菜单中的仓库管理入口（历史、图谱、暂存栈、更新分支、合并 worktree 提交与作者身份）可达，不因变更文件数为 0 而隐藏。
- 合并冲突文件（`U`/`AA`/`DD`）在已暂存与未暂存两处均展示工作区相对 `HEAD` 的内容，并且禁用 hunk 级暂存与丢弃操作。
- 只要存在可选基线分支（`canChooseBase`），分支对比范围保持可开启状态，避免无法切换基线。
- Hunk mutations require live working-tree or index data. Turn snapshots and
  comparison ranges never authorize stage or discard actions.
- A live diff's refresh revision includes changes that preserve its status row's
  line counts. Refresh keeps the previous diff visible until replacement, but
  switching between staged and unstaged clears that side's old content even
  while the entry is hidden or collapsed.
- Tree mode expands its selected file for fetching as well as rendering.
  Otherwise its default first file can wait forever for an unrequested patch.
- Find uses the viewer's exact index-to-working or HEAD-to-index side. The
  combined HEAD-to-working fallback cache cannot supply those search results,
  and renames read their source separately from destination-only batch reads.
- Find source identity stays stable across unrelated scope data and file
  selection changes. Layout rematches existing content; side, whitespace,
  context and data revisions invalidate only the reads they affect.
- File wrappers use `overflow: clip` so they do not create a scroll box that
  captures the sticky horizontal scrollbar. File headers reserve distinct flex
  slots for the copyable path button, persistent `+N -M` counts, the two
  primary controls (stage/unstage and open in editor), and the `···` menu
  (copy path, whole-file comment, unified/split toggle, discard), so hovering
  never hides line statistics.
- 范围切换在宽容器（`>= 680px` 且非移动端）渲染带文件计数和 `transform` 滑动指示器的紧凑分段条（由 `hooks/useSegmentedIndicator` 测量几何位置）；窄容器与移动端退回下拉触发器，避免挤压分支选择器。
- Hunk `stage`/`unstage` 成功后的 5 秒可逆撤销状态托管在 `DiffView`，而非单条 `MultiFileDiffEntry`，避免最后一块暂存后条目从「未暂存」切换到「已暂存」导致卸载丢失撤销回调；`discard` 仍走确认弹窗且不提供虚假撤销。
- 面板获焦时支持 `j`/`k` 跳 Hunk（聚焦胶囊内按钮以复用原生 `:focus-within` 高亮并支持回车操作）、`[`/`]` 切文件、`z` 撤销最近一次未过期 Hunk 操作，并排除输入控件、IME 组合态、菜单与对话框；宽容器底部显示简洁快捷键提示条。
- 上一轮更改（Turn）范围的摘要头基于真实的 `lastTurnDiffs` 计算总计增删与单文件比例 bar，支持展开跳转对应文件；不构造缺少宿主数据源的变更原因或备注卡片。
- Stacked expansion limits bound simultaneous Pierre instances and their DOM.
  Visibility callbacks retain identity so opening the panel cannot rerender
  every collapsed entry in a long change.
- View hooks run in the order shown by `DiffView`. Their effects retain the
  original ordering, including expansion initialization before pending navigation.
- State and refs belong to the retained view instance. Passing them between
  hooks preserves their identities, cache scope and hidden-view lifecycle.
- An entry keeps its own loading, context expansion and hunk-mutation state.
  A nested repository reads its own status and exposes read-only file diffs.
- The toolbar adds no DOM wrappers. The shared scroll root,
  sticky headers, header-slot placement and review provider keep their hierarchy.

## Decisions

### Why content and file rendering stay in the view

The content states and file list use the view's closure as inline render calls.
Splitting them into components added fibers and a render prop whose only purpose
was to pass the closure through dozens of props.

### Why the toolbar accepts action children

Repository, comparison and review actions are composed where their state lives.
The toolbar owns its row, fit measurement and options menu. Its props describe
those controls directly, so it has no type dependency on the view hooks.

### Why hook inputs use domain contracts

The hooks accept the values and actions they use. Deriving their inputs from
another view hook's entire return type tied unrelated responsibilities together
and made the setup hook a second copy of the component's prologue.

### Why stable setters and refs stay out of dependency lists

State setters, store actions and the refs passed by the retained view keep their
identities for its lifetime. The lists retain the original reactive dependencies;
including stable inputs would suggest changes that never occur.

### 为什么融合为一个面板而不是保留两个侧栏入口或双子页签

独立 Git 面板与更改面板各自渲染一套文件列表与树形切换，点文件看差异会覆盖当前 Git 面板，按块暂存后又要切回提交。双子页签虽然减少了侧栏图标，但点文件与提交仍需来回切换。融合视图在宽屏用左栏列表加提交框配合右侧 diff，一次完成审查、块级与文件级暂存和提交；窄栏自动退回单列堆叠与折叠提交条，避免压榨 diff 可视高度。

### 为什么无显式范围时默认进入工作区而不是分支对比

合并为单一入口后，用户通过侧栏角标、顶栏分支胶囊或快捷键打开面板时，主要诉求是查看当前未提交更改并完成暂存、提交或同步。默认落到工作区与角标计数语义一致，分支对比和提交记录仍可在顶栏下拉一键切换。

### 为什么文件头取消悬停遮罩而改为固定主控加菜单

旧方案在悬停时用 `mask-image` 遮盖右侧 `+N -M` 统计并浮出最多 5 个纯图标按钮，既遮挡了审查时最常扫视的增删数字，又增加了静息/悬停视觉噪音。改为独立弹性槽位后，增删数字始终清晰，高频动作一步可达，次级项集中收进 `···` 菜单；路径本身同时作为复制按钮并配合 `hooks/useTransientFlag` 做叠格缩放变勾反馈。

### 为什么用 `transform` 位移滑块而不是动画 `left`/`right`

应用动效规范限定只动画 `transform` 和 `opacity`，避免持续触发布局计算。宽屏范围分段条通过 `useSegmentedIndicator` 一次性测量选中项物理 `offsetLeft` 与 `offsetWidth`，再用 `translate3d` 与 `--tr-motion-layout-*` 弹簧参数完成平滑切换。
