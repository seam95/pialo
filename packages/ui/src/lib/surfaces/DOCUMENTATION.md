# 上下文表面与核心工具注册表

## 归属

本模块（`packages/ui/src/lib/surfaces`）声明右侧工具首页真实支持的内置表面与模式枚举（`modes.ts`、`registry.ts`）。面板布局与渲染由 `components/layout/ContextPanel.tsx`、`components/layout/RightToolsHeader.tsx`、`components/layout/ContextSurfacePanes.tsx` 和 `components/layout/BottomTerminalDock.tsx` 负责；状态持久化与恢复栈由 `stores/ui/` 负责。

## 不变量

- `ContextPanelMode` 包含 `'home' | 'diff' | 'file' | 'context' | 'chat' | 'terminal' | 'subagents' | 'tasks'`。
- `CONTEXT_SURFACES` 与 `CORE_RIGHT_TOOLS` 列出当前宿主真实支持的 7 项右侧核心工具（更改 `diff`、文件 `editor`、上下文 `context`、旁问 `chat`、子智能体 `subagents`、后台任务 `tasks`、插件 `plugins`）以及路由到底部的 `terminal`（`target: 'bottom-terminal'`）。
- `visibleToolsHomeSurfaces` 对 `availability: 'has-content'` 的工具按真实内容门控（会话尚无消息时隐藏旁问）；子智能体列表与后台任务分组直接渲染在工具首页下方，因此空态顶部工具列表不再重复列出 `subagents` 与 `tasks`，搜索态按 `includeSearchOnly` 保留 `tasks` 入口以便空任务时也能打开完整任务页。
- 不恢复已移除的内嵌浏览器或第三方 iframe 面板，不伪造未接入宿主能力的演示入口。插件入口打开工具首页内的轻量插件清单视图（调用 `piClient.listPackages`）并提供前往插件设置的管理入口。

## 决策

### 为什么移除竖向图标栏排序与分组

右侧改为统一的跨类型标签栏与「＋」工具首页后，所有工具入口集中在一个可搜索的首页中呈现，不再需要独立维护竖向图标栏的显隐、分组、排序配置与数字前缀切换热键。
