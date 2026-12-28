# 使用统计页（`components/views/usage`）

跨会话、跨项目的统计表面页。数据请求、快照缓存和跨天失效在 `hooks/useUsageStats.ts` 与 `stores/useUsageStatsStore.ts`；这个目录只负责布局、交互和纯计算。

## Ownership

- `UsageStatsView.tsx` 拥有页面入口、工具条、四种页面状态、4 格紧凑 KPI 概览条、活动图标题行读数，以及 Token 构成与效率指标的 7:5 双栏布局。
- `UsageActivityChart.tsx` 拥有每日/每周按 Token 展示的 Top 2 模型 + 其他 3 色堆叠柱状图、Y 轴刻度、首中尾日期、指针与键盘导航及悬浮提示。
- `UsageBreakdownSections.tsx` 拥有模型排行（默认按 `modelID` 合并、原地展开子行、按最大值缩放条宽、默认展示前 8 项、全零成本隐藏金额列与成本排序）和按需加载的工具调用明细。
- `UsageStatsPage.tsx` 是桌面包装：读 `isUsageStatsPageOpen`，关闭时返回 `null`。移动端直接用 `UsageStatsView`。
- `usageStatsModel.ts` 是没有副作用的计算：范围起点、活动序列与 Top 2 模型堆叠、模型合并、Token 分段、成本有无判断、比率和项目显示名。

## Invariants

- 这个目录不写 `useEffect` / `useLayoutEffect`，也不直接调用 `setInterval` / `setTimeout`。数据同步、跨天检查和定时器都在 `hooks/useUsageStats.ts`。
- 报表快照按 `${runtimeKey}::${range}::${projectId}` 隔离。切换远程主机后不会读到上一个主机的条目。
- 手动刷新失败保留旧 `stats` 与旧 `fetchedAt`，同时写入 `error`。页面继续显示旧报表，顶栏改显「刷新失败 · 数据截至 …」。
- `1d` 快照跨过本地午夜后先清除旧 `stats` 与工具明细，再发新请求。请求失败也不会把昨天的数据留在「今天」。
- 工具明细在首次点击后保持请求状态。之后切换范围或刷新会按当前报表的 `range` 重新加载，晚到的旧响应被每键 `Symbol` 令牌丢弃。
- 活动柱状图容器固定 `dir="ltr"`，时间轴始终从左到右。柱体提示只用逻辑定位类，页面其余横向布局使用 `ms-` / `me-` / `ps-` / `pe-` / `text-start`。
- 活动图只按 Token 展示，使用 `bg-chart-1`、`bg-chart-2` 与柔和底座 `bg-chart-muted` 呈现 Top 2 模型 + 其他模型；连向未返回 `activity[].models` 的旧宿主时平滑退化为单色总 Token 柱。
- 模型排行中无论按 Token、成本还是步骤排序，条形总宽度都按相对最高项缩放；「缓存读取」始终使用低饱和 `bg-chart-muted`。
- 持续等待使用共享 `Spinner`。只有刷新按钮在请求期间使用短时 `animate-spin`。
- 所有颜色来自语义 token：`tr-tile`、`tr-tile-inset`、`tr-glass-tooltip`、`bg-chart-1..3`、`bg-chart-muted`、`border-edge`、`border-edge-muted`、`bg-status-success`、`bg-status-error`。

## Decisions

### 为什么分成视图和页面两层

`MainLayout` 的 `OnDemand` 一旦加载组件就永久保留在 state 中，之后即使 `needed` 变回 `false` 也会继续渲染。移动端则用本地 `activeSurface` 控制显隐，不读 `useUIStore`。`UsageStatsPage` 承担桌面开关并在关闭时返回 `null`，`UsageStatsView` 只接收数据和回调。两个运行时因此共用同一份内容，又各自保留正确的关闭行为。

### 为什么活动图只按 Token 做 Top 2 模型 + 其他堆叠，而不保留双轨步骤图

步骤副轨和双轨切换增加视觉噪音，用户排查用量首先关心的是哪一天消耗了多少 Token 以及主要由哪两个模型驱动。按全周期 `modelID` 合并后选出 Top 2，其余统一归为「其他模型」，既呈现多色对比又把每屏色阶控制在 3 个以内。

### 为什么模型排行默认按 `modelID` 合并并折叠前 8 项

同一模型常因思考档位和渠道不同拆出多条记录，全量摊开会让排行拉得很长且难以对比主力模型。默认按 `modelID` 汇总并保留点击展开子行、切换「按档位」和「展开其余 N 项」，在保持首屏紧凑的同时不丢失任何明细。

### 为什么「缓存读取」使用 `--chart-muted`

实际使用中缓存命中率常高达 90% 以上。若把缓存读取绑在高饱和品牌色或状态色上，整张 Token 构成和模型排行会被单一重色铺满。单独用低饱和雾蓝灰作为底座，能让新增输入、输出和缓存写入清晰跳出。

### 为什么工具明细用 `Symbol` 令牌而不是只靠 `AbortController`

中止能停掉在途请求，但一个已经返回、正在等待微任务写入状态的响应仍然可能落地。每次 `loadTools` 生成新的 `Symbol`，只有当前令牌的响应能写进 `toolEntries`，旧范围的工具列表不会覆盖新范围的结果。

### 为什么活动图超过 92 天按周合并

按日画 90 天以上时，每根柱不到一个像素，空缺和活跃日都看不出来。超过 92 天后每 7 天合并一次，柱体仍然有可辨认的宽度；92 天以内保留逐日，周末的空隙能直接看出使用节奏。

### 为什么项目下拉显式传显示文本

共享 `Select` 基于 `@base-ui/react/select`，不传 `SelectValue` 的子节点时会直接显示原始 `project.id`。这里传入 `projectDisplayName(project)`（优先 `label`，回退目录末段名），并在选中项目从列表消失时回退到「所有项目」，避免显示一个已经找不到的 ID。
