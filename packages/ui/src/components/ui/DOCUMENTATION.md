# Shared UI primitives

## Ownership

This folder owns runtime-independent controls and their Base UI integration, including dropdown focus and dismissal. Feature-specific model filtering belongs to `components/model-picker`.

## Invariants

- A root dropdown opened by keyboard or controlled state stays open when the pointer leaves its popup. Hover dismissal applies only to a dropdown opened by trigger hover.
- Escape, outside presses, item selection, and window blur retain their normal dismissal behavior. Submenu hover behavior stays with Base UI.
- An open dropdown whose content changes (a filtered picker list, items that arrive late) eases into its new height (`useHeightMorph` in `DropdownMenuContent`); the edge facing the trigger stays where it was in every painted frame.
- Each opening has its own hover-dismissal eligibility; closing clears it.
- Command palette recent sessions and session-name search share the session
  admission filter. Their raw global cache remains complete; registering a
  destination updates the open palette through its project/worktree subscriptions.
- The palette prints the search-level notice once, under the Sessions heading:
  searching, or the indexing notice that replaces it. Active and archived
  groups never repeat it. States that describe one group alone (partial, stale,
  unsupported, a failed target, an error) stay with that group.
- Command palette extension entries (session actions, slash commands) are
  search-only and run what the session header menu and the composer run: a
  session action needs a current session and reads it when picked; a command
  waits in the main composer for its argument and is sent by the user. The
  palette and the slash menu drop the same reserved names
  (`reservedComposerCommandNames`). An entry's `keywords` (the extension's
  name, a command's description) find it too, ranked below entries the query
  matches by their own text, so "task" lists the command `/task` before an
  action of the Task Board extension, and the highlight stays on the title.
- The command palette is its input and one list: no filter chips, tabs or
  typed flags, and nothing kept between openings. Text such as `project:foo`
  is searched as it is typed, and Tab keeps its default behavior.
- With a query the list has a Sessions group (active sessions, by title,
  project, worktree or folder) and right under it an Archived group (archived
  sessions, by title only, three at most). The other name groups sort around
  them by their best match, and Messages comes last.
- Message hits are a preview of three; "Show all" opens a view of message hits
  only, for the same query, with paging. Escape, Backspace on an empty input
  and the Back row return to the full list, and a second Escape closes the
  palette. The view is local state and resets on every opening.
- The palette asks for message hits of active and archived conversations alike
  (`lifecycle: 'all'`) and lists a hit only when its folder passes the session
  admission filter. A hit is marked archived when the archived-session cache
  has its session; the active cache clears a stale mark.
- A second request asks for archived conversations alone
  (`lifecycle: 'archived'`). Its hits that the first request has not listed
  follow the preview's three, three at most, and in "Show all" form an Archived
  group with its own paging.
- An archived session or message hit opens through `openSessionLink`, which
  selects the session and leaves it archived.
- Icon actions over a document (the Files editor, a plan, a page, image or diagram in the chat, diff headers) use `ToolbarButton` from `action-toolbar.tsx`: 24px, a 14px icon, colour-only hover, the selection fill while a toggle is on, faded while disabled. A toggle keeps one icon and one label naming the option; the fill says whether it is on.
- `ActionToolbar` takes the actions a document has, which depend on what the document is and never on its mode, so a mode switch moves no button. Its groups sit apart by space; with `fold`, unpinned actions move into "More actions" from the end of the row while it does not fit, after `start` gave up its width.
- `Textarea` offers emoji on `:` in both modes (`components/emoji/`, placed by `components/inline-picker/`); its forwarded ref is the textarea element itself.
- A bottom sheet's list is built from `MobileSheetList`: `MobileSheetRow` for every option and action, `MobileSheetSection` for its captions, and `MobileSheetSearch` in `MobileOverlayPanel`'s `subheader`, so the field stays put while the list scrolls. The chosen row takes the selection fill and a check. The model sheet draws its own rows to the same measures, because its list is virtual.
- On a phone `DialogContent` is a bottom sheet: `mobile.css` shapes every dialog through `data-slot`, so callers keep one markup for desktop and phone, and the layer's keyboard rider follows the whole keyboard. Tablet layouts and a dialog with `items-start` on its layer keep their centred window.
- Every scroller a user sees draws the app's overlay scrollbar, never the native one: `ScrollableOverlay` for a scroller the caller renders, `AttachedOverlayScrollbar` for one a library creates (CodeMirror's `.cm-scroller`), `PopupOverlayScrollbar` for a popup that scrolls itself (`DialogContent`, `DropdownMenuContent`, `ContextMenuContent`, the framed `Textarea`). A new `overflow-auto` element goes through one of them. Only fallback screens after a crash keep the native bar, so they depend on nothing that may have failed.
- `OverlayScrollbar` draws a thumb only on an axis whose computed overflow is `auto` or `scroll`: a scroller its owner switched to `hidden`, or a menu left at `visible`, overflows without scrolling and shows none.
- 行高紧于字体的单行截断标签（例如 `leading-[1.2]` 的标签页标题、`leading-tight` 的侧栏描述、设置项字段标签与会话切换器标题）使用 `tr-truncate`（`index.css`），通过上下 `0.25em` 内边距配等量负外边距扩大裁切盒而不改变布局尺寸，避免 Noto Sans SC、Segoe UI 等字体里 `g`、`p`、`y` 的下伸部被切掉。带有自身垂直内/外边距或在普通块流中相邻边距会折叠的元素不适用该工具类。
- Tab strips keep their scrollbar hidden. `SortableTabsStrip` maps vertical mouse wheels to horizontal scrolling only when `scrollWithWheel` is enabled and the layout is scrollable. Scrolling never selects a tab. Horizontal gestures, Shift+wheel and Ctrl/Cmd+wheel keep their native behavior. The shared `tab-strip-wheel.ts` handler also serves the header session tabs. With `intrinsicWidth` the strip keeps its content width (`flex: none`), so the caller's `className` sizes it and a flex row cannot grow it past that.
- `SortableTabsStrip` 用 `@property` 注册的 `--tr-tab-fade-start` / `--tr-tab-fade-end` 驱动 `mask-image` 透明边缘渐隐（支持 LTR/RTL，不依赖固定背景色渐变遮罩）；滚动视口内通过不滚动的 `trackRef` 包裹轨道，在 `elevatedActivePill` 模式下外扩 `6px` 安全区与等量负外边距防止凸起阴影被裁切；激活指示器在 `trackRef` 内基于 `left`/`right` 与 `data-dir` 实现前缘领先拉伸滑行。`showInactiveDividers` 仅在相邻未激活标签之间绘制竖线，激活、悬停或聚焦时两侧自动淡出；激活态字重通过 `.tab-label-stable::after` 伪元素预占位避免切换抖动且不污染 DOM `textContent`；`fadeOverflowLabel` 将 `dir="auto"`（含目录前缀时 `dir="ltr"`）直接挂在裁切容器上，确保混排方向下溢出端与末端渐隐同侧，且仅在标题真实溢出时启用。拖拽排序在 `DragOverlay` 中渲染跟随浮片并降低原槽位不透明度；键盘交互遵循 WAI-ARIA tabs 模型（roving `tabIndex`、RTL 感知方向键、`Home`/`End` 与 `Delete`/`Backspace` 确认移除后移向权威激活标签，图标槽与独立关闭按钮使用 `group-has-[:focus-visible]` 仅在悬停或键盘聚焦时显现）。
- `AttachedOverlayScrollbar` needs a positioned ancestor sharing the library-owned scroller's top and right edges. Its track inset stays identical in rendering and drag calculations, and thumb drags notify the owner because the sibling thumb bypasses the scroller's gesture listeners.
- Scrollbar bindings follow the current container node on every commit because virtualized timelines replace that node on session switches. Prop changes update the existing binding; mounting and unmounting own browser resources.
- Scrollbar visibility remains separate from positioning. Suppressed programmatic motion does no DOM work, and revealing a thumb refreshes overflow and position; hover visibility spans both the scroller and its sibling thumb so the hide timer cannot fire between their pointer events.
- `useScrollShadow` tolerates fractional end offsets, avoids observing the attributes it writes, and clears those attributes when a retained scroller stops owning the shared fade. Opaque scrollers use sibling fade bands inside a positioned frame, with the same surface colour.
- `ActionToolbar` callers keep the status slot's width stable and report menu openings to focus owners. Button recognition attributes also reach folded menu items; `onMenuSelect` handles actions whose transient completion check would disappear with the menu.
- Checkbox and radio fill follows React props from the first paint. Their selected marks stay neutral, primary colour stays reserved for primary actions, and a real outline remains visible during hover and press.
- Dropdown trigger callers add layout classes only. Shared trigger geometry and interaction colours come from `dropdownTriggerVariants`; raised controls use the canvas tone in light themes because the elevated tone is darker than the page.
- Shared control heights and square icon sizes live in `control-sizes.ts`: compact buttons `sm`, compact inputs, and desktop dropdown triggers are 28px, and compact icon-only actions use `icon-sm` (28×28); standard buttons, default inputs and `icon` sizes are 32px; touch triggers keep a 44px minimum. Each component variant owns its padding, typography, radius and icon rules; callers choose a variant instead of overriding height or square size. `xs` (24px), `lg` (36px), `ToolbarButton` (24px with a 14px icon), `SettingsChipGroup` (32px track), and mobile form-control floors remain their own exceptions.
- Exact Ctrl+N/P remain dropdown navigation commands during composition; other composing keys pass through. Physical key codes preserve those commands on non-Latin layouts.
- Dates use local ISO dates, and a date picker that becomes disabled closes its calendar so an answer from another device cannot change a frozen field. Mobile sheet search stays above the list and avoids autofocus so the keyboard does not cover the choices.
- CodeMirror read-only mode disables both direct editing and state-changing commands. Widget containers belong to the editor instance and survive viewport disposal; detached edits map the remembered scroll snapshot through document changes.
- KeepAlive 为每个保留条目在 `document.body` 中分配专属浮层容器（`useOverlayContainer`、`OverlayContainerContext`），随条目同步隐藏并在条目被驱逐或卸载时移除。保留条目内的弹窗和全屏预览通过 `DialogContent` 或 `OverlayPortal` 挂载到该容器，避免直接挂在 `document.body` 导致切走后浮层残留。
- KeepAlive hides a null key without creating a cache entry. Cache updates stay in component state so an abandoned concurrent render cannot evict committed entries or replace their stored JSX; recency promotion preserves DOM order because moving an iframe can reload it.
- Code, JSON and file paths stay left-to-right in every locale. JSON chevrons follow the tree's local direction; an HTML-level RTL rotation would point them upward. Palette paths retain direction marks so leading dots and trailing slashes survive start truncation.
- Context usage after compaction is unknown until a response reports tokens. Displayed percentages remain unrounded to agree with work status, while colour thresholds use the store's rounded value.
- Heap snapshots stay on the machine running the Pialo server and are never uploaded because they can contain API keys, prompts and file contents.

## Decisions

### Why wheel scrolling checks the DOM target

React wheel events from a tab's portalled context menu bubble through the strip even while the pointer is over the popup. The shared wheel handler checks DOM containment so scrolling the menu leaves the tabs behind it unchanged.

### 为什么紧凑截断标签用内边距加负外边距，而不是放大行高或单轴裁切

`truncate` 在内边距边缘裁切，`tr-truncate` 上下各扩 `0.25em` 再以等量负外边距抵消，既留出字母下伸部空间又保持原有行高与定位。若改用 `leading-normal` 会让双行列表项在各种字体下整体位移一两像素；若仅设 `overflow-x: clip` 则会让弹性子项失去 `min-width: 0` 的收缩条件，导致无法截断出省略号。

### Which tooltip a control takes

`Tooltip` is the base, for anything that is not a plain button, such as a whole row or a label. `ButtonTooltip` (`action-toolbar.tsx`) is one button that sits alone, disabled or not: its span takes the hover a disabled button refuses, and a menu trigger goes inside it. `HoverTooltip` (`row-tooltip.tsx`) is a button repeated in a list that mounts and unmounts rows, such as the transcript or the session sidebar: it delegates hover and focus state to `useRowTooltip` (`hooks/useRowTooltip.ts`), mounts a root only while hovered or keyboard-focused, adds no DOM, and needs no provider. `DelegatedTooltip` (`row-tooltip.tsx`) is the buttons of a list that keeps its rows mounted: controls carry `data-row-tooltip`, and one tooltip listens on the list. A `Tooltip` per row in either list would keep thousands of roots for a label that shows at most once.

`HoverTooltip` and `DelegatedTooltip` run their own delay, 300 ms as in the app's `TooltipProvider`, because a tooltip with no trigger of its own never reads the provider.

`DropdownMenuContent` 在菜单未打开且未处于退场动画时直接返回 `null`，避免大量折叠行在静止状态下预先挂载 `Portal`、高度过渡 hook 与滚动条监听。首次打开时同步挂载内部内容并保留完整键盘与指针行为。

### 为什么 KeepAlive 条目拥有独立浮层容器而不是在隐藏时关闭弹窗

React 的 `<Activity mode="hidden">` 会隐藏子树自身 DOM 并断开其 effect，但子树通过 portal 挂到 `document.body` 的弹窗和全屏预览仍会留在屏幕上，遮住新切入的会话，且因为隐藏子树不再运行 effect，Esc、点击外部和关闭按钮都会失效。在同一次提交里通过 `hidden` 属性同步隐藏该条目的浮层容器，可以让弹窗与条目保持一致的显隐生命周期：切走时消失，切回时恢复原状，且内部 iframe 不会重载；相比在隐藏时强行关闭弹窗，这种方式还能保留用户打开的预览状态和未提交输入。

### Why KeepAlive snapshots before hiding

`onBeforeHide` runs for the outgoing non-null key in React's before-mutation
snapshot phase. Consumers can capture measurable DOM before Activity or a
placeholder host hides it. Layout-effect cleanup can already see hidden nodes,
so it cannot provide the same capture guarantee. Same-key updates do not capture.

### Why the toolbar folds by trying, not by arithmetic

`ActionToolbar` hides actions from the end of the row through a `data-folded` attribute set on the DOM until the row stops overflowing, then renders the menu from what it hid. Counting fixed 24px slots, as the Files toolbar did before, breaks on anything that is not a button: the save status, the inline go-to-line field, labels in other languages. React never renders `data-folded`, so a render keeps the fit until the next one runs on a resize or a changed set of actions.

### Why hover dismissal follows the opening reason

Base UI has no opening DOM event when a caller changes the controlled `open` prop, so it treats that popup as hover-dismissible. Filtering can shrink it away from a stationary pointer and close it during typing. The shared dropdown root cancels that hover close unless a trigger-hover event opened the menu, preserving explicit hover menus without caller-specific workarounds. The 1.7 release already removed the earlier exit-transition leak that kept a dismissed popup mounted; 1.9 keeps that fix and adds the controlled popup lifecycle corrections.

### Why Base UI stays at 1.7 or later

Base UI 1.4 left a dismissed popup mounted through its exit transition, which held a GPU layer and leaked about 230 MB in a long session. 1.7 fixed the unmount after the transition, and 1.9 adds the controlled popup lifecycle corrections this folder relies on. A downgrade brings the leak back, so the version is pinned in the root and both workspace manifests.

The module picks its layout-effect hook at load time, which is why a test that imports a Base UI module installs a DOM with `MutationObserver` first and removes it right after the import.

### Why the search-level notice belongs to the search and not to a group

Active and archived conversations are searched and indexed by the same
requests, so both groups answer `searching` and then `building` together. A
notice rendered inside each group printed the same sentence twice without
saying which lifecycle it described, and the retry that follows an indexing
answer made the count flicker between one and two lines. The palette prints one
line for the search instead. States that differ per lifecycle, such as a
partial or failed range, keep their own line because they describe that group
alone.

### Why archived results are a separate group and not a setting

Archived sessions and their messages are always part of the palette's search.
Sessions get an Archived group of their own under the active ones, and a
message hit from one carries an "Archived" tag. A synced setting
"Show archived sessions in command palette", off by default, did this before:
a search that found nothing gave no hint that the answer sat in the archive,
and the setting brought typed flags, a Filters menu and a status line to
explain why results were missing. A separate, short group keeps archived rows
from crowding active ones without anything to configure.

### Why archived message hits get a request of their own

Hits come newest first, and archived conversations are usually the oldest: in
one list they sat pages below every active hit, and the preview of three never
showed one. The first request still asks for every lifecycle, so hits of
unknown lifecycle stay listed; the archived request only adds what that list
has not reached, and an archived hit the list reaches later is shown there
once. A server that ignores the lifecycle parameter answers the archived
request with unmarked hits, and the palette then drops that answer whole.

### Why a message hit of unknown lifecycle is shown as active

A server older than the lifecycle fields sends hits without `archived` and
ignores the lifecycle parameter. The palette asks for everything, so nothing
has to be hidden: the session caches mark the hits they know, and the rest
are listed without the tag. Hiding them, as an active-only request once
required, would drop every hit from a session the caches have not loaded.

### Why a scrolling popup gets a sibling frame and not a wrapper

A dialog window and a menu are their own scroll containers: Base UI renders the popup, and callers size, pad and lay it out through its `className`. A thumb placed inside it would scroll away with the content, and wrapping the content in `ScrollableOverlay` would move every caller's padding, gap and overflow classes onto a new element. `PopupOverlayScrollbar` instead renders next to the popup in the same positioned parent and keeps a frame on the popup's `offsetTop/Left/Width/Height`. Offsets ignore the open and close scale, so the frame lands where the popup comes to rest; client rects read during the opening animation were 2% small.

### Why the height morph watches content and leaves the position to Base UI

The popup's height follows a `MutationObserver` on its content, not a `ResizeObserver` on the box: the animation itself resizes the box every frame, and a flex child such as the model list shrinks with it, so a size observer would restart the move on every frame. The hook also does not hold the anchored edge itself. Base UI's positioner re-places the popup from its animated height before paint in the same frame, so the edge facing the trigger stays put; a per-frame offset tried first doubled that correction and threw the edge up to 60px off.

### Why loading indicators keep a shared clock and fixed geometry

Spinners step on the shared clock at 4 frames per second, avoiding a continuously active 60-frame compositor animation for each visible spinner. Busy dots keep their width and always show at least 1 dot so labels stay still and activity does not appear stopped; spinner bars use paths because the button WebKit styles unfill rectangles and circles.

### Why activity glyphs run on the compositor behind an opt-in switch

Running sessions, subagents, project actions, and pending requests keep still by default because any continuous motion keeps the compositor busy. The running mark is a faint ring with a quarter arc (`RunningSpinnerGlyph`, stroked `<path>`): the arc stands at a fixed angle by default and turns only when the user turns on `animatedActivityIndicators` in Appearance, because a ring with a pulsing dot reads like a radio button at 12px. The other marks default to static Remix Icon sprites and switch to `ProgressGlyph` (`components/ui/progress-glyph.tsx`): pure `<path>` shapes sliced from `iconSpriteData` with `fill="currentColor"` on the root `<svg>` (protecting button SVG fill rules in `index.css`) and CSS `transform`/`opacity` keyframes that pause under `ClockPausedContext`. Live chat status labels keep their turn timer and opt into an APNG sweep mask (`assets/sweep.png`, `assets/sweep-rtl.png`) managed by `shimmer.ts` via `data-tr-shimmer` without per-frame scripts.

### Why startup overlays mount with the real shell

Authentication and connection loaders hand off without fading; the mobile shell fades the startup overlay through `ready`, while desktop unmounts it as soon as the interface is available. Each restart gets its own slow-start delay, and the hint stays through the fade below the centred logo so the logo never shifts; config updates use only the animated logo because their internal status text adds jargon.

### Why About reserves version rows before lookup finishes

Both version rows occupy space from the first frame so asynchronous lookups leave the dialog height unchanged. An undefined version means loading and null means a completed lookup without a version; server failure can fall back to the desktop shell version.

### Why the in-app logo is a borderless dual-tone vector mark

`PialoLogo.tsx` renders the vector geometry generated into `pialoMark.ts` from `scripts/brand/mark.mjs`: the D-shaped arc inherits `currentColor` (`text-foreground`) and the forward chevron uses `--primary-base` (the active theme's primary: `#4a6a9e` in light mode and `#a2bee8` in dark mode in the default Pialo theme, or the active custom theme's primary). Rendering an open vector instead of the raster app tile keeps empty states, splash screens, sign-in and About free of a bright light square on dark surfaces while sharing identical geometry with the Dock, PWA and favicon tiles. A waiting app pulses opacity on the vector; the `LevitatingLogo` easter egg still animates the retired cube and is a separate drawing.

### Why celebrations keep their own colours and deterministic spread

Holiday ornaments depict real objects whose colours stay constant across themes, and small white details need an outline to remain visible on light backgrounds. Particle spread stays deterministic across renders; detailed ornaments get more room than hearts and flowers, and the overlay lifetime covers the final volley and the longer ghost drift.

### Why layout animation defers toolbar and shadow measurements

A side column resizes these controls on every animation frame. Toolbar fitting and scroll-shadow layout reads wait for the animation to settle so they do not force repeated page layouts; scrolling still updates shadows immediately.

### Why the palette resets on opening and keeps search results stationary

Resetting on opening leaves content visible throughout the closing animation. A fixed-height, top-anchored palette keeps the input stationary as results and the Back row change, and idle git loading avoids flooding the first render and file search with store updates.

### Why palette searches distinguish names, metadata and hidden content

Commands, Settings pages and projects match word starts, and English Settings titles stay searchable alongside translations; file names rank first but the full relative path remains searchable. Name matches precede message content, archived sessions match titles only to avoid filling a project match with its entire archive, and highlights use the exact matcher input's offsets so metadata-only matches leave titles plain.

### Why palette file search excludes nested worktree copies

Nested worktrees hold duplicate project files that usually lead to the wrong copy. Filtering them consumes result slots, so the request limit increases when exclusions exist; without a query, already-open files come first because switching between them is the common use.

### Why message search avoids unsupported empty claims

Reasoning hits appear only when reasoning is both indexed and visible, so every hit leads to visible content. Disabled message search stays silent, and loading or unavailable search cannot justify a global "No results" claim: the palette prints it only when every visible conversation group has settled empty, and a group never prints its own empty line. Reply and reasoning hits keep distinct row identities even when they belong to one message.

### Why confirmation uses the app dialog and always settles

Native confirmation can leave Electron text input unfocusable on Windows and does not open in a webview. Dismissal, owner unmount and replacement by another question resolve the pending answer as false so no caller waits for an answer that cannot arrive.

### Why popup placement and dismissal stay explicit

Searchable popups choose their side once before paint and hold it until close so filtering cannot move the input; upward popups put search next to the trigger. Window blur closes menus, and an open menu disables the desktop title bar's drag region so title-bar clicks reach dismissal; Shift+F10 explicitly opens context menus on browsers that lack that translation and cancels the original key event to avoid duplicate opening.

### Why popup integration preserves the parent's layout and focus

Command content lets its parent paint the background so inset shadows remain visible, and select portals use `display: contents` so dialog flex gaps do not gain another row. Native safe-area insets participate in select collision sizing and can update after viewport resize; merged dropdown refs preserve React 19 cleanup callbacks, and dialog initial focus preserves an already-focused control before choosing a text field or the window.

### Why glass and nested dialogs dim as whole layers

Open glass popups temporarily enable the full-viewport blur guard to prevent Chromium stale-blur redraws, and closed popups pay no cost for that layer. Nested dialogs dim the whole parent popup through brightness, including scrolled content, and dialogs opened from docked panels clear the panel's surface context because they float over the app.

### Why mobile overlays separate keyboard travel from entrance

During entrance the keyboard anchor snaps and only the panel rise animates; following a simultaneously closing keyboard makes the entrance jerky. After entrance, compositor translation follows the keyboard curve from the current position because animating `bottom` forces stepped main-thread layouts; centred dialogs ride half the keyboard travel, phone sheets ride all of it, and top-held windows stay still.

### Why mobile overlays close within the gesture and newest layer

The close notification runs in layout-effect cleanup during the closing click so iOS still permits keyboard-restoring focus within that gesture. Each panel keeps a stable back-stack identity calling its latest closer, Escape and Android Back target the newest layer, and sheets centre over the chat column while the scrim covers the whole app; virtual lists own their scrolling and other sheets contain overscroll so the page behind them does not bounce.

### Why CodeMirror detaches hidden DOM and snapshots before hiding

Hiding the editor in place costs Chrome accessibility clients a 200 to 300 ms frame, while removing its DOM costs a few ms. Scroll events capture snapshots before detached or hidden scrollers report zero offsets, and a layout effect removes the DOM in the same commit that hides its host so the browser never lays it out hidden in place.

### Why editor measurements and reconfiguration stay selective

CodeMirror's measurement phase reads gutter and visible widths for unwrapped widgets and keeps the last real sizes while hidden; measuring on each update forces layout on each keystroke. Only changed inputs reconfigure compartments because reconfiguration rebuilds gutters and measures again; the scrollbar frame excludes bottom panels, and widget field focus is tracked through both focus and pointer events so redraws restore the active field without reviving focus after an unfocusable press.

### Why overlay scrollbars cache geometry and own their dynamic DOM

React owns stable thumb elements while the binding owns their attributes and styles, avoiding React renders during scrolling. Cached conversions keep the scroll path to offset reads and transform writes; a read-before-write pass coalesces signals, resize callbacks measure immediately while layout is current, and writes skip unchanged values because `:has()` gutter styles invalidate even on redundant hidden writes. 滑块位移按设备像素取整，并以数值缓存上一次写入位置（因为浏览器回读 `style.transform` 会重新序列化字符串），只有当位移跨过至少一个设备像素时才写入 `transform`，减少长会话滚动时不必要的重排与分层。

### 为什么滚动条视觉胶囊画在 `::before` 里，颜色由 `--foreground` 混出

外层滑块元素固定保持 10px 透明点击热区并接收 `translate3d` 位移，视觉胶囊放到禁用指针事件的 `::before` 伪元素上，静止时以 `scaleX(0.6667)` / `scaleY(0.6667)` 显示 4px 细全圆角条，悬停或拖拽时通过 `transform` 平滑展开到 6px。此前直接切换 `border-width` 没有动画，悬停那一帧会突然变粗；且额外叠的 `opacity: 0.8` 和 `index.css` 深色模式下覆盖的硬编码暖灰会与 `design-system.css` 打架。现在 `--tr-scrollbar-thumb`、`-hover` 和 `-active` 统一在 `design-system.css` 由 `--foreground` 混出并覆盖覆盖式、原生兜底与终端三套滚动条；终端外层轨道保留 `top: 4px; bottom: 4px;` 以对齐 `CONTENT_PADDING` 的行程计算。

### Why scroll shadows have a hook outside their wrapper

The virtualized chat list owns its scroll element, so it cannot hand that element to a `ScrollShadow` wrapper. The shared hook keeps that path and the wrapper's fades consistent.

### Why provider logos pair masks with load detection

Uploaded and extension logos keep their own colours, while app monochrome logos can follow the text colour through a mask. Masks provide no load-failure signal, so a hidden image detects failures using matching CORS mode to share the request; bundled logos remain during replacement loads to avoid a wasted models.dev request, and URL-plus-attempt image state avoids an effect clearing a fast cached load.

### Why number inputs keep the latest committed value

Back-to-back steps can arrive before the parent renders the new value, so the committed-value ref is the next step's source. Controlled parents must accept those commits without rejection or debounce because the ref can otherwise lead the prop; touch handling swallows the follow-up click even after layout shifts, and the control matches the mobile button height floor to avoid clipping.

### Why textareas measure their full minimum height

The resize floor includes the rendered textarea minimum, caller overrides, footer row, gap and padding, and also clamps stored heights because a full-height inner column prevents CSS alone from enforcing that floor. Wrapper disabling depends specifically on the textarea, since a disabled footer action must not make the field unclickable or prevent that action from becoming enabled again.

### Why tab geometry avoids scaling and unwanted motion

Dragging applies translation only so tabs retain their width over differently sized neighbours; touch requires a long press so swipes still scroll, and RTL uses rectangle sorting because later tabs lie to the left. Indicator placement uses offsets unaffected by popup scale, first measurement and membership changes snap, real tab switches animate with a duration matching `.pill-tabs__indicator--is-animated`, and a non-composited indicator avoids WKWebView flicker inside a transforming ancestor.

### Why tab sizing preserves labels and clears fades

Content-sized parents need intrinsic strip width because a container query cannot derive usable width from a parent that depends on its children. Scrolling strips do not shrink their tabs, folder-qualified labels remain uncapped, and active tabs clear edge fades where possible; oversized tabs keep nearest scrolling and the first and last tabs reach the track ends. Close buttons clear inherited native titles so custom tooltips do not appear beside browser titles.

### Why the active tab pill carries no track or border

The tab strip paints only the chosen tab, as a soft `interactive.selection` fill with no track fill, hairline or shadow. The same settings column also holds `SettingsChipGroup`, a form-level choice in a recessed `tr-recessed` track with a raised selected chip; giving page tabs the same chrome made the two read as one control, and inside a tile or a nested panel the track and its raised block added a second box around a row of words.

### Why tooltip state stays local and respects dismissal

Repeated-row tooltips keep state in the tooltip leaf so hovering never renders the entire row, and delegated tooltips stay dismissed after a press or scroll until the pointer leaves so they cannot cover a newly opened menu. Dragging and touch do not start hover, grouped tooltip moves skip a second wait and entry animation, and a caller-cancelled state change leaves the tooltip unchanged.

### Why toast observation stays inside the toaster

Observing the whole document would query on every streamed token, so only the toaster section is observed. Style pinning compares serialized values before writing because its observer watches styles and redundant writes can trigger itself; app toast classes use rem and the interface font because Sonner's built-in pixel styling ignores interface sizing, and the countdown ring follows the same duration and hover pause as dismissal. Explicit toast type aliases keep declarations from expanding Sonner types it does not export.

### Why a centered toast measures the chat column

Sonner centers a toast on the viewport, so an open sidebar or side panel leaves it off-center over the chat. `centerOn` names the column a centered toast belongs to, and the toaster writes that column's center as the list's inline left. A ResizeObserver on the anchor keeps the toast centered while the sidebar width is dragged or a side panel opens. Below Sonner's 600px breakpoint its own full-width banner layout wins, so the inline left is removed there.

### Why compact icon actions have their own size

Project action and worktree command menus repeated `h-7 w-7` on top of `size="icon"`. The shared height table now owns `icon-sm` (28×28) next to the standard `icon` (32×32), while document toolbar actions keep their denser 24px control.

### Why animated text uses one CSS sweep

Per-character spans and JavaScript animations consume a quarter of main-thread work in a measured agent run because streaming tool rows mount continually. One CSS sweep runs on mount, and later title updates change text in place without replaying it.

### Why compact controls preserve text and keyboard meaning

The JSON tree keeps a small arrow with an expanded invisible hit area because the mobile button floor would make its row taller than neighbouring rows. Diff counts retain a literal space for copying and screen readers even though flex layout draws the visible gap; Help lists only currently bound actions, and fixed-width seconds with tabular figures keep memory legends from jittering as values change.

### Why update actions follow installation ownership

Web fallback commands apply only to package-manager installations because they cannot update a manually installed copy. Linux desktop-host installations request their password on the host's own screen, every Canary build links to the shared `canary` prerelease, and long Canary groups fold so a night with hundreds of commits does not fill the dialog before the reader chooses to expand it.


## Popups taller than the viewport

### Ownership

`popup-scroller-ref.ts` owns the measured scroll state of a popup. `DropdownMenuContent`, `DropdownMenuSubContent`, `ContextMenuContent` and the session context menu's submenu pass their popup through `usePopupScroller`; `dropdownMenuPopupClass` carries the styling and `PopupOverlayScrollbar` draws the thumb.

### Invariants

- A popup keeps `overflow: visible` until its measured content is taller than its box, then sets `data-popup-scrollable="true"` and scrolls vertically inside itself. Shrinking content (a filtered list) removes the attribute again.
- `OverlayScrollbar` reads the scroller's computed overflow on every measurement, so a popup that becomes scrollable after the binding measured it still gets a thumb.
- The scroller attribute is set from a ref callback before the popup's first measured frame, and a child-list mutation or resize re-measures it.

### Why the overflow is measured instead of always auto

A popup that scrolls its own box clips anything drawn outside it. Menus whose content fits keep the previous rendering, and only a menu taller than the available height pays for a scroller. Measuring also matches `OverlayScrollbar`, which draws a thumb only on an axis whose computed overflow is `auto` or `scroll`.
