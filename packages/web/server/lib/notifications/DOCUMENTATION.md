# Notifications (`server/lib/notifications`)

Notifications fan a Pi session's terminal state out to open windows, desktop
notifications, Web Push, and APNs. They never attach a session to build a
message.

## Ownership

| File | Responsibility |
|---|---|
| `runtime.ts` | Watches `SessionStateRecord` transitions, deduplicates terminal completions, resolves preferences, and fans out. |
| `template-locales.ts` | Default titles/messages and per-locale text. |
| `message.ts`, `plainText.ts` | 通知文本截断与单行纯文本投影（与 `packages/ui/src/lib/markdownText.ts` 保持等价并通过一致性测试约束）。 |
| `session-target.ts` | 构造会话/回复深链（`/?session=<id>&message=<id>`），并对 `/btw` 或元数据不可读会话屏蔽 `messageId`。 |
| `emitter-runtime.ts` | Desktop/stdout delivery and the SSE notification event. |
| `routes.ts` | Push subscription, APNs token, visibility and notification-stream routes. |
| `push-runtime.ts`, `apns-runtime.ts`, `push-seal.ts` | Channel delivery, subscriptions, sealing, and badge state. |
| `push-tags.ts` | Open push claims, delivery ids, pending badge, and the recently cleared entries replayed to phones. |
| `client-push-access.ts` | Rejects pushes for revoked or expired paired clients. |
| `contracts.ts`, `inputs.ts` | Shared payloads and boundary guards. |

## Trigger contract

`createNotificationTriggerRuntime(dependencies).handleSessionState(record)`
receives the Pi state record that the host also pushes on `session.state`.

- A `running` state clears the session's pushed notifications and starts a new
  turn; it sends nothing.
- An `idle` state with a `completion` is terminal only when the outcome is
  `succeeded` or `failed` and `completionUnread` is true. `cancelled` and
  `interrupted` send nothing.
- De-duplication is by `(sessionId, completionId)`, not by timestamp or title.
  Replaying the same state cannot send twice, including after a re-render.
- `succeeded` follows `notifyOnCompletion`, skips child sessions, and follows the focused-window rule.
- `failed` follows `notifyOnError`, skips child sessions unless `notifyOnSubagentErrors` is `true`, and uses the bounded last assistant text.
- A pending `needsInput` sends one `question` for a tool response or ordinary
  dialog, and one `permission` only for a dialog marked `purpose: 'approval'`.
  The tag is `input-<sessionId>-<interactionId>`, and the same interaction
  never sends twice.
- Answering or replacing the input clears its push tag. A completion waits on
  the turn epoch and the tracker epoch, so an answer or a new turn that lands
  during settings or transcript reads cancels the late send.
- The window receives an event only when `nativeNotificationsEnabled` is on;
  push still follows its own preference.
- The body is a bounded summary. `readSessionSummary` lists sessions without
  attaching, and `readLastAssistantReply` / `readLastAssistantText` opens a transcript read-only when
  needed and reads the complete last assistant reply before `prepareNotificationLastMessage` drops fenced code blocks and caps the plain text at 1,000 characters (keeping web push payloads within budget). A cold session is never attached just to compose a notification.
- `ready` 与 `error` 通知在会话非 `/btw` 且元数据可读时携带最近一条助手回复的 `messageId`，通过原生桌面通知、Web Push `url` 与 APNs `data.messageId` 传递，点击后直接定位到该回复；若当前轮在生成助手消息前失败（回扫到 `user` 消息停止），则不携带上一轮的 `messageId`。
- 推送可见性按“令牌 + 窗口 `clientId`”追踪（每个令牌最多保留 32 个最近活跃窗口槽位，旧客户端无 `clientId` 归入空槽位），避免同一令牌下某个窗口失焦覆盖其他仍在聚焦的窗口。

## Invariants

1. One terminal completion sends at most one ready or error notification per
   `(sessionId, completionId)`.
2. The focused-window rule runs before a push claim.
3. A notification decided before an answer, a new turn, or a session delete
   never sends after it. Every await is followed by a current-epoch check.
4. Push claims, badges, and cleared tags survive a server restart through
   `push-open-tags.json`; the file is written atomically with mode `0600`.
5. A push for a revoked or expired client is dropped, not sent with an empty
   payload.
6. Clearing a session's badge clears its open ready/error tag and the APNs
   entries created for it. A turn start clears the previous turn's tag.
7. Viewing a session clears the deliveries for that session and every session
   below it in the lineage at the moment of the view. A push delivered while the
   lineage is being resolved stays open, and the older delivery still reaches
   the phones as a background clear.
8. Settings failures fall back to defaults; a notification failure never blocks
   the session state push.

## Decisions

### Why the trigger is session state and not agent events

Pi already derives the authoritative terminal state, including run id and
completion id, before it pushes `session.state`. Rebuilding that decision from
individual events duplicated state and produced duplicate notifications after a
reconnect. The state record is the smallest input that can answer "is this a
new terminal completion?".

### Why the summary is read-only

A notification must not make a cold session live. Pi's state store and disk
listing give the title, directory, and model without attaching, and the
transcript reader opens the file without creating an `AgentSession`. That keeps
notification latency independent of session count.

### Why the view clears captured delivery ids

Descendants are found by walking Pi session lineage and stored session metadata,
which can take longer than the request. Clearing by tag after that walk would
close a notification delivered in the meantime. The view captures the open
claims first, then clears only those delivery ids; a claim that replaced one
during the walk keeps its own id. The captured id still goes to
`clearApnsNotifications`, and its `${tag}@${id}` entry stays in the persisted
cleared list so a phone that was offline during the view withdraws the old
banner on its next push.

### Why APNs clears are batched by request size

A parent can have more descendants with open pushes than one relay request
accepts. The runtime sends the tags in consecutive batches instead of dropping
everything past the first request.

### Why deduplication keeps both ids

`completionId` is unique inside one session but not across sessions. Keeping
the pair lets two sessions finish at the same run id without one suppressing the
other.

### Why push claims are saved

A server restart between "push sent" and "user viewed" would otherwise lose the
ability to clear the phone's notification. The saved open tags let the next
process clear a badge it did not create.

### Why a dialog carries an explicit approval purpose

An extension `select` may carry a tool-call anchor for layout without being a
security decision. Treating every anchored select as a permission would put
"Agent needs permission" on ordinary choices. `purpose: 'approval'` is set only
where the UI blocks a write, and the notifier branches on that field alone.

### Why needs input uses epochs instead of a send flag

Settings, APNs, and transcript reads are asynchronous. A single
"sent" boolean cannot tell whether the user answered or a new turn started in
the middle. The tracker records the current interaction and a monotonic epoch;
the turn epoch does the same for completions. Every await rechecks both, which
makes a late send impossible without cancelling work that is still current.
