# 工作区双区域模型

## 归属

本模块（`packages/ui/src/lib/workspace`）拥有工作区固定双区域的纯路由、尺寸约束、最大化切换与窄窗口布局判定。工具表面注册表与渲染宿主分别位于 `../surfaces/DOCUMENTATION.md` 与 `../../components/layout/DOCUMENTATION.md`。

## 不变量

- 区域集合固定为 `WorkspaceZone = 'right' | 'bottom'`，不再包含左侧区域或跨区拖拽移动。`zoneOfMode('terminal')` 恒返回 `'bottom'`，其余 7 种模式（`home`、`diff`、`file`、`context`、`chat`、`subagents`、`tasks`）恒返回 `'right'`。
- 默认尺寸与最小约束集中定义在 `zones.ts`：右侧工具默认 `684 px`、最小 `330 px`、主区域保底 `332 px`（双栏最小总宽 `662 px`）；底部终端默认 `308 px`、最小 `165 px`、上行保底 `216 px`；视口宽度 `<= 780 px` 切换单视图覆盖模式。
- `computeWorkspaceLayoutMode` 在工作区不足 `662 px` 时先自动折叠左侧会话栏，仍不足或视口 `<= 780 px` 时进入单视图模式。
- `toggleExpandedZone` 只在 `'right'` 与 `'bottom'` 之间执行覆盖式最大化切换，关闭区域或收起最后一个标签时同步清除 `expandedContextZone`。

## 决策

### 为什么固定双区域而不是任意跨区拖拽

左侧区域与跨区拖拽需要持续维护放置规则、落点几何、跨窗口同步与空区裁决，且允许终端跑到侧边或文件落到底部会破坏先列后行的空间分配。固定归属让每个入口打开位置可预测，也让底部终端与拖动条右边缘始终紧贴右侧工具左边界或窗口右沿（间隙 `0 px`）。
