# Context Surfaces

## Purpose

`packages/ui/src/lib/surfaces` owns the declarative registry of context panel
surfaces — the desktop workspaces switched by the vertical rail on the right
edge (`components/layout/ContextPanelRail.tsx`) and rendered in the zones
around the chat by `components/layout/ContextPanel.tsx` (one per zone) and
`components/layout/ContextSurfacePanes.tsx`.

## Model

Full-screen extension pages are separate from this rail registry. `contributes.page` appears in one sidebar-header menu and uses `useUIStore.openGuestPageId`, the same mutually exclusive main-page lifecycle as Archive and Scheduled tasks. It mounts `PluginPane` with `surface="page"`, closes on runtime switch/uninstall/disable, and is not persisted. `openContextSurface` and the guest's `openSurface` cannot open a full-screen page. Work Status sections (`contributes.statusSection`) are not rail surfaces either: they mount `PluginPane` with `surface="status"` inside the chat's Work Status panel and never open a tab. The entry-point restrictions below describe context-rail surfaces only.

- A surface maps 1:1 to a `ContextPanelMode` tab mode in `useUIStore`.
  Built-in modes stay a closed list. Installed guests add `plugin:${id}`
  surfaces through `extras` on `sortContextSurfaces` /
  `getVisibleContextRailSurfaces`. Do not copy guest types out of
  `@pialo/sdk`.
- The rail's icons scroll when the window is too short for them, without a
  scrollbar, with the scroll fades drawn as bands in the rail's background
  colour (`ScrollShadow` with `surface`), never a mask, which would keep a
  GPU texture the height of the rail. Its configure button stays under the
  scroller, always in reach.
- `availability: 'always'` surfaces are always present on the rail.
  `availability: 'has-content'` surfaces (chat) are hidden from the
  rail until a tab of their mode exists, and stay visible for as long as one
  does — they must not disappear while in use.
- A zone has one size whatever surface it shows and whatever project or
  worktree is open, so neither switching surfaces on the rail nor switching
  folders moves its edge: 640 px wide for a side zone until the user resizes
  it (`CONTEXT_ZONE_DEFAULT_WIDTH`), the bottom zone 320 px tall. A resize is
  remembered in px per zone in `useUIStore.contextZoneSizes` and restored on
  reload. Sizes used to be kept per folder, so a new worktree opened at the
  default and the user resized it again for every task; state from those
  builds takes the sizes of the folder touched last, and from builds before
  that (a size per surface, `widthByMode`, `heightByMode`) each zone takes
  the size of the surface it showed.
  The width does not follow the chat area: a sidebar toggle or a window resize
  leaves it alone, and it only narrows when it would leave the chat less than
  its minimum column. `ContextPanel` keeps the chat area's width as state only
  while it decides something (expanded, or that ceiling binds), and applies a
  change that arrives during a side-column animation once it ends. Older
  builds also stored `widthFractionByMode`; hydration ignores it.
  The file surface with an editor takes its zone's width. Without an
  editor, the panel uses `contextEditorTreeWidth`, the same pixel width as the
  docked file tree. Resizing the tree-only panel updates that shared tree width
  without changing the zone's width. Old `file-tree` width entries are
  discarded on hydration. Tree-only mode temporarily suspends panel expansion;
  reopening the editor restores its previous expanded state. The tree docks
  to the right and stays aligned there at its saved width during the panel's
  collapse transition. The header's two layout icons keep their places and
  toggle whichever column stands on their side.
- A zone's resize follows the pointer exactly, whatever the zone shows. Once
  per frame the drag writes the size of the zone's slot and card, with their
  size transition off, and stores the size on release. It writes neither the
  size variable (a custom property inherits, and on the slot it restyled
  every element of the surface on every frame) nor a cursor on the document
  (an inherited `cursor` restyled the whole document as the drag began and
  ended): a layer over the window carries the cursor and keeps an embedded
  page from taking the pointer's moves. The drag holds the layout animation
  (`holdLayoutAnimation` in `lib/layoutAnimation.ts`), so the work that
  follows a width (markdown tables, scroll shadows, the active-turn spy)
  waits for the release, and the chat skips laying out its off-screen
  messages meanwhile (`components/chat/lib/scroll/DOCUMENTATION.md`). The
  session sidebar's drag holds it too.
- Rail order is user-reorderable and persisted globally in
  `useUIStore.contextRailOrder`; `sortContextSurfaces` applies it on top of the
  registry's default order and appends any missing surfaces.
  `ContextRailSurfacesDialog` edits this same order with drag handles beside
  the visibility checkboxes (`SettingsSortableVisibilityList`, which the phone's
  workspace tab settings also use; those tabs keep their own per-device order
  and hidden set, `lib/mobileWorkspaceTabs.ts`, and an extension that opted
  its panel into the phone is one of them under the same `plugin:<id>` id),
  including hidden panels. Mouse, touch and keyboard
  drops update the rail immediately; visibility changes and "Show all" preserve
  the order. Dialog reorders retain saved ids of unavailable extensions at the
  end of the preference. Escape cancels a drag before closing the dialog.
- `getVisibleContextRailSurfaces` is the single visibility filter shared by the
  rail and the global surface-switch shortcut (`switch_context_surface` in
  `lib/shortcuts`): it drops surfaces the user hid
  (`useUIStore.contextRailHiddenSurfaces`, edited from the rail's trailing
  configure button — `ContextRailSurfacesDialog`),
  drops the walkthrough below `WALKTHROUGH_MIN_WIDTH`, and hides
  `has-content` surfaces until a tab of their mode exists. Both consumers use it so the digit shown
  on a rail badge always maps to the same surface the shortcut opens.

## Zones

Surfaces open in one of three zones around the chat (`lib/workspace/zones.ts`):
`right` (the context panel, and the default), `left` (between the session
sidebar and the chat) or `bottom` (under the chat column only; the side zones
keep the full height). The chat is always the centre and cannot move.

- The rail docks to the right edge or the bottom edge (Settings > General >
  Panel rail position, `setContextRailDock`), and its edge is the zone a
  surface opens in until the user moves that surface: right for a rail on the
  right, bottom for a rail along the bottom. A bottom rail sits below the
  workspace column with its tooltips above it and horizontal scroll fade bands.
  Moving the rail carries each open surface along in every directory and
  collapses an expanded zone.
- Placement is per surface and per device: `useUIStore.contextSurfaceZones`
  maps a mode to the zone the user moved it to; a mode not in it sits in the
  rail's zone, and its `*` entry is `bottom` while the rail is docked there. A
  surface placed by hand keeps its zone when the rail moves there and back.
  Moving a surface to the rail's current zone drops its entry so it follows the
  rail again.

### Why the rail's edge lives inside `contextSurfaceZones`

Every reader of a surface's zone already takes the placement (`zoneOfMode` and
helpers built on it), persistence, and cross-window storage sync. Storing the
dock edge as the `*` entry lets placement hydration, `zoneSync`, and every zone
lookup honor the bottom rail without threading a second field through each call
site.
- Each zone works like the right panel always has: the rail switches what it
  shows, multi-instance surfaces list their instances in its strip, and it
  closes, expands (one zone at a time) and resizes on its own. Per directory,
  the right zone keeps the panel's original top-level fields and the other two
  live in `zones`; read them through `getZoneView` / `resolveZoneActiveTab`,
  which never return a tab whose surface is placed elsewhere.
- A surface moves by dragging a rail icon out of the rail, a tab out of its
  strip (the zone's own, or a surface's own such as the terminal's, through
  `zoneSurfaceDragContext`), or a zone header anywhere no control takes the
  pointer (`components/layout/zoneDrag.ts`; a native listener, since surface
  toolbars are portalled into the header), or from "Move panel to …" on a
  tab's or rail icon's context menu. Targets are
  measured once at drag start; the layout changes once, on drop
  (`moveContextSurfaceToZone`). A surface that was on screen stays on screen
  in its new zone, in every project; one that was not is opened by the drop.
- Keep-alive surfaces mount once in `ContextSurfacePanes` and are portalled
  into the body of their zone (`MovablePane`), so a move keeps the editor's
  unsaved text and undo, the terminal session and the walkthrough's place. An
  Electron webview reloads whenever its element moves, so a browser tab
  reloads when its surface moves to another zone; nothing else moves it.
- In a narrow window the chat keeps 320 px: a side zone that opens without
  room folds the session sidebar, then closes the other side zone, and both
  come back when it closes (`ZoneFitArbiter`, `lib/workspace/zoneFit.ts`).
- Expanding a zone never covers the chat. The zone stays in the layout and
  leaves the chat a column: the one the user resized it to while expanded
  (`useUIStore.contextZoneExpandedChatSizes`, px per zone), else as wide as
  the session sidebar; at least 320 px either way (200 px of height beside
  the bottom zone; a row under 640 px wide leaves less, since a zone keeps
  320 px). The expanded zone keeps its resize handle; a drag there sets what
  the chat keeps and leaves the docked size alone, so the docked and the
  expanded zone each keep the size the user gave them. The chat's size is
  stored, not the zone's, so a wider window goes to the zone. `Mod+Shift+F`
  (`toggle_context_panel_expanded`, also the desktop View menu) expands the
  zone holding focus, else the first one on screen, else opens the right one
  expanded, and collapses an expanded one (`lib/workspace/toggleExpandedZone.ts`).
  The session sidebar folds while a zone is expanded, so the chat column
  takes the sidebar's place. Collapsing gives the sidebar back unless the user toggled it
  in between (`ZoneFitArbiter`). The zone takes the row as it will be once
  the sidebar has folded, so it grows in one move with it.
- Another window's move is adopted through the `storage` event
  (`zoneSync.ts`); each window keeps its own open zones.
- A surface moves between zones whole; its tabs never split across zones.
  Showing a reference page beside a form by dragging one `pages` tab to
  another zone was weighed and rejected as not worth building.

### Why an expanded zone stays in the layout and not over the chat

It used to float over the chat with a spacer holding its docked size, so the
chat kept its width underneath and was hidden. People expand a zone to read
a diff or a page next to the agent's work and still want to write to it.
The float existed because collapsing straight back into the layout squeezed
the chat to nothing and the transcript measured its rows at that width; with
the chat column never below its minimum that cannot happen.

### Why the drag is not deferred

The zone used to apply its size at most every 100 ms and let its 240 ms size
transition carry each step, so a reflow of the chat and the surface would not
run on every pointer move. The edge trailed the pointer by 60 to 90 px, and
the transition re-laid out the chat and the surface on every frame anyway.
Following the pointer each frame costs about a fifth of the main thread with
a 120-turn session and an open editor, once the work that reacts to widths
waits for the release.

## Adding a surface

1. Built-in: add a `ContextPanelMode` value in `packages/ui/src/lib/surfaces/modes.ts`
   (the sanitizer uses `isContextPanelMode`). Register a descriptor here.
   Render the mode in `ContextPanel.tsx`. Add label/hint i18n keys.
2. Guest panel: ship a package with `pialo.contributes.panel`. The host
  lists it from `GET /api/guests` and renders `PluginPane`. Settings →
  Extensions installs a folder path on that Pialo instance. A runtime
  switch clears the catalog so a previous instance cannot leave a rail slot
  from the last host. The rail paints `panel.icon` as a Remixicon glyph.
  `contributes.attach: true` or `"panel"` puts a row on
   the desktop/web chat + menu that opens `plugin:${id}`. `"dialog"` opens a
   host window around the same iframe so the guest can pick an item and call
   `attach`. New Worktree also opens that window for dialog guests. The guest
   still owns the list and HTTP. Mobile omits the row. Do not add
   a built-in mode for that guest.

## Shared pages

The `pages` surface holds pages other people shared with the user by link
(`components/chat/sharePages/received/`). It is on
the rail while the server holds any received page (`receivedPagesShown`, the
list fed by `receivedPagesStore.ts`), or a tab of it is open. Opened with no
tab, it shows the list tab (no `targetPath`): every received page, newest
first, with its title, the link's host (until pages carry a sender's name)
and where it stands: not opened (sent without its PIN), waiting for your
answer, answer sent, read only, expired, withdrawn, locked after wrong PINs,
already answered elsewhere, or a link that no longer works
(`received/status.ts`); a row opens the page's tab. A page tab keeps its
`receivedId` as `targetPath` and its title as the label (a tab opened before
the PIN takes the title once the page opens), so persisted tabs reopen from
the server's store. Each page tab is a keep-alive pane in
`ContextSurfacePanes`, mounted the first time it shows, so a form's unsent
choices survive switching away; the list tab is rendered by the zone and
remounts. Received pages belong to the server, not a project: a link names
no folder, so every project lists them all.

On the phone the list is a tab of the workspace drawer (`pages` in
`lib/mobileWorkspaceTabs.ts`, never stored in the user's order), shown while
the server holds any page, always right after Status (first when Status is
hidden) so the strip, which scrolls past five tabs, never hides it; a row opens the page full screen with Back to the
drawer, as a card's Open does from the chat.

## Panel header

The panel has one header row. A single-instance surface with its own toolbar
(terminal, diff, walkthrough, git's branch and sync controls, the notes
search, the context surface's session title) renders that toolbar through
`ContextPanelHeaderToolbar` (`components/layout/contextPanelHeaderSlot.tsx`)
instead of stacking a second row under the header: the toolbar replaces the
mode label and sits beside the fullscreen and close buttons. ContextPanel
provides the header element only to the surface on screen, so inactive tabs
and hosts outside the panel (the mobile workspace drawer) get no slot and
render the toolbar inline as before. A surface nested inside another one that
owns the header (the plan opened from the notes panel) is given a null slot. The label comes
back whenever no toolbar is mounted, so empty and loading states stay named.
Git moves only its first row: identity, pull request and upstream state stay
in the body below.

No new header buttons: the rail, `openContextSurface`, the composer +
menu (`contributes.attach`), and New Worktree's guest icons are the entry
points for opening surfaces or the attach window directly; deep links from
chat/palette go through the `openContext*` actions in `useUIStore`.

## Invariants

- Session surfaces advertise when they have live content, not only when a tab
  exists. `subagents` needs a record or a detail tab; a saved summary shell
  alone does not show the rail icon. `chat` shows when the main session has
  messages, or when a chat tab is open. Rail and digit shortcuts pass the same
  availability flags, so the icon order and the digit that selects it match.

- Opening a surface must never require a control outside the rail, the
  command palette, an in-content link, a composer + menu row from
  `contributes.attach`, or New Worktree's guest icons for dialog attach.
- Multi-instance and session-holding surfaces (file/editor, diff, browser,
  terminal) are keep-alive panes in `ContextSurfacePanes.tsx`. Switching these
  surfaces must not reset their state (open tabs, xterm session, scroll
  positions). Chat tab records stay open, but only the active chat tab's
  pinned chat column is mounted while the panel is open. A selected chat
  restores its state from the session stores. A closed panel mounts no chat.
  桌面端 Git 面板已与更改面板合并为单一 keep-alive `diff` 表面；由停靠区直接渲染并在切换时重挂载的表面目前仅保留 `context`。
  These surfaces must restore their state from stores or snapshots.
- Escape never closes a zone. It belongs to what has focus inside (a menu, a
  field, the editor, the terminal), and a stray press while dismissing one of
  those used to take the whole panel with it.
- Runtime scope: desktop/web `MainLayout` only. The dedicated
  mobile shell has its own layout.
  A Linear tab persisted by an older version is dropped on load, like any
  unknown mode.

- User ordering keeps surfaces together in groups at each group's first position, preserving saved pre-group orders. Missing known surfaces append in default order, and unknown IDs drop.
- Walkthrough visibility requires room for a stop list beside code and Pialo's Git routes.

## 右侧核心工具注册表

`CONTEXT_SURFACES` 与 `CORE_RIGHT_TOOLS` 定义工具首页真实支持的 7 项核心工具（更改 `diff`、文件 `editor`、上下文 `context`、旁问 `chat`、子智能体 `subagents`、后台任务 `tasks`、插件 `plugins`），`terminal` 固定标记 `target: 'bottom-terminal'` 路由到底部专用终端区，`plugins` 路由到插件设置与管理入口。工具首页根据 `visibleToolsHomeSurfaces` 在会话无消息时隐藏旁问、无子智能体记录时隐藏子智能体。`ContextPanelMode` 包含 `'home'` 与 `'tasks'` 两种新模式，旧竖向图标栏排序与分组逻辑已移除。
