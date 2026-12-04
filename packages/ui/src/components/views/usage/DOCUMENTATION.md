# 使用统计页（`components/views/usage`）

跨会话、跨项目的统计表面页。数据请求、快照缓存和跨天失效在 `hooks/useUsageStats.ts` 与 `stores/useUsageStatsStore.ts`；这个目录只负责布局、交互和纯计算。

## Ownership

- `UsageStatsView.tsx` 拥有页面入口、工具条、四种页面状态、顶部指标卡、Token 构成和效率指标。
- `UsageActivityChart.tsx` 拥有每日/每周活动的 Token 与步骤双行柱状图、指针与键盘导航、悬浮提示。
- `UsageBreakdownSections.tsx` 拥有模型排行和按需加载的工具调用明细。
- `UsageStatsPage.tsx` 是桌面包装：读 `isUsageStatsPageOpen`，关闭时返回 `null`。移动端直接用 `UsageStatsView`。
- `usageStatsModel.ts` 是没有副作用的计算：范围起点、活动序列、Token 分段、比率和项目显示名。

## Invariants

- 这个目录不写 `useEffect` / `useLayoutEffect`，也不直接调用 `setInterval` / `setTimeout`。数据同步、跨天检查和定时器都在 `hooks/useUsageStats.ts`。
- 报表快照按 `${runtimeKey}::${range}::${projectId}` 隔离。切换远程主机后不会读到上一个主机的条目。
- 手动刷新失败保留旧 `stats` 与旧 `fetchedAt`，同时写入 `error`。页面继续显示旧报表，顶栏改显「刷新失败 · 数据截至 …」。
- `1d` 快照跨过本地午夜后先清除旧 `stats` 与工具明细，再发新请求。请求失败也不会把昨天的数据留在「今天」。
- 工具明细在首次点击后保持请求状态。之后切换范围或刷新会按当前报表的 `range` 重新加载，晚到的旧响应被每键 `Symbol` 令牌丢弃。
- 活动柱状图容器固定 `dir="ltr"`，时间轴始终从左到右。柱体提示只用逻辑定位类，页面其余横向布局使用 `ms-` / `me-` / `ps-` / `pe-` / `text-start`。
- 活动图上半部按每日 Token 画柱，下半部按每日步骤画细柱。两行各自按本行最大值缩放，同一天的悬停提示同时给出两个数值。
- 持续等待使用共享 `Spinner`。只有刷新按钮在请求期间使用短时 `animate-spin`。
- 所有颜色来自语义 token：`tr-tile`、`tr-glass-tooltip`、`bg-chart-1..4`、`bg-edge`、`bg-status-success`、`bg-status-error`。

## Decisions

### 为什么分成视图和页面两层

`MainLayout` 的 `OnDemand` 一旦加载组件就永久保留在 state 中，之后即使 `needed` 变回 `false` 也会继续渲染。移动端则用本地 `activeSurface` 控制显隐，不读 `useUIStore`。`UsageStatsPage` 承担桌面开关并在关闭时返回 `null`，`UsageStatsView` 只接收数据和回调。两个运行时因此共用同一份内容，又各自保留正确的关闭行为。

### 为什么报表拆成三个文件

单个产品源码文件的上限是 1000 行。柱状图的键盘与提示逻辑、模型排行的排序与工具明细的按需加载各自内聚，拆开后每个文件都能独立阅读和测试，不需要为了行数把无关逻辑挪来挪去。

### 为什么 store 不含 effect 和定时器

`components/` 和 `apps/` 下的产品组件不允许新增 effect，`setInterval` / `setTimeout` 也只允许在 `lib/timing` 和 `useDebouncedValue` 里。把加载、跨天检查和运行时切换后的重拉全部放进 `hooks/useUsageStats.ts`，store 只保留纯状态与动作，测试可以直接调用 `load` / `loadTools` / `reset` 而不用挂载 React。

### 为什么工具明细用 `Symbol` 令牌而不是只靠 `AbortController`

中止能停掉在途请求，但一个已经返回、正在等待微任务写入状态的响应仍然可能落地。每次 `loadTools` 生成新的 `Symbol`，只有当前令牌的响应能写进 `toolEntries`，旧范围的工具列表不会覆盖新范围的结果。

### 为什么活动图同时保留 Token 和步骤

步骤数反映模型往返次数，Token 反映实际处理量，两者在不同任务里会分叉：一次长上下文请求可能只有一步，却带来大量 Token。Token 与顶部指标同口径，步骤作为第二行细柱，读者既能对上总量，也保留原有的活动强度信号。两行各自按本行最大值缩放，单位不同的数值不共用一根轴，柱高只表达当天在本行里的相对位置。

### 为什么活动图超过 92 天按周合并

按日画 90 天以上时，每根柱不到一个像素，空缺和活跃日都看不出来。超过 92 天后每 7 天合并一次，柱体仍然有可辨认的宽度；92 天以内保留逐日，周末的空隙能直接看出使用节奏。

### 为什么项目下拉显式传显示文本

共享 `Select` 基于 `@base-ui/react/select`，不传 `SelectValue` 的子节点时会直接显示原始 `project.id`。这里传入 `projectDisplayName(project)`（优先 `label`，回退目录末段名），并在选中项目从列表消失时回退到「所有项目」，避免显示一个已经找不到的 ID。
