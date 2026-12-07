# Chat timeline

## Ownership

This module owns the shared virtualized transcript, row rendering, live-tail subscriptions and the navigation handle exposed by `MessageList`. Turn projection and row construction belong to `../lib/turns`. Scroll intent, end-following and viewport persistence belong to `../lib/scroll` and the owning chat hooks. The [scroll documentation](../lib/scroll/DOCUMENTATION.md) describes their shared scroll contract.

## Invariants

- History and the live tail share one virtualized list on every surface. A separate small-list path remounts history when a prepend crosses its threshold.
- Rows keep their React component identity when entering or leaving the live tail. A remount resets expansion state for a commit and lets the list measure a transient height that leaves following rows misplaced.
- Row containers do not recycle into other rows because expanded tools and reveal animations hold row-local state. Row types keep prompts, folds, `turn-live-activity` boxes and messages in separate sizing pools to avoid repeated measurement across different shapes.
- `useChatTimelineScroll` owns end-following. The list's automatic end-following stays disabled because concurrent writers compete against unsettled content lengths. Visible-content compensation preserves the reader's row through prepends and subsequent measurements while end pinning is released; touch layouts defer size corrections until scrolling stops.
- Rows spanned by a selection stay mounted for the selection's lifetime. A sticky prompt leaves with its own turn, including when the next sticky prompt is further below.
- Scroll-container props expose presentation, focus and click handling only. The list retains ownership of scroll and layout callbacks. End-state callbacks report transitions so continuous scroll events do not propagate a callback every frame.
- Live parts overlay every assistant message in the tail, including completed steps whose base records can lag the part store. Otherwise a handoff to the next step can briefly unmount completed tool parts. The live entry is set during render before rows read it, and subscribers are notified after commit; only tail rows subscribe to this shared entry.
- History entries depend on the tail's stable first message so streaming updates do not recreate static entries. List-facing callback identities stay stable to avoid re-rendering every mounted row. Height estimates are cached by unchanged row identity and layout metrics because the list repeatedly requests estimates before measuring.
- Duplicate messages retain the first occurrence's chronological position and the last occurrence's value, since prepended history can overlap newer live data.
- Activity expansion outlives the list so a restored reading position inside an open fold remains meaningful. Turn IDs are globally unique message IDs; changing the activity mode clears the bounded expansion cache. Settled turns default to collapsed except the latest interrupted turn without a genuine final or partial reply, which defaults to expanded; a manual toggle always writes the cache with the opposite of the row's current expansion.
- 折叠消息导航只跟踪没有自己渲染行的消息。已结算收起态下，中间正文和普通工具调用没有行，
  因此自动进入 `collapsibleTurnByMessageId`；导航时展开整轮即可显示。运行中 `standard` 档被收进
  `turn-live-activity` 的分组消息也会在 `useTimelineRowIndexes` 中直接映射到该行索引；带会话通知或
  原位工具行的消息在收起态保留仅回复行，可直接定位。子智能体行只在展开态有行，收起态像普通工具
  一样进入可折叠索引。展开后其余消息也生成仅回复行，随即移出索引。
  判定依据是消息是否有渲染行，而不是它在助手消息中的位置。
- Navigation and anchor capture resolve only the list's own scroll container, including for retained hidden lists. Handle installation runs during layout so a parent's session-entry restore reaches the current list.
- A loaded reply can lack a row while its opening prompt remains in unloaded history. Navigation includes the live tail, maps folded messages to their fold or prompt, and opens folded Activity before alignment. Reasoning targets reveal the reasoning block, including reasoning in the final assistant message. A page renders in the row of the message that drew it, and that row stays in the collapsed state.
- Anchors name a message slice when available and fall back to the message's first row if that slice disappears. Alignment reports `moved` after a scroll toward a potentially estimated position, `aligned` at the requested position or a clamped boundary, and `missing` when no row or container is available. `restoreViewportAnchor` accepts both available alignment states. `isHistoryVirtualized` remains available for callers that branch on it.
- Height estimates use the chat column's text content width and the layout's tool-line height. Intermediate `replyOnly` rows (`row.replyOnly && !row.final && !row.slice?.to && !row.gapBelow`) carry an 8 px bottom gap to separate top-level process blocks, and `rowSizeEstimate` includes the same 8 px when estimating those rows. The fallback width calculation must track `.chat-message-column` in `typography.css`, and touch line heights must track the raised targets in `mobile.css`.

## Decisions

### Why navigation settles across frames and not in one scroll

Unmounted rows start at estimated offsets, and mounted targets can move when neighbours finish measuring. Navigation re-aligns until layout stabilizes within its frame limit and yields immediately to user input or a navigation-release event; scrolling an unmounted index is unanimated because a smooth scroll would finish at a stale estimate.

### Why the end fallback overshoots and not uses scrollHeight exactly

`scrollHeight` is integer-rounded while the true maximum can be fractional. Overshooting lets the browser clamp to the exact end.

### Why send animation is detected during render and not in an effect

A new user message needs its animation flag on its first render so it starts at zero opacity. An effect sets the flag after a visible frame and causes a flash.

### Why the variant comes from an early assistant step and not the prompt

The assistant message carries the variant used to run the turn. The first available assistant variant represents the selection shared by later steps and is available before the final answer exists.

### Why a settled message row skips the render and a live row never does

A streaming turn rebuilds its `TurnRecord` on every flush, so every row of that turn would re-render even though only the step that grows changed. `isSameTurnMessageRow` compares a row's message (through `areRenderRelevantMessagesEqual`), the next entry's first message, the grouping context the row would receive, and the renderer props. It runs only for `turn-message` rows that are not final and whose row object is the same as before, so every other row kind always renders: `turn-live-activity`, `turn-head`, `turn-fold`, `turn-activity-group` and `turn-changed-files` keep the live activity box, its step count and its header summary current.

The comparator does not short-circuit on `underFold`. Pialo sets `underFold` on every turn that can fold, in the compact, standard and detailed modes, so a guard on it would disable the skip for every turn with a tool or reasoning step. The row's own fields are already equal because the row object is the same reference.

### Why `TurnRow` resolves the live activity group by anchor with fallback

During streaming, `LiveTailSource` updates message parts at a higher cadence than the memoized `timelineRows` array. Resolving the active group in `TurnRow` from the latest `getFoldedReplyGroups` by `anchorKey` keeps live steps and `FoldedActivityDivider` streaming smoothly while keeping the `turn-live-activity` row key stable so `ActivityScrollBox` retains its scroll position, falling back to `row.group` if the anchor has just transitioned.
