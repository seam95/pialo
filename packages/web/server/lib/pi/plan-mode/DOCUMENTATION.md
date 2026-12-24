# Plan Mode (`server/lib/pi/plan-mode`)

## Ownership

本目录拥有 Pialo 进程内 Pi 宿主的 Plan 模式、计划文件目录守卫、分支状态派生、手动只读评审子智能体编排与三条审批执行交接路径：

- `path-guard.ts`：对齐已安装 Pi 1.11.0 的 `resolveToCwd` / `readCandidates` 路径语义，做 fail-closed 的目录边界、扩展名、已绑定路径、符号链接、多重硬链接与安全目录创建检查。
- `state.ts`：从分支自定义条目 `pialo:plan-mode`、`pialo:plan-review`、`pialo:plan-mode-suppressed`、`pialo:plan-mode-fork-reset` 派生状态，并通过一次有界读取（上限 256 KiB）取得正文与原始字节 SHA-256。
- `guidance.ts`：静态规划与修订指令（`pialo-plan-mode` section）、动态上下文块 `pialo:plan-context`、独立评审指令与 `pialo-plan-review-json` 解析（上限 40 条、`rawFallback` 上限 16 KiB）、执行交接指令。
- `extension.ts`：`pialo-plan-mode` 内联扩展，执行 `before_agent_start`、`context`、`tool_call`、`tool_result`、`turn_end`、`agent_end`、`session_tree`、`session_start` 钩子。
- `subagent-policy.ts`：父会话处于 Plan 模式时的子智能体权限交集与工作树禁用检查，以及宿主手动评审子智能体配置构造。
- `review.ts`：单会话最多 1 个运行中只读 `reviewer` 子智能体的启动、取消、防迟到结果覆盖与分支落盘。
- `approve.ts`：`current`、`fresh`、`worktree` 三个出口共用的版本校验、确定性 `approvalId`、快照锁定（<= 64 KiB 内联，> 64 KiB 写 `<dataDir>/plan-snapshots/`）、待决交接日志 `<dataDir>/plan-approvals/` 与失败回滚/清理。
- `runtime.ts`、`routes.ts`、`wiring.ts`：统一门面、5 个 `session.plan*` 严格 Zod 校验 WS 路由与宿主装配辅助。

## Invariants

- 主会话状态严格为 `off`、`planning`、`approved`；不注册 `submit_plan` 或新模型角色，回合结束、中止、追问、评审完成与手动退出均不会自动批准或发送执行任务。
- 规划期间即使全局设置 `agentPlanModeEnabled` 被关闭，已有规划会话仍保持工具限制，仅禁止开启新规划、新评审与审批，用户仍可明确退出或停止正在运行的评审。
- `pialo-plan-mode` 在 `DefaultResourceLoader` 中通过 `extensionsOverride` 排在工具开关扩展之后、`builtin:codemode` 之前，而 `builtin:codemode` 排在 `pialo-lead` / `pialo-delegation` / `pialo-subsessions` 之前，确保 `codemode` 只读取收紧后的工具集，且 `pialo-plan-mode` section 不会被 `forceSystemPrompt` 覆盖。
- 批准正文与不可变快照引用仅用于交接与恢复，绝不通过 `SessionPlanState` 或 `session.planChanged` 推送给普通界面读取。
- `setMode(true)` 与 `writeInitialPlanEntry` 写入 `branchEntryId: null`，由派生层回退为 Pi 持久化的真实条目 ID，保证评审与分支边界匹配。
- `setMode`、`startReview`、`approve` 三个写入口在会话处于冷态或被空闲回收时通过 `ensureAttached` 自动附着，避免返回 `SESSION_NOT_FOUND`；`getState` 保持冷读不附着。
- 派生会话（`session-fork-snapshot.ts`）剥离全部 `pialo:plan-*` 私有条目；用户 `/fork` 写入 `pialo:plan-mode-fork-reset` 阻断父分支规划状态继承。

## Decisions

### Why `write`/`edit` stay enabled behind `path-guard.ts` instead of new plan tools

复用现有 `write` 和 `edit` 不增加模型学习新的写入工具，也不需要维护第二套文档编辑实现。代价是必须在 `tool_call` 与目录创建前后逐段检查符号链接、硬链接和 Pi 1.11.0 的 `edit` 多候选拼写，确保所有未通过检查的调用在落盘前 fail-closed。

### Why pending handoffs live in `<dataDir>/plan-approvals/` instead of a source branch entry

在目标确认接收前向源分支写入条目会改变源分支的 `leafId`，导致重试或后续验证把源分支误判为已分叉。将小体量的待决日志原子落盘在 `<dataDir>/plan-approvals/`，既能跨断线/重启核对目标是否已接收实施任务，又能在接收前失败时保持源分支干净。
