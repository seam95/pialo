# Server frame

## Ownership

This module owns the frame around the feature runtimes: CLI options and the direct-execution entry, base bootstrap, common request middleware, the status, auth and access routes, static and feature route composition, the startup pipeline, listening and process handlers, and graceful shutdown. `../../runtime.js` composes the server from these pieces (`../../DOCUMENTATION.md`); each feature owns its routes in its own folder.

## Invariants

- `/`、`index.html` 与 `mobile.html` 由内容字节计算强 ETag；`If-None-Match` 只在字节完全一致时返回 304，重新构建后即使大小和 mtime 未变也会返回新内容。

- Private diagnostic exports check the socket peer and reject relayed requests because forwarding headers do not prove that the caller is on this machine. Pairing redemption rate limits also use the socket peer because that endpoint is unauthenticated and forwarding headers can change a bucket.
- Learned server addresses carry the stable signing-key identity so clients can verify an address before sending it a bearer token. Reachable non-loopback browser origins supplement interface discovery because a reverse-proxy domain may be the only usable direct address.
- UI 会话、隧道作用域内的隧道会话以及桌面外壳本地客户端可以管理所有设备；其余客户端 token 仅限操作自身记录。隧道作用域内未携带上述任一凭证的请求按已锁定隧道返回 401。Push registrations are removed before revoked device rows, while their ownership can still be identified; cleanup failure preserves rows for retry. A revocation already persisted remains successful if its later push cleanup fails.
- Sandboxed preview reads rely on path grants, and MCP OAuth callbacks rely on issued state.
- 可视化资产路由（`/api/viz-assets/:version/:asset`）按 `PIALO_DIST_DIR` → `webPackagePaths.dist` 读取 `viz-assets/<version>/`，因此 `--api-only` 与打包态 Electron 使用同一条注册路径；静态路由不参与，因为它只服务 `dist` 根下的页面。
- 可视化解析路由取当前 Pi 宿主的存储（`visualizations()`）。宿主重启或目录迁移会整体替换存储，因此注册期不能缓存实例；宿主尚未就绪时返回 503，而不是用旧宿主的读取器继续回答。
- Shutdown stops event subscribers in the same tick, so a still-active subscriber cannot deliver work into a closing server.

## Decisions

### Why static assets and service workers use different cache lifetimes

Vite asset filenames identify their content, so immutable caching avoids revalidation round trips for lazy chunks over remote connections. Service workers need short-lived responses so clients, including iOS, can discover updates.

### Why isolated exceptions keep serving and not always stop the host

A server embedded in Desktop or launched manually may have no supervisor to restart it after a stray socket exception. It logs isolated exceptions and keeps serving; a sustained exception storm triggers shutdown because continued operation is no longer reliable.

### Why route inputs remain unchecked fields

The core routes forward client and pairing inputs to their owning validators.
The body accessor checks only presence and keeps each field unknown, including
properties inherited from non-null values. URL, header, query, boolean and
error-status checks still establish the specific values used here.

### Why absent passkey handlers still fail

The password-free auth controller has no passkey rename handler. Calling that
route still forwards a TypeError through the existing error path. A null or
undefined configuration-refresh rejection likewise retains its property-access
TypeError after setting status 500.

### Why a missing diagnostic port is omitted

The server port getter returns null before a port is known. The local-file
collector accepts an optional number and selects a web log only for a positive
integer, so omitting the null port preserves its source selection.

### 为什么隧道会话可管理设备但通行密钥与认证重置仍拒绝隧道访问

通过隧道进入的浏览器使用一次性连接链接登录，仅持有隧道会话，无法在隧道作用域内获取 UI 会话。`/api` 网关已向该隧道会话开放完整 API，因此设备管理路由此前单独要求 UI 会话会导致隧道内打开“连接到此服务器”时始终报 401。设备管理路由注册在 `/api` 网关之前，现在在隧道作用域内不接受 UI 会话（避免无密码模式自动签发会话或复用本地 UI Cookie 绕过隧道锁），仅接受客户端 token 或通过 `browser-session-auth.ts` 校验的有效隧道会话；通行密钥和认证重置会改变宿主本地登录方式，因此继续在隧道上返回 403。

## Modules

- `cli-options.ts`: CLI and environment option parsing for server startup.
- `cli-entry-runtime.ts`: direct-execution detection, option parsing and server bootstrap.
- `bootstrap-runtime.ts`: base app route wiring.
- `core-routes.ts`: status, auth, access and settings utility routes.
- `browser-session-auth.ts`: 无 UI 会话或客户端 token 时设备管理路由使用的浏览器会话校验（隧道作用域内校验隧道会话，其余场景校验 UI 会话）。
- `server-utils-runtime.ts`: augmented PATH for spawned Git, terminal, file search and exec commands.
- `static-routes-runtime.ts`: static assets, SPA fallback and manifest route wiring.
- `feature-routes-runtime.ts`: composes the retained Pialo feature routes: settings, themes, project context, session folders/drafts, session archive, Git/FS/environment/terminal-adjacent routes, scheduled-task config, markdown image grants, visualization resolve, visualization shell assets served from the deployed `dist`, Pi images and the global AGENTS.md editor. Git and worktree bootstrap share one durable store.
- `startup-pipeline-runtime.ts`: startup orchestration for terminal, dictation, static routes, the Pi WebSocket and the listener，并向 `server-startup-runtime` 透传 `hasUiPassword`。
- `server-startup-runtime.ts`: listener startup, tunnel startup and process handlers。监听到非回环地址且 `hasUiPassword()` 为 `false` 时记录告警，并在 `pialo:ready` IPC 消息中携带 `unauthenticatedLan: true`，供 CLI 守护进程路径输出告警。
- `shutdown-runtime.ts`: graceful teardown. It stops workspace commands still running, releases the Pi host first, then relays, tunnels, dictation, scheduled-task config and the HTTP listener.

## Public exports (bootstrap-runtime.js)
- `createBootstrapRuntime(dependencies)`: creates runtime for base app route bootstrap and UI auth controller initialization.
- Returned API:
  - `setupBaseRoutes(app, options)`

## Public exports (core-routes.js)
- `registerServerStatusRoutes(app, dependencies)`: registers status/system endpoints:
  - `POST /api/system/shutdown`
  - `GET /api/system/info`: open before login, because the CLI matches `pid` against its pid file to recognise its own server. `port` and `tunnelUrl` are included only for a caller `isRequestAuthorized` accepts.
- `isRequestAuthorized(req, res, { tunnelAuthController, uiAuthController })`: whether a request carries credentials `/api` would accept, without refusing it. Routes open before login use it to leave private details out.
 - `createApiAuthGate({ tunnelAuthController, uiAuthController, remoteClientAuthRuntime })` from `api-auth-gate.js`: the one `/api` gate. It matches exempt paths on the original URL without its query, admits `GET /api/mcp/oauth/<id>/callback` and `GET /api/fs/preview/<grant>/<path>` only without relay provenance, and otherwise applies the tunnel scope or UI/client credential check. `registerAuthAndAccessRoutes` mounts it once for every later `/api` route.
- `registerHealthRoute(app, dependencies)` from `health-route.js`: `GET /health`. A direct loopback request with no forwarding header, no relay provenance and local tunnel scope receives `getHealthSnapshot()`; every other caller receives only status, version, runtime, compatibility and server id.
- `registerFreePortRoute(app, dependencies)` from `free-port-route.js`: `GET /api/system/free-port`. It is registered after the `/api` gate, so an anonymous caller receives 401 and no port is allocated.
- `registerAuthAndAccessRoutes(app, dependencies)`: registers browser auth/session exchange and API access middleware:
   - `GET /auth/session`
   - `POST /auth/session`
   - `GET /auth/passkey/status`
   - `POST /auth/passkey/authenticate/options`
   - `POST /auth/passkey/authenticate/verify`
   - `POST /auth/passkey/register/options`
   - `POST /auth/passkey/register/verify`
   - `GET /api/passkeys`
   - `PATCH /api/passkeys/:id`
   - `DELETE /api/passkeys/:id`
   - `POST /api/auth/reset`
   - `GET /connect`
   - `app.use('/api', ...)` auth/tunnel guard. It exempts only MCP OAuth callbacks and granted HTML preview reads by their exact GET paths. The owning route checks the state or grant.
- `registerSettingsUtilityRoutes(app, dependencies)`: registers small settings utility endpoints:
  - `GET /api/config/themes`
  - `POST /api/config/reload` — asks the runtime to re-read settings and returns `requiresReload: true`. Pi reads model and settings files on demand, so this is a manual recovery path rather than a process restart.
- `registerCommonRequestMiddleware(app, dependencies)`: registers shared request middleware stack before status routes and body parsing:
  - cross-origin, `Origin: null`, and `Sec-Fetch-Site: cross-site` non-safe HTTP write rejection (`403 Cross-origin request denied`) unless allowed by `resolveClientCorsHeaders`, same-origin `Host`/`X-Forwarded-Host`, absent `Origin`, or a valid Bearer token
  - conditional JSON body parser behavior for `/api/*` vs non-API requests
  - URL-encoded parser setup
  - request logging middleware

## Public exports (cli-options.js)
- `parseServeCliOptions(options)`: parses serve CLI flags and environment-derived defaults:
  - Port/host/ui-password
  - Tunnel provider/mode/config/token/hostname
  - Legacy `--tunnel` shorthand normalization

## Public exports (cli-entry-runtime.js)
- `runCliEntryIfMain(dependencies)`: detects direct CLI execution and runs server startup with parsed CLI options.

## Public exports (server-utils-runtime.js)
- `createServerUtilsRuntime(dependencies)`: builds the PATH used for spawned tools from the login-shell snapshot and the user's own PATH order.
- Returned API:
  - `buildAugmentedPath()`

## Public exports (shutdown-runtime.js)
- `createGracefulShutdownRuntime(dependencies)`: creates graceful shutdown runtime for the Pi host and web server teardown sequencing.
- Daemon signals, `POST /api/system/shutdown`, and embedded `stop()` share one shutdown promise. Commands still running through `/api/fs/exec` are killed first; the Pi host shuts down next (WebSocket close, provider-auth cancel, bounded concurrent session shutdown, credential settling, image reset); then the relay reconciliation timer, realtime proxy, relay host, dictation worker and scheduled-task config stop. Each cleanup is best-effort and runs once per shutdown, including after partial startup. A hard kill skips all of this.
- Register TCP connection tracking before the HTTP server starts listening. After stopping owned runtimes and the Pi host, HTTP shutdown closes the listener and all remaining sockets, including WebSocket upgrades and unanswered upgrade requests accepted during cleanup. This prevents client reconnects from holding Desktop open until the HTTP close deadline. Each runtime still owns its protocol cleanup; socket teardown runs afterwards and preserves the existing terminal and process grace periods.
- Returned API:
  - `gracefulShutdown(options?)`
  - `trackServerConnections(server)`: call once before listening; closed sockets leave the tracking set, and the server close event removes the connection listener.

## Public exports (server-startup-runtime.js)
- `createServerStartupRuntime(dependencies)`: creates runtime for server bind/startup tunnel and process handler wiring.
- Returned API:
  - `resolveBindHost(host)`
  - `startListeningAndMaybeTunnel(options)`
  - `attachProcessHandlers(options)`

## Public exports (static-routes-runtime.js)
- `createStaticRoutesRuntime(dependencies)`: creates runtime for static dist resolution and static route registration.
- Returned API:
  - `registerStaticRoutes(app)`

## Public exports (feature-routes-runtime.ts)
- `createFeatureRoutesRuntime(dependencies)`: creates runtime for main feature route registration orchestration.
- Returned API:
  - `registerRoutes(app, routeDependencies)`
  - `hydrateBoundCheckout({ directory, parentDirectory, parentRemoteName })`: resolves the parent repository's current binding authority at call time, then delegates local inspection and any explicit hydration to the runtime's existing Git network-operation service.

## Public exports (startup-pipeline-runtime.js)
- `createStartupPipelineRuntime(dependencies)`: creates runtime for terminal and dictation wiring, Pi WebSocket attachment, static route registration, and the server startup/listen flow.
- Returned API:
  - `run(options)`

The pipeline attaches the Pi WebSocket, registers static routes, binds the
Pialo listener and publishes its active port. The Pi host therefore receives
an authoritative loopback port even when Pialo binds port `0`.
