# Workspace zone state

## Ownership

This module owns pure zone placement, sizing decisions and drag-target geometry. The surface registry and mounted layout own availability and rendering; their contract is in `../surfaces/DOCUMENTATION.md`.

## Invariants

- Drag targets are measured once per drag and never overlap. The bottom target covers the chat column, while side targets cover their full-height columns or a narrow chat-edge strip when no column exists.
- The rail's zone is the unstored placement default: right, or bottom when the placement's `*` entry says so (`railDockOf`). A surface with no entry is in that zone and follows the rail when it moves. An entry is where the user put a surface by hand and survives a rail move; moving a surface to the rail's zone drops its entry. The right zone retains the legacy top-level view fields. Left and bottom use nested views; every resolved tab must still exist and belong to that zone.
- Moving the visible surface opens its destination and closes its source instead of choosing an unrelated tab. Empty zones close, and tree-only file zones suspend expansion without losing the saved flag.
- Opening a side zone preserves the chat minimum by folding the session sidebar before closing the opposite zone, because navigation is easier to recover. Expand targets focus first, then right, left and bottom; a closed zone's stale flag cannot turn an explicit expand into collapse.

## 双区域固定归属与尺寸基线

工作区已收敛为 `WorkspaceZone = 'right' | 'bottom'` 双区域模型，移除左侧区域与跨区拖拽移动（`zoneOfMode('terminal') === 'bottom'`，其余 7 种模式一律返回 `'right'`）。默认尺寸与最小约束集中定义在 `zones.ts`：右侧默认 `684 px`、最小 `330 px`、主区域保底 `332 px`（双栏最小总宽 `662 px`）；底部默认 `308 px`、最小 `165 px`、上行保底 `216 px`；视口 `<= 780 px` 切换单视图覆盖模式。`toggleExpandedZone` 只在 `'right'` 与 `'bottom'` 之间执行覆盖式最大化切换。
