# UI store composition

## Ownership

`../useUIStore.ts` creates the single Zustand store, attaches devtools and
persistence, and preserves the public imports used by every UI runtime.
This folder owns its state contract, initial values, persistence, context-tab
transitions, and action groups.

Action factories receive the same store's `set`, `get`, and API. Calls between
groups go through `get()` so they use the current state and actions.
`contextTabs.ts` normalizes tab identities and targets. `contextPanelState.ts`
owns directory-panel transformations and saved-panel sanitization.
Neighbouring stores still own terminal state and the files view's open paths.

## Invariants

- There is one `useUIStore` instance for all action groups.
- Initial arrays, maps, templates, and keyboard preferences are created when
  the store initializer runs.
- Session-scoped tabs (`session:<id>`, `btw:<parent>`, `pi-subagent:<parent>:<child>`,
  `subagent-session:<child>`) carry their parent in `ownerSessionId` and their
  runtime in `ownerKey`. File, Git, diff and terminal tabs carry neither, so
  they stay visible across every main session. Read paths filter by the current
  runtime and main session; a tab whose owner is another session is never
  rendered, activated or counted, even when two runtimes reuse the same IDs.
  Closing a tab resolves each zone's next active tab from the visible tabs
  only: a section whose visible active tab was closed and has no visible
  sibling of its mode closes, and a tab owned by another session never takes
  the zone over. A close that lands after the main session changed, because a
  fork is destroyed asynchronously, resolves that zone in the closed tab's own
  scope instead of the current session's.
- `ownerViews` remembers the last active tab and open state of the chat and
  subagents panels per main session, capped at eight entries. Only a chat or
  subagents tab is remembered; a zone showing a directory-level surface records
  a closed session view, so switching directories never turns that surface into
  an open session panel. Switching sessions saves the old view and restores the
  new one. The restore resolves each zone once: a zone that shows a
  directory-level surface keeps it; a remembered view that points at a
  directory-level tab is ignored, including views saved by builds before this
  rule. Otherwise it prefers the remembered session tab, then the panel's
  default landing (the session's `/btw` or an open subagents summary), and
  closes when nothing is left.
- The subagents summary tab (`subagents`) is a regular tab: it can be closed,
  dragged, evicted by the per-mode limit, and restored from the closed-tab
  stack. Opening a subagent detail, restoring a detail tab, switching sessions,
  sanitizing persisted state, and running v35 migration do not recreate a
  closed summary tab. Closing the last detail falls back to the summary tab
  when it is still open; closing the last `subagents` tab collapses the zone.
  The subagents entry always opens or toggles the summary tab instead of
  treating an open detail tab as the summary.
- Version 35 moves old `chat` Pi details into `subagents` and restores their
  parent and runtime owner from the key. It also moves an old read-only
  `session:` child into `subagent-session:` only after loaded metadata confirms
  its parent; ordinary side sessions stay in `chat`. A child whose metadata
  arrives after startup is migrated then, without waiting for a session switch.
  Rebuilt active references keep another valid surface already shown in the
  target zone. Running the migration twice yields the same tabs.
- 本地偏好使用 `pialo.ui-store` 键。从其他窗口存储事件接纳的状态通过 `adoptWithoutSaving` 写入内存而不会再次落盘；仅当本窗口已有待刷新的挂起写入时，才随该次写入一起带出接纳后的状态。版本 42 清理一次旧版遗留的 `workStatusExpandedSections.telemetry`，使轮次统计区块回归默认折叠且保留后续手动展开状态；版本 40 将旧版 `selectionApprovalText` 迁移进 `selectionQuickReplies` 预设列表（保留显式空数组并移除旧键）；版本 38 清理一次旧版自动展开遗留的 `workStatusExpandedSections.subagents`，使子智能体区块回归默认折叠且保留后续手动展开状态；版本 37 将旧版独立 `git` 面板标签、停靠区归属、右侧栏排序与隐藏状态合并迁移到统一 `diff` 面板（仅在 `git` 与 `diff` 同时隐藏时才隐藏合并后的 `diff`），并将默认 `diffFileListMode` 升级为 `tree`；版本 35 迁移旧子智能体标签；版本 34 读取旧数据时把原 `verbose` 读作 `detailed`，
  删除已移除的 `activityCollapseTiming`，并丢弃回复范围偏好；v32 保存的 `compact` 不再被改写。
- Context-tab actions retain their terminal and files-view side effects.
- Browser tab IDs share one module-level sequence across user and agent tabs.
- Consumers continue to import the store, public types, constants, and helpers
  from `../useUIStore.ts`.

## Decisions

### Why action groups share the store

Each group needs current values from other groups, and callers subscribe to
the existing combined state. Separate Zustand stores would change subscription
and persistence behavior, so these modules only compose the original store.

### v43 状态模型与迁移

版本 43 迁移（`migrateWorkspaceV43`）在 `sanitizeContextPanelByDirectory` 之前执行，将旧 `zones.left` 与跨区 `terminal`/`file`/`diff` 标签归位到右侧统一标签栈或底部 `bottomTerminal`（保留旧终端 `targetDirectory` 与文件草稿），默认尺寸 `640`/`320` 升级至 `684`/`308` 并原样保留用户自定义尺寸，清理废弃 `contextZoneExpandedChatSizes` 与 `workStatusExpandedSections`，并将显式旧 9 项工作状态顺序无损展开为 11 项。

新增 `closedRightTabsByDirectory`（每目录上限 20 条，排除 `home`/`terminal`/`btw:`/汇总页）支持 `restoreClosedRightTab` 按原索引恢复并跳过已打开同 ID 标签；新增 `recentFilesByDirectory`（最多 5 条）、`toolsHomeSections` 与 `toolsHomeCollapsedGroups`；`ContextPanelTab` 支持可选 `turnId` 字段以精确绑定轮次审查范围。
