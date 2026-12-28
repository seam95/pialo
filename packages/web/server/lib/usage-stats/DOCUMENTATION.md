# 使用统计服务端（`server/lib/usage-stats`）

统计页的数据来源。它直接读取 Pi 持久化的 `.jsonl` 转录，不挂载 `AgentSession`，也不保留消息正文。

## Ownership

- `extract.ts` 处理单个转录文件：验证首行、定位计费起点、收集用量与工具事件、按 `parentId` 链回溯思考档位。
- `aggregator.ts` 把已提取的事件按请求窗口、时区和工具模式汇总成 `UsageStats`。
- `index.ts` 扫描两个根目录，按文件 `mtimeMs:size:ino` 复用摘要，把会话与子智能体归到项目，并暴露 `UsageStatsService`。
- `host-runtime.ts` 把 `getAgentDir()/sessions`、`<dataDir>/subagents`、`listProjects` 和 `resolvePrimaryWorktreeRoot` 接成依赖。
- `routes.ts` 拥有 `POST /api/pialo/usage-stats` 的请求校验、错误映射，以及客户端提前断开时的中止。

`/api` 的鉴权由 `server-frame/core-routes.ts` 的中间件负责，这里不再判断身份。

## Invariants

- 同一底层文件只统计一次。缓存键与单次扫描的去重键都用 `realpath` 后的路径和 `dev:ino`；解析到根外的符号链接被跳过。
- 计费起点在分叉边界之后。`pialo:subagent-fork`、`pialo:subsession-fork`、`kind: "subsession"` 谱系条目、历史 `SUBSESSION_FORK_TOOL_RESULT` 和 `header.parentSession` 的时间戳前缀一起评估，取最大下标。叠加分叉不会双算。
- `tokens.total = input + output + cacheRead + cacheWrite`。`output` 已包含 `reasoning`，任何地方都不再叠加一次。
- 活动序列按天同时累计步骤数、同口径 Token 总量以及按 `providerID + modelID` 聚合的 `models` 明细（可选字段，无有效模型 Token 时省略），前端据此把每日/每周柱体拆成 Top 2 模型 + 其他模型堆叠，并在连向旧服务端时退化为单色柱。
- `reasoningReportedOutput` 只累加上报了 `usage.reasoning` 的记录。没有供应商上报时它是 0，推理占比返回 `null`，页面显示 `—`。
- 工具调用只计顶层 `toolCall`，不展平 `nestedCalls`。窗口内发起、结果晚于 `to` 落盘的调用按实际结果归为成功或失败；只有整个文件都找不到结果的才算 `unfinished`。
- 两个根目录不可读时抛 `UsageStatsUnavailableError`，请求的 `projectId` 不存在时抛 `UsageStatsProjectNotFoundError`。两者都不会退化成空报表。单个子目录或单个文件在扫描中被删除或读取失败时跳过，不阻塞其他会话；这类跳过的数量比根目录故障少得多，页面不为其改变状态。
- 缓存只保存 `promptTimestamps`、`usageEvents` 和 `toolEvents`。文件三元组变化时重新流式解析，本轮未出现的文件从缓存删除，最多保留 5000 个文件。
- 不传 `projectId` 时不调用 `resolvePrimaryWorktreeRoot`，也不做目录分类。

## Decisions

### 为什么缓存精简摘要，而不是缓存文件或整份报表

统计页切换范围、切换项目和刷新都只改变窗口或筛选，不改变转录内容。按文件缓存事件摘要让这些交互只重算内存里的数组。缓存整份报表会把项目和范围绑进失效逻辑，切换项目就得重新读全部文件；缓存原始行则把消息正文留在内存里，违背这里只需要计数的边界。

### 为什么冷读并发是 8

1000 个文件的冷查询需要在事件循环上排队读取。没有上限时同时打开的流会把文件描述符吃光，并让单个大文件阻塞其他文件；上限太低时冷查询的延迟由磁盘往返次数决定。8 个流让读取保持并行，同时把打开的文件句柄固定在可预期的范围内。

### 为什么工具明细单独请求

工具配对要读完整文件，而顶部指标、模型排行和活动图只需要步骤与用量。默认查询跳过 `toolEvents`，用户点开「显示工具调用」后才按当前报表的 `range` 再请求一次。首次点开后，本次应用会话内后续切换范围和刷新会自动带上工具明细；没点开时，切换范围不为折叠着的区块付全盘扫描的成本。

### 为什么模型按 `message.model` 分组，而不是 `responseModel`

`message.model` 是用户选定并配置的目录模型 ID，`responseModel` 是供应商实际返回的版本后缀，常带日期。按 `responseModel` 分组会把同一目录模型在不同日期的步骤拆成多行，排行里看到的是供应商快照而不是用户选择的模型。

### 为什么后台子智能体按 `ownerSessionId` 归属项目

子智能体转录的 `header.cwd` 可能是隔离工作树或共享检出，和父会话的项目目录不同。目录名里的 `ownerSessionId` 指向发起它的主会话；主会话的 `cwd` 才代表用户当时所在的项目。只有主会话文件已经删除时才退回子智能体自己的 `cwd`。

### 为什么项目本身是 worktree 时只看它自己的会话

项目归属比较的是「会话目录是否在项目路径内」或「会话目录的主 worktree 根是否等于项目路径」。把某个 worktree 注册成独立项目后，它的会话目录在项目路径内，而主目录和兄弟 worktree 的会话解析出的主根不是这个 worktree 路径，所以不会出现。反向把主目录当项目时，所有 worktree 都会解析回主根，因而都能看到。这个不对称是有意的：worktree 项目是一个独立的工作上下文，统计页跟随项目注册的边界，而不是把所有共享同一仓库的目录合并。

### 为什么时间戳前缀只作为最后的回退

`header.parentSession` 的时间戳边界依赖「前缀条目的时间不晚于文件创建时刻」这一假设。提升副本会改写拷贝条目的时间戳，让这个假设失效。因此显式 `pialo:subsession-fork` 和谱系条目优先；没有这些标记的历史文件才用连续时间戳前缀。所有规则仍取最大边界，叠加分叉时不会因为提前命中一个较小的边界而少跳过。
