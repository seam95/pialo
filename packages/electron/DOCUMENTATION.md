# Desktop shell

## Ownership

Electron owns native windows, privileged IPC, desktop host credentials, SSH and tunnel lifecycle, and startup and shutdown of the in-process server. The server hosts the Pi agent runtime. Shared UI and runtime selection belong to `packages/ui`. The server and relay tunnel client belong to `packages/web`. Build and release constraints live in [scripts/DOCUMENTATION.md](scripts/DOCUMENTATION.md). Commands and platform setup live in [README.md](README.md).

## Invariants

### Startup and storage

- `entry.mjs` and `early-startup.mjs` stay small enough to paint the splash before importing the main process and server graph. Electron delays `ready` until the entry graph finishes evaluating. Both bundles share one runtime instance of `early-startup.mjs`, including its window handoff and startup clock.
- Splash readiness has a deadline. A renderer that never becomes ready cannot prevent backend startup. Closing the early window records quit intent so main cannot recreate it during adoption.
- Splash load rejection is harmless when backend resolution navigates the window to the application before the splash finishes loading.
- One launch resolves startup once. Window requests and buffered launch events wait for that resolution because a second server initialization can replace process-global listener state even when binding fails. Port selection precedes server initialization for the same reason. Serverless background launches probe again when a window eventually opens.
- The login-shell environment resolves before the backend is imported or shell-provided flags are read. Finder launches have a minimal PATH. Concurrent callers share the probe, including failure and fallback, so a missing shell is attempted once. Probe output is parsed only after its final marker because shell startup banners can corrupt the first environment entry. Each attempt ends within its deadline, including when a background job from a startup file keeps the shell's output open.
- Desktop-injected server variables are set before importing the server and recorded through `assignInjectedEnv`, so terminal and agent shells can exclude them from startup services. The backend skips a duplicate shell snapshot except on Windows, where its registry-based snapshot contains more than the desktop PATH loader.
- The built-in skills load from a real folder in both modes: packaged builds point `PIALO_BUILTIN_SKILLS_DIR` at `Resources/built-in-skills` (shipped by `extraResources` and staged by `build:web-assets`), while development leaves it unset so the server resolves the source `server/built-in-skills` folder. A packaged app that reads the dev path would find no skill and silently lose the built-in `visualize` contract.
- Settings writes use atomic replacement and main-process read-modify-write operations are serialized across awaits. A rejected mutator leaves the queue usable. Only newly created settings directories receive tightened permissions; existing administrator permissions and ACLs survive.
- Theme intent takes precedence over the last resolved variant. System mode continues following the OS. Desktop-scoped preferences override base preferences, which override legacy settings. Stored splash colours are validated again when read because they enter a trusted page's CSS, including values persisted before validation existed.
- Splash defaults match the web loading page and the native frame uses the opening theme's background, so startup does not flash a different appearance. Persisted nested splash colours retain the legacy flat-key fallback.
- Compile-cache failure cannot prevent startup. Cache pruning is confined to the known userData cache root and proceeds only when Node's active directory is its direct child. The cache environment never leaks into user tools. Cache flushing runs off the startup path because it writes synchronously.

### Settings files

- Windows PATH is read with asynchronous `reg.exe` calls for HKLM and HKCU in parallel, and an aborted startup probe rejects instead of waiting for both reads. The widened libuv thread pool is requested before the main process starts filesystem work.

- The main process and the SSH manager write through `windows-file-replace.mjs`: the temporary file is flushed with `datasync` (or `sync`) before the rename, and transient Windows lock errors are retried. A read that is not a missing file retries a half-written or briefly locked JSON document a few times and then fails, so a failed read cannot become `{}` and overwrite `projects` on the next save. Startup-only reads keep their tolerant fallback.

### Windows and navigation

- 应用窗口启用渲染进程沙箱（`sandbox: true`）、上下文隔离并关闭 Node 集成，使用 CommonJS 预加载脚本（`preload.cjs`）暴露桌面桥接；Electron 沙箱无法加载 ESM 预加载脚本，且该预加载仅依赖沙箱内置提供的 `contextBridge`、`ipcRenderer`、`webUtils` 与 `process.argv/platform/arch`，从而避免在渲染进程中启动完整 Node 运行时。
- Native macOS control positions change together with the shared UI header. The plain hidden titlebar avoids the extra inset of `hiddenInset`; accepting the first mouse event lets a background window's controls work on the first click.
- Revealing a live window preserves its renderer and navigation. macOS app activation precedes window restore/show/focus so the window can come forward from a backgrounded app. Native visibility events remain necessary when background throttling keeps Chromium's Page Visibility state visible.
- Window runtime state and credentials belong to each window. Additional windows receive their own runtime bootstrap.
- Runtime identity reported by the current document wins over a window's creation-time host tag. The tag applies only before the first report; an unresolvable reported key claims no host. Committed navigation away from the app clears the reported identity, because a merely started navigation may still leave the current document in place.
- Session links and notification clicks target one owning-runtime window. Broadcasting navigation changes unrelated windows. Reported live matches take precedence over booting windows. Forwarded notifications use the shell's current host identity and discard nested payload copies that could overwrite that identity during a later normalization pass. 宣布单条回复的通知会将 `messageId` 透传给目标窗口的 `pialo:open-session`，点击后直接定位到该条回复。
- A host id from a deep link is always prefixed with `host:` so it cannot impersonate a URL runtime key. Runtime URL normalization stays aligned with the shared UI. Opaque custom-scheme origins never identify saved HTTP hosts.
- A newly loaded document receives queued session links only once its listener asks for them. Document load alone proves no listener exists; remote documents that never ask use the bounded fallback. Fresh windows receive queued links rather than immediate events.
- Host links open through the host-window route, which supplies runtime state and credentials. A bare Electron window on a host URL cannot authenticate or render desktop chrome correctly. Same-instance session links use the current window; arbitrary app links do not create bare windows.
- Menu shortcuts require one representable accelerator and a modifier for ordinary typing keys. Function keys can stand alone. An explicitly unassigned shortcut disables its menu accelerator.
- Native menu actions take one delivery path: preload already fans IPC events into listeners and DOM events. Customizable renderer-owned bindings show hints without registering a duplicate native accelerator. Session navigation menu items have no extra Alt+arrow binding because those keys belong to other views too.
- Native Copy writes to the focused web contents, including undocked DevTools. The extra app copy event requires exact identity with a live app document. Link-copy handler replacement preserves the dependency's menu item identity and translations, and failures never log clipboard data or raw native errors.
- Linux terminal entries receive a directory through a path field code or a known working-directory option; URI field codes and arbitrary positional arguments cannot safely substitute for those. Inherited cwd covers newly started processes, but single-instance terminals need an explicit directory argument. The generic terminal choice tries the configured default first, while an explicitly chosen app tries its own entry first.
- Terminal discovery inspects forwarded launcher files without executing them. An early nonzero exit advances the launch chain. App matching drops names that normalize to empty strings because every string contains the empty string, and icon lookup prefers hicolor and mid-sized PNGs usable without SVG tooling.
- AppImage launcher integration writes its icon before publishing the desktop entry because GNOME reads the entry immediately. Only app-marked entries are managed; user-hidden entries and third-party integration retain ownership. Installed package entries take precedence over an AppImage user entry, which would otherwise shadow them.
- Hiding during a macOS full-screen transition preserves the latest visibility intent. A queued full-screen exit still completes after an explicit show; restoration waits for that exit. Hide/toggle can restore full screen, while close discards restoration. Early entry remains limited by Electron's lack of a public entry-start signal.
- Minimize remains a normal taskbar or Dock minimize. Close participates in tray background mode. macOS activation restores the last live app window before creating another main window.

### Privilege and host boundaries

- Main enforces per-command local-sender gates even though the desktop IPC bridge and shell identity are exposed to remote app pages. Remote-safe commands carry only their permitted window and host-switching capabilities. Filesystem, process, dialog, clipboard selection, local runtime identity, and tunnel-listener capabilities stay local-only.
- Main and preload agree on the exact local and development HMR origins. Local home paths reveal usernames and are irrelevant to remote workspaces. A remote host switcher may read the local server's origin, but local credentials and machine information remain behind their separate gates.
- Packaged runtime values are returned only to an app window's top frame through checked IPC (`readPackagedWindowRuntimeConfig`), isolated per window without falling back to the main window's `state.clientToken` or `state.requestHeaders`. Only windows using the default runtime can inherit its credentials; explicit or relayed windows receive empty credentials unless explicitly provided. `desktop_set_window_runtime_key` records runtime key and `privateRelay` state via `recordWindowRuntimeKey`, only marking a window as switched when the reported runtime differs from its creation runtime so initial Local reports never break paired-host reload fallback. On reload, `bootRuntimeForWindow` resolves Local, direct host, or relay credentials freshly from storage and local settings without spreading prior remote tokens or headers into Local, and clears credentials if a switched host has been removed. Scheme requests cannot identify the requesting frame, so shared scheme responses contain no credentials. Relative runtime API requests fail closed because the scheme cannot determine the owning window or host.
- Empty startup headers remain unexposed until resolved: contextBridge globals are read-only and would otherwise block the real headers. Boot outcomes stay writable through the main-world initialization script so later host navigation can refresh them. Safe-start state is read synchronously before application scripts restore a crashing layout, and the splash never consumes it.
- Persisted desktop identity deduplicates re-authentication on remote servers. Remote connections use the ordinary desktop client kind; only this machine's embedded server, including its own LAN interfaces on the listening port, receives desktop-local privileges. Display metadata never determines authorization.
- 同一桌面端安装对每台服务端只维护一个客户端令牌，由该安装的全部应用窗口共享。任一窗口解锁并写入新令牌（`desktop_hosts_set` 携带 `renewedClientTokenServer`，见 `client-token-sharing.mjs`）后，主进程会通过 `pialo:client-token-renewed` 将新令牌广播给其他本地应用窗口，各窗口仅在当前连接同一服务端时采纳。未携带该标记的宿主配置写入不会广播令牌，避免把过期令牌覆盖到其他窗口；远程托管页面绝不接收该事件。
- Host storage retains both direct and relay transports so renderer-selected direct addresses remain trusted. Relay public keys are checked at storage time; one-time pairing grants are never persisted. Relay-capable windows bootstrap local UI and let the renderer choose transport, because a failed direct leg does not make the relay unreachable.
- Connect links require explicit consent before storing credentials or changing the destination of API traffic. Confirmed pairing and relay activation run in the main renderer, which owns the E2EE client. The queue hands one-time secrets only to that renderer.
- Remote pages receive saved-host metadata without any host's tokens or authentication headers. Saved-host update commands accept a host id and obtain credentials and destination from storage, so a caller cannot redirect a token. Host URL path prefixes survive authentication requests.
- Returning a remote-served page to Local reloads the Local UI because local CORS and token ownership do not permit that page to switch in place. That navigation is not awaited by the page it replaces.
- A macOS update needs write access to the `.app` bundle itself, not to its parent directory. An app installed in `/Applications` with a read-only `/Applications` still updates without an administrator prompt, and a read-only bundle fails before installation with the bundle path in the error.
- Calendar and Reminders usage strings and the calendar entitlement ship with the app because terminal commands and agents may call those apps; without them macOS denies the request with no prompt. 同样，macOS 打包配置启用了摄像头权限声明（`com.apple.security.device.camera` 与 `NSCameraUsageDescription`），确保终端和 agent 执行的命令可以触发系统授权弹窗，同时主进程在 `app-permissions.mjs` 中对默认 session 拒绝应用窗口自身的摄像头请求（保留麦克风供语音输入使用）。
- Windows folder open and file reveal pass the target through `PIALO_OPEN_TARGET` to PowerShell instead of building a single-quoted command string, so a curly quote or command text in a folder name cannot truncate or extend the command.
- External URL validation in main restricts automatic navigation, redirects and popups through `window-navigation-guards.mjs` to `http:` and `https:` only; confirmed application links via `desktop_open_external_url` and `external-url-policy.mjs` allow `http:`, `https:`, safe `mailto:` (RFC 6068 query fields only) and non-excluded confirmed schemes before the OS protocol handler runs, refusing failed opens without opening a browser window.
- HTML previews run in opaque-origin frames. Main confines preview navigation to its grant. Only an empty direct child of the app qualifies for initial preview or PDF loading.
- Packaged extension hooks redirect only whitelisted host packages, and only for files under the agent's `extensions` directory or a trusted project `.pi/extensions` directory. The hook never loads a file. Pi has already decided to evaluate the importing module.
- Every redirected import points at the host's resolved `app.asar` URL. A second physical copy of Pi or TypeBox would create a second module instance and break `defineTool` and schema identity.
- `@earendil-works/pi-ai` and `pi-ai/compat` keep Pi's extension-view URL, which adds TypeBox's `Type` for extensions written against the earlier exports.

### Renderer diagnostics

- The main process starts Electron's crash reporter after it wins the single-instance lock, with uploads disabled and compression on. A second instance that loses the lock starts no reporter. `child-process-gone` records the process type, reason, exit code and service name when the exit is not clean, and a renderer that crashes past the recovery policy is logged once as not restored with the same fields.
- Device switches live in `<userData>/renderer-diagnostics.json`, never in `settings.json`, so the server's `PUT /api/config/settings` cannot change them. Missing, unreadable or non-boolean values mean off. Automatic heap snapshots need continuous diagnostics on, and a failed write keeps the last valid settings.
- Capture eligibility is decided in main from the window's connection record: the local embedded server only, in the top frame of an app document. A direct, SSH or relay target, an unknown target, a subframe or a remote document never qualifies, whatever the page URL or a renderer-reported runtime key says.
- A renderer process that showed a remote target cannot produce a full heap snapshot until a later local process is confirmed. Eligibility is tied to `webContents.id`, the OS pid, its creation time and the document generation.
- `switchRuntimeEndpoint()` revokes through synchronous IPC before it changes the endpoint. Main navigation, process exit and window close revoke the same way, and revocation invalidates in-flight captures before the next target loads.
- `RENDERER_DIAGNOSTICS_ENABLED` in `renderer-diagnostics-host.mjs` turns the feature off for the whole process: the watchdog never starts, heap snapshots return `disabled`, and the diagnostics folder does not open, whatever the stored device switches say. The UI holds the matching switch in `packages/ui/src/lib/diagnostics/feature.ts`; both change together.
- Continuous diagnostics samples `app.getAppMetrics()` every 3 seconds and records only the main process, the GPU process and renderer processes that hold a current capture grant. The log keeps two 5 MiB files, drops new periodic metrics while 256 KiB is queued, and records the dropped count once writing recovers.
- Heartbeats arrive every 2 seconds from the local document. A visible handshaken renderer that is silent for 8 seconds records one stall and may request a platform sample; a hidden one records background state instead. Navigation, process loss, sleep, resume and a hidden then visible window all clear the old heartbeat before stall inference resumes.
- 诊断开启时，本地页面的心跳会提前连接调试器，因为卡死后启用调试器可能无法完成。卡死采样先记录打包脚本的调用栈，再恢复页面并采集系统样本。调用栈只写入现有诊断日志，包含打包文件名和行列号，不包含函数名、变量、参数或其他脚本的地址。若调试器已被占用或两秒内未完成，跳过调用栈，系统采样仍照常执行。堆快照、授权撤销或关闭诊断时释放调试器。
- One capture runs at a time. A heap snapshot may hold at most 1 GiB and two completed files remain; a system sample may hold 8 MiB and three remain; all managed dumps stay under 2 GiB beside a 64 MiB free-space reserve. Data is written to an exclusive `.partial` file and renamed only after the stream finishes with a still-current grant. A queue above 4 MiB, a timeout, a size limit or a revocation ends the capture and removes its partial file.
- A manual heap snapshot needs only current window eligibility and works with continuous diagnostics off. Automatic snapshots additionally need the setting, three consecutive heartbeats at or above 512 MiB, a latest heartbeat under 4 seconds old, and a free 15-minute global cooldown; the same process must fall below the threshold before it can trigger again.
- macOS system sampling runs `/usr/bin/sample <pid> 2 -file /dev/stdout`, times out after 10 seconds, keeps 3 minutes between samples for one process, and preempts an in-flight heap snapshot. Other platforms report unsupported.

### Shutdown, updates, and SSH

- Every exit path flushes renderer caches, session cookies, and Chromium storage before `app.exit()`, which skips unload handlers. Signals use the same backend teardown as confirmed quit so managed children are not orphaned.
- The in-process server gets its bounded stop before Electron exits. It owns terminals, Pi sessions, and other services. Update installation bounds all cleanup, including SSH, while preserving the backend's own grace period.
- One pending update installation owns exit until handoff or failure. Duplicate restart clicks join it. Quit/install flags are set only after backend shutdown succeeds, so closing a window cannot bypass unfinished installation. The IPC result remains pending until quit or an installer error; failure after shutdown relaunches the current version because the embedded server cannot restart in place.
- The installer error grace period starts after cleanup. Linux package installation detaches the updater error listener because an unrelated check failure during an administrator prompt must not relaunch beneath the running install. Ordinary relaunch defers until its IPC reply can flush; the dev launcher owns dev relaunches and keeps HMR alive.
- 桌面端默认以 `seam95/pialo` 的公开 GitHub Releases 作为更新源，支持 `PIALO_RELEASE_REPO` 切换仓库、`PIALO_UPDATER_URL` 切换自定义静态源以及 `PIALO_DISABLE_UPDATER=1` 显式关闭。显式传入非法 `PIALO_UPDATER_URL` 或 `PIALO_RELEASE_REPO` 时保持禁用，不静默回退到默认仓库；E2E 构建下 `PIALO_E2E=1` 且 loopback 地址非法时同样不回退到 GitHub。
- macOS 打包副本会在主进程检查自身代码签名类型。若处于临时签名（ad-hoc）或未签名状态，检查更新仍会返回新版本、更新说明与 GitHub Release 链接，但附带 `installBlocked: 'manual-install'`，并在主进程下载入口与嵌入式服务端安装路由同时拒绝执行 Squirrel.Mac 原地替换，避免下载完成后在重启阶段失败。
- `GitHubProvider` 在 `fullChangelog` 下返回多版本更新说明数组及 Atom HTML 片段，主进程经 `formatDesktopReleaseNotes` 归一化为 Markdown 文本后再回退到仓库 changelog。
- Checks preserve downloaded state for the same version and preserve pending state on feed failure. Only authoritative no-update clears it. The pending record is assigned before fetching notes because download completion can arrive during that await. Cached download completion is authoritative even without an event; an older download never marks a newer record ready.
- Channel switches wait for the entire prior check, including GitHub fallback, before changing the shared feed. A mirror failure backs off for subsequent checks and downloads, and each running check keeps its own source identity. A missing Stable mirror feed is failure; an unpublished platform feed with no pending package remains no-update.
- Canary defaults to its own feed unless the user chooses another channel. Stable after Canary permits the explicit downgrade, including package-manager downgrade flags; release builds do not downgrade. Changing channel discards the other channel's pending record.
- SSH setup searches home-installed tools and nvm explicitly because login shells omit interactive PATH setup. Installs use a user-owned prefix to avoid root-owned global directories. Existing Pialo installs are selected by version because an older PATH entry can shadow a fresh user-prefix install; nvm npm needs its sibling Node on PATH.
- SSH commands that do not consume stdin close it because Windows ssh.exe can hang with an open pipe. Askpass delegates prompts it cannot show to the user's configured helper. Raw SSH history stays in main and is classified before IPC; password-bearing probes are never logged because the remote shell can echo them.
- The remote CLI registry is authoritative for running servers. Registry failure is not an empty result. Reuse requires the intended password policy, version, and bind address; public system information alone proves no authentication. A responding server with another password remains untouched. Only CLI-owned daemons may be replaced, and an adopted daemon follows the instance's keep-running policy.
- Network-published SSH servers require a password. Bind changes are checked in both directions so disabling publication cannot leave an old all-interface daemon running. A pinned port must be freed before replacement; unregistered pinned-port servers still receive the reuse probe. Daemon stop uses CLI lifecycle ownership because the HTTP shutdown endpoint requires UI authentication.
- Default SSH startup opens its tunnel before probing the host entry, with a deadline and teardown on failure. A timed-out attempt is disconnected so it cannot later appear connected after Local fallback.
- A reachable local SSH tunnel is sufficient evidence of liveness when no tracked forwarding process exists. ControlMaster probing is necessary only when that tunnel is unreachable.
- Diagnostics persist the embedded server's console output through electron-log. Startup target diagnostics log origins only because paths and queries can contain credentials.
- Renderer recovery counts crashes in a row, drops the saved layout on its safe-start reload, and eventually stops reloading. A short per-minute reload budget can reset between repeated layout-induced crashes and loop indefinitely; settings and the active chat remain intact.
- Packaged HTML bypasses cache because it names versioned assets; otherwise a newly installed app can keep loading the previous UI. HMR startup clears HTTP cache because regenerated dependency filenames can change under the same immutable cache key. V8 bytecode caching remains independent of that HTTP cache.
- The main process sets `--no-sparkplug` and starts the idle heap trim before the server graph loads, and the renderer's default `js-flags` carry both the 4 MB semi-space cap and the 50% heap growth cap. A command-line `--js-flags` replaces the renderer default; the main process reads V8 flags only from its real command line.
- The idle trim never exposes a global `gc`. It absorbs undelivered GC records before deciding, and remembers the slack a trim could not return so it does not repeat against memory V8 keeps.
- Unpackaged Dock branch badges take precedence over unread counts so worktree copies remain distinguishable. The window's development tape ignores pointer input and is reapplied on document readiness because inserted CSS lasts only until reload.
- Windows 下防休眠通过 `windows-stay-awake.mjs` 启动隐藏 PowerShell 辅助进程调用 `SetThreadExecutionState(0x80000001)`（`ES_CONTINUOUS | ES_SYSTEM_REQUIRED`）阻止空闲休眠，避免 Electron `prevent-app-suspension` 仅阻止应用挂起却仍允许系统进入睡眠；停止保活或进程退出时终止辅助进程。
- SSH 连接生命周期由 `ssh-connect-attempts.mjs` 的 `SshConnectAttempts` 与 `AbortController` 托管：`disconnect` 或 `shutdownAll` 会中止等待中的延迟、本地转发健康探活与连接流程，并避免被取消的连接触发失败状态覆盖或误重启。
- macOS 红绿灯按钮位置计算与刷新提取至 `macos-titlebar.mjs` 与 `window-traffic-lights.mjs`；缩放标题栏时按实际标题栏高度居中，离开全屏或主框架导航后重新应用并清理缓存高度。

### Why the desktop server environment lives in its own module

`main.mjs` is the Electron entry and already past the repository's file-size ratchet, while the environment the in-process server receives is a pure mapping from launch options to variables. Keeping it in `desktop-server-env.mjs` makes that mapping testable without booting Electron: the packaged-only `PIALO_BUILTIN_SKILLS_DIR` and the dev-mode default are asserted by unit tests instead of by reading `main.mjs`. The alternative, leaving the mapping inline and testing through a packaged run, needs a full build for every change to one variable.

In development the variable stays unset on purpose. The server then resolves the built-in skills from the checkout (`packages/web/server/built-in-skills`), so edits show up without rebuilding, while a packaged app points at `Resources/built-in-skills` copied there by `extraResources`.

## Decisions

### 为何一次解锁共享令牌到全部窗口而非每窗口独立令牌

每台服务端按桌面端安装维度去重并只保留一条客户端记录，这样设备列表只显示一台电脑且吊销后可一次性登出该设备的所有窗口。若一个窗口解锁后只更新自身令牌，其他窗口持有的旧令牌会立即失效并互锁。由主进程把续期后的令牌广播给同服务端的其他应用窗口，即可一次解锁全部窗口，且无需在令牌失效时回退到 Cookie（回退 Cookie 会让已吊销设备继续生效）。

### Why asynchronous discovery and not synchronous subprocess scans

Installed-app discovery shares in-flight scans and awaits bounded subprocess lookups. Synchronous candidate-by-candidate lookups freeze the main event loop, and an unbounded lookup can keep every later scan waiting until restart; discovery cache versions change when result shape or matching semantics change.

### Why Otty opens through its own CLI and not `open -a`

Otty registers no folder document type, so Launch Services has nothing to hand a project directory to and `open -a Otty <dir>` would land on the app without opening the project. `otty-cli open <dir>` inside its bundle is the documented way in, so the macOS spec builder looks for that binary under each `/Applications` root and uses it, falling back to `open -a` when a build stops shipping it. The lookup is synchronous and bounded to those four directories because the spec builder runs per open and cannot await; a bundle somewhere else still falls back rather than failing the open.

### Why the macOS launch rules live beside the other platforms

`macos-app-discovery.mjs` holds what `main.mjs` used to inline: the JetBrains and CLI tables, the terminal set, and the two spec builders. The Linux and Windows counterparts were already modules with tests, and the macOS rules could only be checked by launching the app. Moving them made each platform's candidate chain testable the same way, with no behaviour change; `main.mjs` keeps only the spawn chain that runs them.

### Why a small renderer young generation

Streaming turns create short-lived objects, and macOS compression keeps the renderer's peak footprint charged after V8 returns memory. The 4 MB semi-space cap reduces that retained footprint; an explicit command-line V8 configuration still wins for measurement.

### Why the renderer heap grows by 50 percent and not 100

V8 lets the old generation grow to about 2.3 times its last surviving size before marking again, so a turn on a 95 MB live heap leaves 225 to 240 MB of garbage to return, and macOS charges the pages that were compressed before the next collection. 50 caps the turn peak near 140 MB with no measurable renderer CPU cost; 25 costs about 17% more renderer CPU and `--memory-saver-mode` doubles it while peaking near 175 MB. A command-line `--js-flags` still replaces the default for measurement.

### Why the main process runs without Sparkplug

The main process hosts the server and spends its time waiting on file and socket I/O, so baseline-compiled code is a cost without a payoff: Sparkplug's machine code was about half of the main process's code space. `entry.mjs` sets `--no-sparkplug` with `v8.setFlagsFromString` before `main.mjs` loads its graph; V8 reads the flag each time it compiles a function, so the runtime setting covers every module after it. A command-line `--js-flags` still replaces the renderer default.

### Why the main bundle is external to zod and rewritten as one-byte source

`scripts/bundle-main.mjs` bundles the main process with `@pialo/web` and `zod`
external. `zod` is a declared dependency of this package, and the server loads
its own copy at runtime; inlining a second copy into the bundle put two module
graphs and two sets of compiled schema code in the main process. After the
bundle writes `dist-bundle/{entry,main,early-startup,service}.mjs` and `dist-bundle/server-build.json`, it runs the web
package's `scripts/one-byte-source.mjs` over each output. V8 keeps a script's
source for the process lifetime and holds the whole file as UTF-16 once one
character is above U+00FF, which the main bundle reaches through translated
menu text and log messages. The Nix build links `packages/web/scripts` beside
the runtime tree for that step and removes the link after bundling.

### Why the main process trims its heap when it goes quiet

Startup allocates in a burst that ends about 3 s in, and V8's memory reducer waits about 30 s before releasing it. On a machine that swaps, macOS compresses those pages first, and they stay charged to the process after V8 frees them. `idle-heap-trim.mjs` trims once GC has been quiet for 3 s, the collectable slack exceeds 16 MB, and 30 s have passed since the last trim. It takes `gc` from a throwaway `vm` context with `--expose-gc` turned on and off around it, so no global `gc` reaches the main context. The slack left after a trim is remembered as an unreturned baseline, so the timer does not spin every 30 s against memory V8 cannot give back.

### 菜单栏图标为什么保持静态

macOS 启动时创建菜单栏项目，供用户查看会话活动和打开应用。旧版本保存的关闭值在启动时忽略。

持续更换图标会占用 Electron 主进程和 WindowServer 的 CPU。顶栏图标仅随未读状态切换，运行和重试状态显示在菜单和提示文字中。macOS 通过模板图标应用系统颜色。Linux 托盘图标限制在面板尺寸内，避免 StatusNotifier 丢弃过大的图标。

### Why native menu refresh follows content signatures

Tray live state belongs to the renderer and the native controller owns presentation. A signature of menu-affecting data avoids rebuilding native menus for unchanged snapshots without serializing images or handlers; native menu lifecycle events also cover keyboard opening for quota refresh.

### Why the desktop shell ships no agent runtime

The Pialo server hosts the Pi agent runtime in its own process. Desktop starts and stops that server and stages no agent executable. A bundled runtime would duplicate what the web package owns and add a second version to verify on every platform.

### Why renderer diagnostics settings are a device file and not shared settings

The switches authorize raw heap snapshots and macOS system samples on this machine, so they must not travel with a server profile or be writable through `/api/config/settings`. A separate `renderer-diagnostics.json` under userData, written with the same atomic replacement as `settings.json`, keeps the authorization local and leaves the shared registry and server whitelist unchanged. The cost is a second settings surface owned by the desktop shell.

### Why capture eligibility is re-resolved at request time and not trusted from a page

A packaged window keeps the `pialo-ui://app` document while it talks to a remote server, and a renderer can report any runtime key. Neither says which machine the captured memory belongs to. Main therefore resolves the target from its own host records at request time and checks the frame and process, and a renderer that ever showed remote content stays barred from raw snapshots until a new local process confirms the document.

### Why one capture runs at a time

A heap snapshot and a system sample both read a live renderer and both write large files. Running them together would multiply the stop-the-world pause and compete for the same disk budget. The single slot makes the busy answer explicit and lets a stall sample cancel the heap snapshot before it starts. The cost is that a manual snapshot during a platform sample reports busy.

### 为什么调试器在心跳时提前连接而不是等卡死后

渲染进程卡死后，主进程再发起 `Debugger.attach` 可能一直等不到响应，调用栈就永远拿不到。诊断开启时，本地页面的心跳先连接调试器并启用 `Debugger`：卡死采样只需要 `Debugger.pause`，暂停由浏览器进程直接中断渲染进程。代价是调试器在诊断期间保持连接，因此堆快照、DevTools 打开、导航、进程退出、授权撤销和关闭诊断都会释放它，避免与用户自己的调试会话或后续捕获冲突。调用栈只保留打包脚本的文件名和行列号，因为函数名、参数和局部变量会把对话内容带进诊断日志。

### Why dumps publish from a partial file and re-check the grant after renaming

The final name is the promise that the file is complete and belongs to this machine. A slow disk, a timeout, a navigation or a renderer switch can end the capture while chunks are still arriving. Writing to `.partial` keeps incomplete data out of the directory, and checking the grant before the rename and again after it lets a revocation during the rename remove the final file rather than leave a snapshot of a former target.

### Why automatic heap snapshots wait for three high heartbeats

A single high reading follows a garbage-heavy reply and would snapshot healthy windows. Three consecutive readings at or above 512 MiB, each within 4 seconds of the decision, describe a sustained heap, and the 15-minute cooldown bounds the cost of a wrong call. The threshold is a first-round value to calibrate against the idle, streaming and session-switch runs.

### 为什么登录 Shell 探测在进程退出时结束而不是等待 stdout 关闭

用户登录脚本里留下的后台任务（例如 `sleep 600 &`、端口转发或文件监听）会继承探测进程的 stdout 并在 Shell 退出后保持管道打开，只等 `close` 事件会让启动和退出一直卡在共享探测上。探测命令现在在 `env -0` 后输出结束标记，只要 Shell 正常退出且缓冲区收到结束标记就立刻结束；如果 Shell 退出时未输出结束标记，由探测自身超时收尾，确认退出时立即终止。结束后继续读取并丢弃后台任务的后续输出且取消对事件循环的引用，避免关闭读端导致持续打印日志的后台任务收到 SIGPIPE 退出。超时与退出路径统一发送 SIGKILL，因为交互式 Shell 会忽略 SIGTERM。

### 为什么默认直连 GitHub Releases 且在临时签名 macOS 上禁止原地替换

相比要求运维或用户手动配置 `PIALO_UPDATER_URL`，默认指向公开仓库 `seam95/pialo` 的 GitHub Releases 可以让直接分发的安装包开箱具备自动检查与更新能力，同时保留环境变量覆盖以支持日后切到对象存储。Squirrel.Mac 会在替换应用时校验新旧副本的代码签名身份一致性，拒绝临时签名或未签名的 macOS 副本；与其让用户下完整个更新包后再在重启阶段撞到底层签名拒绝，不如在检查阶段识别临时签名并直接通过 `installBlocked: 'manual-install'` 引导从 GitHub Releases 下载替换。

### Why packaged extension imports resolve through the archive URLs

Extensions run inside the app and may call native `import()` or `createRequire()`. Mapping the whitelisted names to the host's `app.asar` URL keeps one Pi and one TypeBox instance. The hook checks the current Pi agent directory and the saved Pi resource trust grant for project extensions at resolution time.

### 为什么桌面更新采用旁路解压与原子替换

- Windows NSIS（`installer-swap.nsh`、`installer-swap-templates.nsh`、`installer-user-folder.nsh`）：替代默认「先卸载旧版再解压新版」的流程，改为同盘 `.update-new` 旁路解压、校验体积并刷盘后通过 NTFS 事务一次性替换（非事务卷采用带 `RunOnce` 中断恢复的可回滚重命名），避免更新中断导致应用丢失；同时替换 `setInstallModePerUser` 规避首次安装缓冲区越界崩溃。
- Linux AppImage（`appimage-install.mjs`、`linux-relaunch.mjs`）：校验下载文件 `sha512` 并刷盘后直接原子 `rename` 覆盖原启动路径（跨文件系统时先复制至同目录临时文件再 `rename`）；重启时直接使用 `env.APPIMAGE`，避免 `app.relaunch()` 指向已卸载挂载点内的二进制。
- `electron-updater` 升级至 `^6.8.12`，避免多段增量更新下载中断时抛出未捕获错误弹窗，自动回退完整下载。

### 为什么独立后台服务默认关闭常驻且打包单独输出 `service.mjs`

- 打包版非 AppImage 默认通过 `server-service/service.mjs` 独立子进程托管 `@pialo/web` 与 Pi 运行时，使桌面壳重启或窗口退出不会强制连带结束服务端；`dist-bundle/server-build.json` 记录 `@pialo/web`、`@pialo/contracts` 与锁文件摘要，避免升级桌面端后误附着旧版本服务。
- `desktopKeepServerRunning` 默认保持 `false`，延续用户关闭/退出即停服的既有心智；用户可在「设置 -> 常规 -> 桌面应用」显式开启常驻后台。设置里只保留常驻开关，重启后台服务是「帮助」菜单中的维护操作，完全退出入口留在应用菜单与系统托盘。开启常驻后应用菜单与系统托盘同步拆分并本地化「退出界面（保持服务运行）」与「完全退出（含后台服务）」，切换开关或界面语言时托盘即时刷新。
- `desktop_server_*` IPC 命令仅对本地桌面页面开放，绝不加入 `COMMANDS_SAFE_FOR_REMOTE`；`mintOutsideFileGrant` 优先经控制通道转发至当前后台服务子进程签发，确保授权缓存与 HTTP 服务端进程一致。

### 为什么后台自动下载默认开启且在常驻忙碌时延后安装

- `auto-update.mjs` 默认在打包版且支持原地更新（非 Linux `.deb`/`.rpm`、macOS 位于 `/Applications` 且代码签名支持原地替换）时后台静默下载新版本（可通过 `desktopAutoUpdateEnabled` 关闭），并通过 `update-transfer.mjs` 向全部应用窗口广播 `pialo:update-transfer` 与 `pialo:update-downloaded`。
- 退出时 `planQuitUpdate` 决定安装策略：关闭常驻后台时直接停止服务并安装；开启常驻后台时仅当 `getUpdateIdleStatus()` 明确返回 `idle` 才停服安装，忙碌、超时或不可达一律返回 `defer` 并写入 `<userData>/deferred-update`，避免打断在跑回合、后台命令、定时任务或远程中继。
- `createSystemShutdownTracker` 监听 Windows `query-session-end`/`session-end` 与 macOS/Linux `powerMonitor` `shutdown`，在系统关机或注销期间抑制安装器拉起；`tryInstallUpdateOnQuit` 启动后设置 5 秒兜底计时器，若安装器未接管退出则记录日志并正常退出主进程。
- `idle-update.mjs` 提供的空闲更新队列在挂起/恢复时重置倒计时，在目标版本变化、切换更新通道、关闭自动更新、关闭常驻后台或主进程退出时取消并清理 `<userData>/deferred-update`；存在任何可见窗口时 `readIdle` 返回忙碌，避免前台无提示自动重启。

### 为什么原生透明窗口仅对桌面外壳启用且复用 Electron 内置材质

- `desktopWindowTransparency` 默认开启（macOS 使用 `vibrancy: 'sidebar'` 与 `visualEffectState: 'active'`，Windows 11 22H2+ 使用 `backgroundMaterial: 'acrylic'`），窗口创建与实时切换均把透明区域留给外壳，内嵌工作区面板与聊天正文维持实心画布；Linux、旧版 Windows、Web 与移动端保持实心外壳且隐藏开关。
- 复用 Electron 内置材质而非引入额外原生编译模块，打包链路零额外编译风险，同时通过 `desktop_set_window_transparency`（仅本地桌面页可用）统一持久化并在所有存活窗口间同步切换；关闭时恢复当前主题的不透明背景色，避免残留透明底。
