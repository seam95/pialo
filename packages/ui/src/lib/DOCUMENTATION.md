# Hosted surface selection

## Ownership

`runtimeSurface.ts` owns the choice between the mobile and desktop app shells in a hosted browser. It stamps the answer on `window` at boot, and every `isMobileSurfaceRuntime()` caller reads that answer. The Electron shell has a fixed desktop surface and skips the heuristic. The live tablet layout inside the mobile shell belongs to `useTabletLayout` in `device.ts`.

## Invariants

- 同源隧道会话（存在 tunnel-session cookie 且页面为 http/https）下，终端 WebSocket 直接使用 cookie 建连，URL 中不再追加 `pl_url_token`。

- An explicit stamp or `?surface=` override wins over the heuristic, and an override stops the resize watcher.
- Rotating a phone never changes its surface, so it never reloads the document.
- Tablets and fine-pointer touch desktops follow the viewport width: a coarse-pointer tablet is mobile up to 768 CSS px wide, so rotating it can still reload into the other shell.
- 悬停样式跟随 `device.ts` 挂在根节点上的设备类名：`device-desktop` 布局下无论浏览器是否上报 `hover: none`，指针悬停元素都生效悬停样式；手机、平板或无设备类名时仍要求 `@media (hover: hover)`（见 `index.css` 中的 `@custom-variant hover`）。手写 CSS 的 `:hover` 规则保持相同双条件，且不得使用依赖取反的 `not-hover:` 变体。

## Decisions

### Why a phone is recognized by the screen's short side and not by the viewport width

A rotated phone's viewport and `screen.width` both report the long side, so a width check flips during rotation and the resize watcher reloads into the desktop shell. The short side stays the same in both orientations.

### Why the short-side rule stops at 600 CSS px and not at 768

768 would move small tablets to the mobile shell in landscape, where they get the desktop shell today. 600 is the line `useTabletLayout` already uses for tablets, so one constant decides both.

### Why the short-side rule reads only `(pointer: coarse)` and not the wider touch check

`hover: none` and touch points also match touch laptops driven by a mouse. On those the short side would keep the mobile shell at full width, so they stay on the viewport width rule.

### 为什么桌面布局的悬停样式不单依赖 `@media (hover: hover)`

Tailwind 默认将所有 `hover:` 包在 `@media (hover: hover)` 内，而 Windows 触控优先设备上即便用鼠标悬停，Chromium 也会上报 `hover: none`，导致列表行悬停高亮与快捷操作图标不可见（但 tooltip 仍会弹出）。桌面布局下对 `:root.device-desktop` 直接放行 `:hover`，手机与平板继续保留媒体查询限制以防点击后粘滞悬停态。

# On-demand imports

## Ownership

`chunkLoadRecovery.ts` 负责按需导入重试与分包加载失败信号；`usePartLoadFailedNotice` 在桌面与移动界面中将该信号转为带“重新加载”按钮的持久通知；`importWithChunkRecovery` 的调用方自行决定降级视图。

## Invariants

- 除 `views/files/view/LazyFileArtifacts.tsx`（详见 `views/files/DOCUMENTATION.md`）与仅开发态的动效面板外，所有按需视图均经由 `lazyWithChunkRecovery` 加载。
- 动态导入失败时重试一次。重试后仍因缺失分包失败时，绝不自动刷新页面：发出一次通知提示用户保存后手动重新加载，且懒加载视图渲染为空，保留页面其余部分和未保存输入；非分包错误继续抛给最近的错误边界。
- 入口文件（`packages/web/src/main.tsx`、`mobile-main.tsx`）通过 `startApp` 与 `importAtStartup` 启动；若应用尚未挂载就缺失分包，将 `#root` 替换为按当前语言显示的“Pialo 未能加载”与“重新加载”按钮，并仅记录一次错误日志而不产生未捕获拒绝。

## Decisions

### 为什么使用通知而不是自动刷新

服务更新期间久留的标签页会请求旧构建已移除的分包。自动刷新会直接丢弃未发送草稿和尚未自动保存的编辑，而在服务宕机时还会循环刷新。展示带按钮的通知允许用户先保存再主动刷新；懒加载视图返回空组件避免触发顶层错误边界吞掉整个窗口。

# Markdown 纯文本投影

## Ownership

`markdownText.ts` 负责把 Markdown 投影为单行纯文本，用于折叠后的推理摘要（`ReasoningPart.tsx`）。服务端的通知正文由于边界限制不能导入 `packages/ui`，在 `packages/web/server/lib/notifications/plainText.ts` 保留等价副本，并由 `plainText.test.js` 在固定样例与 400 条随机组合上校验双端输出一致。

## Invariants

- 输出为单行且折叠空白，保留行内代码与（`fences: 'keep'` 模式下）围栏代码正文，不保留围栏语言标记。
- 使用按渲染器规则的分隔符栈剥离强调标记，保留词内下划线（`snake_case_name`）、通配符（`**/*.ts`）与算术星号（`2 * 3`）；统一将 `\r\n`/`\r` 规范为 `\n`，并移除嵌套无序列表项前缀。
- `fences: 'drop'` 模式（通知正文）先从整段回复中线性移除围栏代码块，再按 `PLAIN_TEXT_SOURCE_CHARS`（4,000）截断剩余正文，避免长代码块挤占截断窗口导致后续总结句丢失。

# WSLg 拖拽笔事件中继

## Ownership

`penDragRelay.ts` 在每个应用入口（`main.tsx`、`renderMobileApp.tsx`）按窗口安装一次，把 WSLg 在鼠标拖拽期间发出的主笔移动事件（`pen`）转换回对应按下鼠标的 `pointermove`，让各拖拽处理器保持单指针写法。

## Invariants

- 中继仅在桌面 Linux 生效，仅在鼠标按键按下期间拦截主笔（`pointerType === 'pen' && isPrimary`）移动，其他指针事件原样放行。
- 转发的 `pointermove` 沿用按下鼠标的 `pointerId` 与 `buttons`，投递到按下阶段取得该指针捕获的元素；若无捕获元素则投递到笔下方最内层元素。
- 收到无按键的受信任鼠标移动、释放、取消或窗口失焦时立即结束中继，防止遗漏释放后残留拖拽状态。
- 拖拽监听统一使用 `pointermove`，不使用兼容事件 `mousemove`。

## Decisions

### 为何在按下阶段固定接收者并集中于窗口级中继

拖拽处理器的 `pointerdown` 在窗口冒泡阶段前已经执行并完成指针捕获，因此在窗口冒泡监听中记录捕获元素比每次移动时重新查询更可靠；集中于窗口级中继可一次性覆盖所有拖拽手柄、滚动条、行号选区与终端选区。

# Shared library contracts

## Ownership

The library owns shared session metadata readers, runtime transport and credentials, project API clients, file and selection helpers, and device-local coordination. Subfolder documents own their specialized contracts. The Pialo server owns stored project data and execution; the desktop shell owns privileged device operations; sync owns authoritative session and transcript state.

## Invariants

### Session identity and side conversations

- A btw panel belongs to its parent's metadata link and survives reloads. Its inherited-history boundary is located in transcript order by identity because message IDs can roll over or come from different client clocks.
- A btw fork replaces the inherited Pialo namespace so source-owned review and side-conversation links cannot leak into it. Its marker lands before local insertion so it never flashes as an ordinary sidebar session.
- A side question forks the conversation without switching the main chat. Every send carries position-independent boundary instructions so the inherited task stays reference material without discarding earlier side-question turns.
- Promotion carries a revocation notice on every send because persisted boundary parts remain in history and are read again on each turn.
- A mid-turn fork inherits only settled records. The first question receives a fresh server-read text snapshot of the unfinished step so it has current context without unanswered tool calls.
- A forked session's canonical directory is the prompt's directory. Directory-child insertion normalizes Windows paths and remains necessary alongside the global metadata upsert.
- A btw fork without its first question is unusable and is unlinked before deletion. Destruction unlinks first so a failed deletion cannot keep the parent's panel open; rename failure alone does not invalidate the fork.
- Ordinary user forks drop source-owned links and scheduled-run markers, retain content metadata, and pause active goals so two sessions cannot pursue the same goal unattended. File-backed objectives are copied only while the fork still owns the same goal; repair failure leaves the already usable fork intact.
- Work hints and assists describe only the latest idle turn and remain hidden during live work. Revert invalidates the assist, and a later idle timestamp retires stale hints even when a clearing event is missed.
- Stored turn duration applies only to the idle transition it names. Metadata and session-record caches rely on immutable replacement; cached parsed data is shared read-only.
- Display lineage follows same-folder work origins with cycle protection; plain forks remain roots, and display lineage never changes server subsession semantics.
- Session titles belong to the user's explicit choice, independently of a worktree's task name. The server writes the first prompt as an immediate title and starts one model title with that first turn; a manual rename always wins. The client only displays the authoritative title from `session_info_changed`.
- Session pins are scoped by runtime, directory and session. A moved pin keeps its original time; pinning closes work membership without creating work metadata on a session that never had it.
- Session and message links address the same accessible instance and grant no public access. Link parsing stays DOM-free for Markdown workers, and scanning addresses stays linear to avoid backtracking over long text.
- Linked items store display snapshots so issue bodies and state retain their provider's lifetime. Relinking refreshes the snapshot; source-control identity includes the instance, with github.com's legacy bare form preserved.
- Discussions use canonical external-link records and tracker links retain the legacy Linear stored kind so older clients preserve them when rewriting the list. Repository-thread identity deduplicates agent, extension and attached links; a provider URL that disagrees with an attached kind or number is not fetched as that thread.
- Goal objectives live in session-keyed files to keep metadata fanout small. Oversized audit objectives distill to completion criteria or a head-and-tail excerpt because the working agent already receives the full prompt. Goal edits preserve accounting; explicit resume grants a fresh continuation allowance, and pause or removal also stops the current turn.
- Review handoff waits for an idle parent and all live descendants, then reads a completed assistant record after the prompt. An intermediate completed step can contain text without being the final handoff.
- Review sessions inherit the source permission mode, including `ask`, and the project's standing knowledge. They leave response-style entries alone because feedback reaches the user's own session. Model-specific variants require the same model; a reused review session adopts the newly chosen selection before the server takes over.

### Runtime transport and credentials

- Active-server routes use `runtimeFetch`; explicit candidate probes, app-bundled assets, external origins and data/blob reads use `fetchBypassingRuntimeBridge`. Candidate probes keep their supplied URL and credentials even when another runtime or relay is active.
- An HTTP 401 requires a debounced `/auth/session` confirmation before session expiry is announced because provider credentials can fail through the same proxy. Login and pairing refusals are excluded. Live streams wait for restored authentication, and focus revalidation shares one throttle without periodic polling.
- Runtime URL resolution retains the configured subpath and drops saved address query and fragment data. Repeated `URLSearchParams` keys remain repeated; plain-object query values override by key.
- A space directory travels in query or directory headers, including when a caller otherwise names it only in the body. Caller headers remain intact, and the server rejects conflicting directory identities. Header normalization waits until non-Latin-1 values can be encoded; encoded directory hints carry an explicit marker.
- Custom credentials never follow redirects outside their configured address. Relay requests use the same routing and auth as direct requests, while external URLs use the network. Forwarding an existing `Request` preserves stream bodies without reconstructing a request that needs a duplex option.
- In-flight coalescing shares only overlapping allowlisted GETs and returns independent response clones. Its key includes directory headers; streams and requests with signals stay independent so cancellation cannot affect another reader. Entries disappear on settlement, and direct and relay transports share this policy.
- Fetches captured for a retired runtime use their captured transport and never resolve through the active runtime's replacement bridge. Read ownership survives a transport change within one instance, but not an instance switch away and back.
- Runtime keys use normalized bare-origin spelling and cache only against unchanged raw inputs. Disconnected keys own no persisted client state; the uninitialized `url:default` key is transient and is not a connected identity. Relay activation precedes token minting because the mint itself needs the tunnel.
- Electron 预加载注入的只读全局值只描述初始主机；切换运行时会原子更新 URL 令牌签发端点与凭据，刷新共享令牌，并丢弃预加载凭据避免泄漏到新主机。中继隧道尚未就绪时（`isRuntimeRelayPending()`），`runtimeFetch`、`installRuntimeFetchBridge` 与 URL 令牌签发均拒绝向本地 sidecar 发请求；切回 Local 会取消进行中的中继恢复，登录续期在 `isRelayModeActive()` 为真时保留隧道并按 `runtimeKey` 保存主机令牌，绝不覆写 `localClientToken` 或采纳按服务地址广播的本地令牌。本地代理令牌仍绑定到其显式本地 origin。
- URL 认证令牌刷新按需共享单次请求并设置 8 秒超时上限（通过普通 `AbortController` 定时器同时约束凭据读取、直连或 relay fetch 与 JSON 响应体读取，以兼容不支持 `AbortSignal.timeout` 的旧版 WebView）；原子替换旧令牌并用剩余有效期规避客户端与服务端时钟偏移。传入 `AbortSignal` 的调用方在取消时独立退出：仍有其他等待者时共享请求继续运行直至超时或完成，最后一个等待者取消时立即脱离并中止请求且不清除无关本地令牌；过期或已脱离的请求写回或清理令牌前会校验请求代次与中止状态。
- Browser-owned assets cannot attach runtime headers or enter the relay. `withUrlAuth` attaches `pl_url_token` only to URLs whose socket-neutral origin matches the active runtime origins (`apiBaseUrl`, `realtimeBaseUrl`, injected local origin, or current page location), skips opaque origins and missing `window.location`, and leaves protocol-relative or dot-segment-escaped relative URLs untouched. Runtime asset reads bound retained bytes even without a trustworthy content length. Raster images may use blob URLs; SVG uses an opaque-origin data URL because opening a blob SVG could execute with the app's origin beyond the route's CSP.
- Rollback remains assigned to its creating runtime. Disconnected owners retain failed cleanup for their next connection without polling.
- Pairing redeems one one-time secret over the first working transport. Relay trust pins a public P-256 key, retains no private JWK members, preserves endpoint paths, and never persists the one-time infrastructure grant.
- Desktop host probes check an unauthenticated server identity before sending credentials to a learned LAN address because DHCP can assign it to another machine. HTTPS addresses remain unchanged by LAN discovery; empty discovery cannot erase the stored address.
- Relay-capable desktop hosts boot the local UI and race a short direct head start against relay fallback. A late identity-checked direct success changes transport under the same runtime key; an explicit target wins over the default host.
- Relay probes span transient tunnel reconnects within one total deadline and stop on terminal refusal. Successful callers may take ownership of the live tunnel; other results close it. Displayed latency measures a request on the established tunnel, excluding handshake cost.
- Host status outlives the switcher and publishes immutable snapshots. Per-host generations and explicit switch results supersede older probes, each answer publishes independently, and only an authoritative configured-host list removes statuses.
- Local desktop identity comes from the shell's reported server, never the page origin. Relays match by stable runtime key because their virtual API bases share the window origin; unconfigured addresses display only with credential redaction.
- Desktop capabilities depend on trusted local page identity even while a remote API is selected. Mini Chat and notification links preserve the owning instance; queued shell actions are consumed once, and one failure does not block later actions. Pairing changes the default only when none exists.
- Desktop startup waits for a valid native boot outcome, while a usable app shell need not wait for Pi host initialization. A `not-configured` or locally unreachable outcome renders the main app when a local runtime exists, so first launch has no host chooser and remote hosts are managed from the remote instances page. Without a local runtime the same outcomes render local-unavailable recovery, which keeps the remote connection form reachable. Recovery before the local HTTP origin exists requires native restart. Update install failures propagate their actionable cause, and native update completion verifies its target version after reauthentication.
- Theme and splash colors sent to the desktop shell are device state and never enter shared settings.

### Persistence and project APIs

- Server settings adoption waits for Zustand hydration and isolates side-effect failures so one read-only bridge global cannot block store updates. Omitted keys stay unchanged and bootstrap never writes local values back as server defaults.
- Device fields migrate from the server once per runtime and then belong only to local storage. Mid-session save echoes cannot replace this window's workspace or theme choices.
- Auto-save treats adopted server values as its baseline. Last-known server values suppress echo writes, pending intent overlays late reads, and a toggle back cancels its pending write while remaining newer intent for reads already running.
- Settings writes coalesce and flush once at page or desktop app suspension. Lifecycle flush uses authenticated keepalive fetch because ordinary unload fetches are cancelled and beacons cannot carry the bearer header. Failed writes forget optimistic last-known keys so retry remains possible.
- Settings surface selection travels as a query value to avoid a CORS preflight that older servers and packaged cross-origin shells reject. Browser mirrors exclude secrets and computed flags.
- Persisted directories are startup hints. Home resolves authoritatively on each startup; stale navigation probes cannot overwrite newer choices, and auth or transport failure does not prove that a saved directory is gone.
- Project draft keys distinguish drafts in one folder, with a single-consumer takeover of the legacy folder draft. Btw preparation keys stay in memory because the next side question reuses them, and share-link keys never enter draft storage. Content changes notify subscribers so a sidebar row can mark unsent input; the stored text is a device-local hint, never authority over what the composer holds.
- Attachment chips own send membership so deleting and undoing text removes and restores the corresponding file. Extracted document images follow their cited source; restored legacy drafts gain missing chips. Names are unique and bracket-safe, while persisted attachment names identify unavailable files after reload without persisting bytes.
- Project setup merges shared and personal entries with provenance. Settings edits only the selected source; source marks never travel back in writes. Path-derived storage IDs must agree with the server because settings project IDs are not stable file identities.
- Shared-command trust is bound to the exact command hash so changed repository setup asks again. A teardown prompt keeps its place to avoid leaving a stack running; concurrent removals share its answer. Teardown 信任确认归属于发起时的运行时实例：切换实例后无论处于读取配置、排队等待还是等待用户确认阶段都会立即终止，不在新实例弹窗或写入信任记录，新实例的删除会独立发起确认。Cancelled creation creates nothing, while irreversible work may skip shared commands. Unreadable teardown blocks removal, and unattended removal cannot approve untrusted commands.
- Project trust groups pending `.pi` resources, alias skills and MCP servers under the project's real path. A trust write refreshes the summary, and resources stay pending until the user grants trust.
- Authoritative project-setup and search reads throw on failure so callers cannot erase valid data with false empty success; project-setup callers retain their explicit best-effort empty fallback while setup editors use the throwing read.
- Magic prompts use bundled templates for Git actions, plan actions and local slash commands. Rendering replaces missing template variables with empty strings.
- Small-model failures preserve verbatim note text where callers permit fallback. The source conversation's provider wins over the composer pick, short selections avoid unnecessary summarization, and trust failures report folder instructions instead of blaming model configuration.
- Model selection uses catalog IDs because derived models can share a provider API name. Effort has 3 states: a named level, explicit Default, and no choice; explicit Default stops fallback, and even a repeated picker choice supersedes an in-flight send. Missing favorites remain stored because catalogs vary by directory.
- Configured default effort belongs only to its configured model. Model references share the server's provider/model/variant spelling; variant readers preserve variant IDs instead of array indices.
- Voice keys migrate to the server only after a confirmed write and then disappear from browser storage. Environment and notification credentials remain server-side; UI reads expose names or set-state only. Secret answers route to the session's server, and remembered-field reads expose names only.

### Files, Git and interaction

- A registered runtime's omitted Git operation is unsupported; HTTP fallback would call a server it does not run. Successful mutations announce status invalidation once at the owning dispatch or HTTP boundary after payload acceptance, and stale-runtime completions never invalidate the current instance.
- Git batches keep field, runtime and space routing context separate. Cheap checks cannot wait behind expensive status reads, worktree routes retain their space boundary, overflow is chunked, and a switch between admission and flush rejects the batch. Forced reads advance the cache version so older responses cannot refill it.
- Commit and file diffs keep the staged and unstaged request pair distinct.
- Git network operations recover a lost execute response by reading the original operation ID because remote acceptance may already have happened. Preconditions run before planning so an unused plan cannot block the repository.
- Worktree session creation admits one creation at a time and creates the session only after the checkout and bootstrap finish. Cancelling removes the new worktree and its local branch. A project in a repository subfolder keeps that subfolder inside the new checkout.
- Branch auto-rename preserves an issue's identifying prefix and only relinquishes generated suffixes. Nested-repository selection leaves hidden tooling repositories to the picker, chooses deepest containment for files, and avoids scanning the home directory's unrelated checkouts.
- File autosave refuses incomplete loads, binaries and empty drafts over non-empty files to prevent unattended data loss. Explicit save retains the empty-write action; clean saves remain successful no-ops.
- File moves block saves at the old path while in flight and rebase live drafts on commit before tab stores change, preserving unsaved edits without recreating the old file.
- File-open limits apply before whole-file reads to avoid freezing the app. Office and data viewers have distinct budgets, with the smaller mobile budget retained. Binary extensions and decoded-content checks prevent treating unknown binary data as editable UTF-8; SVG remains text.
- Context-file reads permit referenced paths outside the workspace, keep binaries for their dedicated viewer, and avoid conditional empty-body responses. Git path matching preserves checkout subfolder prefixes; the longest exact suffix wins, with the shortest fallback for symlinked paths. Windows drive roots keep their slash because dropping it changes absolute paths into drive-relative ones.
- File freshness comes from a visible-tab poll, and views re-read when the tab regains visibility. Tree refresh derives from existing tool and step signals, including failed tools that may have written; external changes remain outside that signal. Bursts coalesce and runtime changes drop pending hints.
- Background network lanes share one fixed aggregate budget with reserved session-list capacity so slow Git and discovery reads cannot fill the browser pool and block interactive session opening. Retired work resolves as unavailable, never authoritative empty success.
- Project action selections persist per runtime and project because the panel remounts. A deduplicated terminal response belongs to its creating peer, and directory listings use the same normalized keys as every terminal surface.
- Terminal sockets stay open briefly through tab switches to avoid repeated auth, upgrades and replay. Frame decompression preserves arrival order, adjacent output joins before encoding to retain split surrogates, and accepted resizes update retained snapshot geometry. A failed gzip snapshot retries through a fresh attach without compression; pre-open auth failure discards the stale URL token.
- Preview extraction preserves announced paths and offers every announced server because output chunk order cannot decide which app the user meant. Inferred commands require announcements; loose fallback candidates stay local. Portless names replace their underlying loopback port only where those names resolve on the correct machine; server probes remain loopback-only.
- Project-action URL variables distinguish linked worktrees from the primary checkout. An unreadable linked branch fails instead of opening the main app, empty variables remove their separators, and truncated labels use a hash where secure-context crypto exists.
- Code row heights stay on whole pixels across editor and diff views because fractional rows drift under virtualization. Mobile retains its pinned code sizing. Theme-derived agent colors allocate from the complete roster; sparse palettes reuse syntax roles, and legacy migrated `#aaaaaa` means no configured agent color.
- Quote anchors count one joined DOM text stream across mounted message slices and re-find text with surrounding context. Offsets only break ties; ambiguous legacy quotes remain unhighlighted, and partial streams require whatever context they contain. Rendered page bootstraps share anchor context limits and include renderer headers in that stream.
- Code-comment anchors normalize indentation and use neighboring lines to disambiguate repeated code. A patch missing the target lines cannot prove deletion; surviving neighbors determine a stable replacement position.
- Selection overlays use text-node rectangles merged per visual line because block rectangles overlap into dark bands. Native selection clicks and post-long-press clicks cannot activate the underlying row; one press slot survives row re-renders, and nested controls retain their own gestures.
- Editor Escape belongs to the live editor and its overlays, including Vim's mode transitions. The live Vim panel identifies the actual editor configuration. IME composition keeps its native key ownership, and type-to-comment admits a single typed code point without stealing whitespace, shortcuts or editing keys.
- Message entry animation consumes freshness once per detector lifetime so session switches and remounts cannot replay it. Explicit send tracking separates new user intent from asynchronously loaded history.
- Session tab navigation uses only rendered tabs, and closing a tab never deletes its session. The last tab keeps its workspace's draft, moved sessions carry their tab, and initial workspace seeding waits for a complete session list. Completed or removed work navigates away from a directory that may no longer exist.
- Sidebar section claims apply top-down. Project groups own whole projects, an empty filter shows nothing, and unknown chips drop independently. Category chips match any within a category and all populated categories across categories; built-ins absent from saved orders return at their default positions.
- Navigation history stays in memory because it describes this window's route through sessions. Server-provided canonical path aliases retain root identity; home and chats roots are never guessed from client paths.
- Native clipboard and sharing use the shell's platform capabilities because WebViews differ from browsers. Clipboard reads stay inside the user's gesture; base64 conversion is chunked to avoid argument limits, and plain-text message copying omits Markdown flavor.
- 文件图标雪碧图以 `?url` 静态资源打包，在空闲或按需时通过 `readBundledTextAsset`（绕过运行时 fetch 桥）读取文本，仅保留单份内存副本；绘制定义保留在零尺寸隐藏 SVG 中确保 `url(#...)` 生效，符号节点不参与布局；读取失败或返回无符号的回退 HTML 时不缓存空结果，允许后续重试。
- Mobile surface identity stays stable while tablet size class remains live. Desktop shells use primary-pointer touch detection, and keyboard-driven viewport shrink cannot remount the focused tablet layout. Native hardware-keyboard answers win before first render; inference is transient, and refocusing an already visible soft keyboard cannot count as silence.
- Mobile keyboard insets are non-inherited and written only to their readers because root custom-property writes restyle the entire transcript. Newly mounted readers receive active values. Tablet chat insets use a store for the same reason, keeping portaled overlays centered on the chat without a root restyle.
- Keyboard-following elements share the measured critically damped spring. Compositor-eligible transforms use plain-linear keyframe segments because `linear()` easing stays on WebKit's main thread; older engines retain the cubic fallback for properties that require layout.
- Android Back closes the newest overlay before shell surfaces. Focus-owning Base UI popups receive Escape; unfocused sheets register explicitly. Focus changes settle a task later because transitions between fields pass through the body.
- Mobile workspace preferences keep only the built-in tabs in their saved order and add missing ones in default order. A hidden tab opened by an action stays visible only while active, and an all-hidden saved set falls back to all tabs.
- Layout-animation observers wait until the final drawn frame before measuring widths; pinned transcript end remains frame-aligned. Drag holds extend that interval through release, repeated tasks deduplicate, and the root profiling attribute has no CSS selectors because a root selector would restyle the whole document. Slow-start easing keeps a zone's leading column from appearing as a separate first step.
- `noopener` can produce a null window handle after a successful open, so it cannot prove popup failure. Dangerous and internal URL schemes stay excluded from application links; confirmed custom schemes remain separate from native communication handlers.
- Invisible-text detection applies only to whole text parts so zero-width model output disappears without stripping joiners from emoji or Persian words. JSON tree closing-row keys remain separate from node identities, and only expanded containers with children have closing rows.
- Disabled model providers are read from configuration because they disappear from the live catalog. Project legacy theme-key colors keep rendering until the user selects hex; uploaded logos use the server's MIME contract.
- Plan saves serialize per logical document and revision so debounce and close-time flush preserve edit order without duplicate writes. Reopen waits for outstanding writes and resets the watermark; failure permits retry of the same revision without poisoning later writes or blocking another document.
- Native close-tab routing follows the last-used innermost context zone, with covering surfaces taking priority, because the native menu owns the shortcut. Focus capture includes embedded webviews that emit no pointer event or `focusin`; registration itself counts as use until another surface is selected.
- Exported transcripts include conversation roles and user-attached context while excluding server plumbing, so extensions receive the same content as Markdown export. A default effort sentinel is not a user-selected level and stays unnamed.
- Pialo control events identify changed entities and trigger authoritative re-reads instead of copying potentially stale payload data. Connection-ready state replays to late subscribers because the server sends it only once; SSE needs the control stream for app announcements.
- Browser capabilities are declared per connection from the actual host because a browser tab can display a page without Chromium control. Agent-opened files on mobile open only for the session on screen; other requests are announced without changing that session.
- Diagnostic exports retain only fixed classifications and numeric positions; sensitive startup text, raw arguments and full local status remain outside the export. An empty send-failure or turn-error list is meaningful evidence of no recorded failure. Directory routing diagnostics prefer ownership records over store containment because a repository store may also hold its worktrees' sessions.
- Scheduled-task candidate validation uses the scheduler's own membership rule and chunks beyond the route cap so the picker cannot disagree with execution. Optional malformed fields drop independently; the run's directory names its actual chat or project location.
- Snippet naming matches the server's case-insensitive ASCII contract and transliterates non-Latin suggestions to retain a readable name. Names and aliases share a collision domain.
- System font lists retain ordered fallbacks and strip CSS-breaking characters, allowing mixed-script coverage and unavailable local faces without blank text. Variable font ranges preserve intermediate weights.
- The common send guard reports a folder-trust refusal separately from model failure and lets callers suppress only their intended fallback statuses or duplicate notifications. Restart refuses to manage an externally owned host process, and updater classification preserves unknown installer text so actionable failures remain visible.

## Transport decisions

### Why candidate and asset reads bypass the runtime bridge

Pairing and connection checks address a server before selecting it. Routing them through the active runtime could redeem a secret on the wrong server or attach that runtime's credentials. Bundled assets belong to the local UI build, while external and data/blob URLs retain their own destination. `fetchBypassingRuntimeBridge` preserves these requests without active-runtime URL rewriting or auth injection.


### Why the sandbox storage shim is a string

A sandboxed page needs `localStorage`, `sessionStorage` and `document.cookie` before its own scripts run, and the only place that can install them is inside the page. The shim is a self-contained script string injected into the head; it replaces storage only when the origin blocks it and leaves working storage alone.

### Why export fonts get their own deadline

`prepareExportFontCss` waits for the document's font faces and collects only the used `@font-face` rules. The screenshot proceeds with whatever is ready when the deadline passes, so a font CDN that never answers cannot hold the download.
