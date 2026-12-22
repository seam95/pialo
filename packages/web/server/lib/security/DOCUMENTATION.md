# Request security

## Ownership

This module owns bind-address helpers and browser-origin decisions shared by
HTTP and WebSocket consumers. `visualize-policy.ts` owns the visualization
network policy and the process-local plugin switch every admission path reads. `ws-upgrade-auth.ts` owns the upgrade-time scope
matrix reused by Pi, dictation, and the realtime proxy, and
`tunnel-socket-lifetime.ts` binds accepted tunnel-scoped WebSocket connections
across `/api/terminal/ws`, `/api/pi/ws`, and `/api/dictation/ws` to their
tunnel session lifetime using the upgrade-time authorized scope so stopping or
expiring the tunnel closes active sockets even across async origin checks.
`../ui-auth` owns credentials and session cookies; `../enterprise-mode.js` owns
administrator policy.

## Invariants

- Without a UI password the server answers only a `Host` that no public DNS
  zone can hand out: an IP address, a single-label name, a name under
  `.localhost`, `.local`, `.internal`, `.home.arpa` or `.lan`, the hostname
  of `PIALO_LAN_URL`, or the hostname of the active managed tunnel while one
  is running (`host-guard.js`). Anything else gets 403, for HTTP requests and
  WebSocket upgrades alike. A request without `Host` passes: browsers always
  send one. With a password the check is off and sign-in decides.
- `Origin: null` is refused even without a UI password. Sandboxed untrusted
  previews and extension frames produce it, and no Pialo client needs it.
- Passwordless sockets still validate a supplied browser origin. A browser
  supplies Origin and can send ambient cookies; a non-browser client can omit
  it, so omission and an untrusted browser origin have different meanings.
- Only development servers trust arbitrary loopback UI ports. Released servers
  cannot let another local dev server or preview act with the user's cookie.
- Packaged origins include desktop, iOS `capacitor://localhost` and Android
  `https://localhost`. Omitting one breaks that client's socket upgrades while
  its SSE traffic can continue.
- Session identity uses the same host-port cookie resolver as issuance and
  validation. Extracted notification identity is not a CSRF token.
- Frame ancestors contain the app and packaged shells plus development origins
  only in development. Configured additions must be plain origins or the
  explicit wildcard; untrusted documents supply their own response policy.
- `PIALO_LAN_URL` is an HTTP(S) origin override for hosts whose reachable
  LAN address is invisible inside a container. An invalid value is ignored.
- Bind helpers receive strings already resolved by server startup or the CLI.
  HTTP headers and the stored `publicOrigin` retain string validation at use.
- Origin decisions always return a promise, including packaged-origin and
  header-only branches. `pialo/origin-check-awaited` rejects an unawaited
  call, because a truthy Promise would let an untrusted origin pass.
- Rate-limit keys start from the real connection peer. `x-forwarded-for` is
  consulted only when `PIALO_TRUSTED_PROXY_HOPS` is set and the peer is a
  loopback or private proxy, moving from the right. A request proven to come
  through the relay shares one bucket regardless of its forwarded chain.
- CORS preflight and browser-write checks share `PACKAGED_CLIENT_CORS_ORIGINS` (`pialo-ui://app`, `capacitor://localhost`, `https://localhost`) and, in development, loopback UI origins. The desktop origin echoes request headers
  that pass the RFC 9110 token rule and refuses `*`; every other allowed origin
  receives the fixed app header list. `Vary` always names both `Origin` and
  `Access-Control-Request-Headers`.
- Forwarded-host and host arrays use their first entry. Empty arrays still fail
  instead of becoming an absent header. Malformed cookie escapes return their
  raw value.
- A failed settings read preserves request-derived origins. Upgrade rejection
  still destroys the socket after a failed write and ignores destruction errors.
- WebSocket upgrades use one scope order everywhere: reject opaque Origin; on a
  tunnel or unknown-public host require a tunnel session then check Origin; on
  a local host with a UI password require the UI session then check Origin; a
  passwordless local host checks the socket Origin rule. Relay upgrades stay on
  the loopback path with the tunnel's existing encryption boundary.
- A successful upgrade reports whether the connection is interactive: a
  tunnel session, a UI session (a relayed upgrade shows its client
  credential instead), or on a passwordless local host a supplied browser
  Origin. A non-browser client
  that omits Origin there is not interactive. The Pi gateway forwards the
  flag on every request envelope, and deleting a session with its
  subsessions requires it.

- `getVisualizeNetworkPolicy` reports `offlineOnly` from
  `PIALO_VISUALIZE_OFFLINE_ONLY` or the `visualizeOfflineOnly` setting, and
  reports `locked: true` with `lockReason: 'env'` only when the environment
  variable set it. Both runtimes and the resolve route read the same function,
  so a sandbox CSP and a plugin page cannot disagree about offline mode.
- `isAgentVisualizeEnabled` is the one flag `admittedSkills`,
  `filterAdmittedSkills` and the visualization resolve route read. It starts on
  and `withVisualizeSettings` refreshes it (and the cached settings the network
  policy reads) on every migrated settings read, so the startup warm-up and the
  read after a save use the same path. The warm-up is the first `await` of
  `server-frame/startup-pipeline-runtime.ts`'s `run`, which happens before the
  listener accepts a request. A route that checked settings itself
  could show a card whose skill the model cannot load. `agentVisualizeEnabledOf`
  in `settings-agent-tools.ts` owns the resolution, including the retired
  `agentRenderToolEnabled` an upgrade still has on disk; the settings response
  uses the same function, so the card and the admission filter cannot disagree.

## Decisions

### Why a passwordless server checks the Host header and not only the Origin

DNS rebinding re-points a public name the attacker owns at `127.0.0.1` after
the page loaded. The page is then same-origin with the server: it needs no
CORS preflight, and its `Origin` equals its `Host`, so the origin checks and
the passwordless socket check all pass and the terminal socket opens. The
attacker's name is the one thing the browser cannot hide, so the server
refuses names a public zone could serve. A list of allowed names was rejected
because Docker service names, `.local` machines and LAN IPs would each need
configuring; the reserved-name rule covers them all.

### Why the Host check wraps `server.emit` and not an Express middleware

Multiple modules attach their own `upgrade` listeners, and a middleware sees
none of them. Wrapping `request` and `upgrade` at the server puts every
current and future listener behind the check. The decision is synchronous:
once Node emits `upgrade` it has removed its own socket error handler, so a
socket held across an await would raise an uncaught error if the client
reset it.

### Why the stored `publicOrigin` is not a trusted Host

A passwordless server accepts writes to `publicOrigin` from the push
subscription route, so trusting it would let a request choose the name the
guard admits. Only `PIALO_LAN_URL`, which comes from the environment the
server was started with, and the active managed tunnel origin (whose traffic
is already authenticated by `tunnelAuthController`) add a hostname. A domain
behind a reverse proxy needs a UI password, as the reverse proxy docs
already say.

### Why the settings warm-up lives in the startup pipeline

`packages/web/server/runtime.ts` is over the 1,000-line size ratchet and may not
grow, and its only pre-listen `await` is a directory creation that has no
business carrying settings. The startup pipeline is already awaited by `main()`
before it starts listening, receives `readSettingsFromDiskMigrated`, and is the
module whose name says startup, so the preload sits at its top. A failure is
only logged: an unreadable settings file must not stop the server, and the next
settings read refreshes the same cache.

### Why the visualize switch is a cached flag and not a settings read

Every admission path that must hide the built-in `visualize` skill runs
synchronously inside Pi's loader, the slash command list and the package
catalog. Reading `settings.json` there would mean an async read per lookup or a
second, divergent filter in each entry point. One process-local flag, refreshed
where settings are already read, keeps the single admission source honest. The
cost is that another process writing `settings.json` behind the server's back
does not flip the flag until the next save or restart, which matches how the
other plugin switches already behave.

### Why origin checks compare the external host and not the upstream protocol

TLS can end at a cloud edge before a plain HTTP reverse-proxy hop. The browser's
HTTPS origin remains valid when its external host matches, even if that hop
does not preserve the original protocol.

### Why stored origins retain runtime validation

The settings reader is an unconverted JavaScript dependency. Its expected
`publicOrigin` contract is optional text, but file contents still need validation
before URL parsing. Invalid or unreadable settings leave request-derived
candidates intact.

### Why WS upgrades share the HTTP scope decision

Pi, dictation, and the realtime proxy each had a copy of the UI-password check.
That copy ignored the tunnel scope, so a public tunnel could reach an upgrade
whose only remaining gate was Origin, and a valid tunnel cookie could not pass
the UI branch. One helper keeps the HTTP `/api` order and returns the same 401
or 403 status for every socket endpoint.
