# session-lead

Lead 长程统筹会话的后端：身份与摘要存 `session-metadata-store` 的 `pialo.lead` 下；持久简报存 `PIALO_DATA_DIR/leads/<sessionId>.md`（用户仓库之外）。

## 不变式

- 只有用户能开/关 Lead（`lead.setEnabled`）；子会话与分叉继承一律拒绝，在线与冷盘会话共用同一套 `pialo:session-lineage` 谱系检查（忽略非谱系 `custom` 条目），分叉时宿主剥离 `pialo.lead`。
- `lead_digest` 永远要求已存在非空简报——几行摘要不能替代完整上下文。
- 睡眠压缩严格零模型调用：无简报跳过、令牌期内简报读取失败必须 `{ cancel: true }`，绝不回落付费模型摘要。
- `lead_brief` 的编辑原子性：任一 find 不唯一命中则整体拒绝，不落盘。
- 简报通过 `context` 钩子以合法 custom 消息注入；钩子先校验双开关与活跃 Lead，且按 customType 幂等——每次 LLM 调用固定边界位置一份，前缀缓存不被击穿。
- 简报文件读写全部校验 `SAFE_ID`，`lstat` 拒绝符号链接；`ENOENT` 是空简报，其余读错误必须上抛，绝不当空文件覆写。
- 睡眠压缩由 `session_before_compact` 触发，返回 Pi 1.9.0 `CompactionResult`（`firstKeptEntryId` 取自 preparation、`tokensBefore` 来自实时探针）；空闲判定按真实静默时长（now - lastTurnEndedAt >= TTL + 缓冲）。触发前与令牌生效的 `before_compact` 钩子内均要求会话空闲且无待处理输入（`pendingMessageCount === 0`、无 `heldInputs`、无进行中的 `inputAdmissions`）、无待处理 `toolResponses`/`webUi` 对话框、且无指向该 Lead 的待投递或排队子会话汇报（`subsession-dispatch` 存储读取失败时也按存在待处理输入处理）；检查失败或途中到达新输入时跳过或返回 `{ cancel: true }` 并清理 quiet 状态，留给下一轮结束重新调度。
- `setEnabled(false)` 只取消该会话的睡眠定时器并刷新 leadCache；全局 `sleep.stop()` 仅在宿主关闭时调用。
- `isActiveLead` 除校验 `pialo.lead.active` 外，还校验会话未归档（`summaryOf(id).archivedAt` 与宿主归档索引）；归档索引读取失败时按不可活跃处理，避免归档后的 Lead 被休眠压缩或工具钩子唤醒写盘。
- 移交事务在树锁内执行：目标必须是同项目活跃未归档 Lead；回滚写入 `handover_rollback` 分离原因，与 `user_takeover` 区分以不污染 `hasLineageHistory`。
- 常规汇报默认攒批（`subsessionLeadWakeImmediately` 默认 `false`）：托管子会话正常完成且无用户阻塞、无插话时，进入 `subsession-dispatch.json` 的 `batchedLeadReports` 队列（有其他运行中或挂起的托管兄弟时最长等待 20 分钟，全部空闲后按 2 秒防抖合批投递）；失败、用户阻塞、用户插话或超时看门狗通知会先冲出攒批再立即唤醒 Lead。攒批记录同样计入 `hasPendingDeliveryForParent`，防止零 LLM 休眠压缩在待汇报期间抢跑。
- 子会话复用 Lead 模型审批（`subsessionLeadModelApproval` 默认 `false`）：开启后，Lead 首次为托管子会话使用某个 `provider/modelId` 时通过 `webUi.toolCallDialog` 申请一次确认；批准后记入 `pialo.lead.approvedModels`（上限 32），在后续任务和压缩后直接复用不再重复询问；拒绝时附带原因报错并阻止启动。
- `lead_digest` 的 `tasks` 字段为可选结构化任务列表（最多 12 条，支持 `status`、`depends_on`、`elapsed_ms`、`evidence`、`session_id`），前端在摘要展开面板展示状态、耗时、依赖芯片、验证证据列表与打开子会话入口。
