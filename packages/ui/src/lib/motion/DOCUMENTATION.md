# Shared motion

## Ownership

This module owns spring timing, row disclosure geometry and content-size morphs. Components own their layout, and development tuning overrides only device-local development values.

## Invariants

- Size morphs measure layout dimensions because popup scale transforms distort bounding rectangles. The first reported layout establishes what the user actually saw after positioning caps the popup; later moves start at the last laid-out size, not a stale mount measurement.
- A content update with the same target continues the current move so virtualized row mounting cannot restart growth. Content changes retarget from the visible position, and clipping suppresses transient ellipses and overflow while the box moves.
- Callback refs start observation when portaled or conditional nodes arrive; ordinary refs are checked after commits because the node may mount after its owner. Hidden elements, unchanged dimensions and reduced-motion preferences produce no move.
- Disclosure fades follow the reveal boundary instead of an independent clock so the first visible rows appear as the gap opens. Closing text fades before the boundary crosses it to avoid overlapping readable rows.
- CSS times accept seconds as well as milliseconds because production minification changes units. Springs use their settle duration, and development tuning never changes production storage or runtime values.
- `panelSpring.ts` 复用 `MOTION_SPRINGS.layout` 的临界阻尼公式驱动侧边栏与上下文面板的 `requestAnimationFrame` 宽度动画。时长按 `sqrt(width / 480)` 缩放并钳制在 130 到 230 ms 之间；关闭阶段在最后 15% 淡出透明度并在静止后设置 `content-visibility: hidden`，打开阶段在前 15% 淡入。启用 `prefers-reduced-motion` 时零帧直达目标状态。
- `useSettledHeightMorphRef(settleKey)` 仅在用户点击/按键后的短窗口内或当前 `settleKey` 稳定 1500 ms 后才执行高度缓动，防止工作状态卡在刚打开或切换会话时弹跳；展开行使用的 `.tr-status-reveal` 采用与布局弹簧拟合的 `cubic-bezier(0.217, 0.267, 0.068, 1.106)`，确保 iOS WebKit 可合成透明度过渡。
