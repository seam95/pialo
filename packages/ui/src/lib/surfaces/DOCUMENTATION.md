# Context Surfaces

## Purpose

`packages/ui/src/lib/surfaces` owns the declarative registry of context panel
surfaces rendered as tool tabs across workspace zones around the chat by
`components/layout/ContextPanel.tsx` (one per zone),
`components/layout/ContextSurfacePanes.tsx`, and opened from
`components/layout/HeaderZoneControls.tsx` and each zone's tool launcher/picker.

## Model

Full-screen extension pages are separate from this rail registry. `contributes.page` appears in one sidebar-header menu and uses `useUIStore.openGuestPageId`, the same mutually exclusive main-page lifecycle as Archive and Scheduled tasks. It mounts `PluginPane` with `surface="page"`, closes on runtime switch/uninstall/disable, and is not persisted. `openContextSurface` and the guest's `openSurface` cannot open a full-screen page. Work Status sections (`contributes.statusSection`) are not rail surfaces either: they mount `PluginPane` with `surface="status"` inside the chat's Work Status panel and never open a tab. The entry-point restrictions below describe context-rail surfaces only.

- A surface maps 1:1 to a `ContextPanelMode` tab mode in `useUIStore`.
  Built-in modes stay a closed list.
- `availability: 'always'` surfaces appear in every zone's tool launcher and
  picker. `availability: 'has-content'` surfaces (chat, subagents) appear when
  an active session or tab of their mode exists, and stay visible for as long
  as one does — they must not disappear while in use.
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
- Saved rail order (`useUIStore.contextRailOrder`) and hidden surface state
  (`useUIStore.contextRailHiddenSurfaces`) remain in the store for
  `switch_context_surface` digit shortcuts (`lib/shortcuts`) via
  `getVisibleContextRailSurfaces`.

## Zones

Surfaces open in one of three zones around the chat (`lib/workspace/zones.ts`):
`right` (the context panel, and the default), `left` (between the session
sidebar and the chat) or `bottom` (under the chat column only; the side zones
keep the full height). The chat is always the centre and cannot move.

- Placement is per surface and per device: `useUIStore.contextSurfaceZones`
  maps a mode to `left` or `bottom`; a mode not in it is on the right. A user
  who never moves anything sees the single right panel as before.
- Each zone works independently: a unified `SortableTabsStrip` switches tools
  or terminal tabs in that zone, a `+` `ContextPanelToolPicker` adds or focuses
  tools, an empty zone shows `ContextPanelEmptyLauncher`, and it closes, expands
  (one zone at a time) and resizes on its own. Per directory, the right zone
  keeps the panel's original top-level fields and the other two live in `zones`;
  read them through `getZoneView` / `resolveZoneActiveTab`, which never return a
  tab whose surface is placed elsewhere.
- A surface moves by dragging a tab out of its strip (through
  `zoneSurfaceDragContext`), dragging a zone header anywhere no control takes
  the pointer (`components/layout/zoneDrag.ts`; a native listener, since
  terminal action buttons are portalled into the header), clicking the header's
  quick move button (`bottom` / `right`), or choosing "Move panel to …" on a
  tab's context menu. Targets are measured once at drag start; the layout
  changes once, on drop (`moveContextSurfaceToZone`). Moving an active surface
  out of a zone keeps the source zone open on its remaining most-recent tab (or
  closes it if empty), and opens the destination zone on the moved surface.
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

The zone header renders one unified `SortableTabsStrip`, a `+`
`ContextPanelToolPicker`, and trailing zone controls (`move`, `expand`, `close`).
`TerminalView` hides its nested tab strip (`hideTabsStrip`) and portals only its
compact action buttons (restart, attach, copy, paste) into the zone header via
`ContextPanelHeaderToolbar` (`components/layout/contextPanelHeaderSlot.tsx`).
`Context`, `Git`, and `Diff` render their own toolbars inline inside the zone
body below the unified tab strip, and `FilesView` renders its internal open-files
tab row inside its workspace body while keeping one grouped `Files` tab on the
outer strip.

`HeaderZoneControls` (`right`, `bottom`, and `left` when populated),
`ContextPanelToolPicker`, `ContextPanelEmptyLauncher`, `openContextSurface`,
`openToolInZone`, and deep links from chat/palette through `openContext*`
actions in `useUIStore` are the entry points for opening surfaces and tools.

## Invariants

- Session surfaces (`subagents`, `chat`) remain available in the tool launcher
  and picker whenever a session is active or a tab of their mode exists.
  `getVisibleContextRailSurfaces` remains aligned with the digit shortcut
  registry (`switch_context_surface`).

- Multi-instance and session-holding surfaces (file/editor, diff, browser,
  terminal) are keep-alive panes in `ContextSurfacePanes.tsx`. Switching these
  surfaces must not reset their state (open tabs, xterm session, scroll
  positions). Chat tab records stay open, but only the active chat tab's
  pinned chat column is mounted while the panel is open. A selected chat
  restores its state from the session stores. A closed panel mounts no chat.
  Surfaces rendered by the zone (git, context) remount on every switch.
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
