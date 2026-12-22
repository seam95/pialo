# Process-wide server helpers

## Ownership

The files directly in this folder own process environment cleanup, network
defaults, administrator policy, package installation discovery, tunnel child
processes, desktop realtime forwarding and session lineage. Feature runtimes
live in the nested folders. Server composition and the source-entry contract
belong to `../DOCUMENTATION.md`.

## Invariants

- Relative imports keep `.js` specifiers in both source languages. The source
  hook resolves converted implementations; installed processes use emitted
  JavaScript.
- Environment cleanup mutates and returns the same environment. Injected names
  are recorded only when their value changes. User overrides remove their
  names from that record.
- AppImage cleanup removes launcher-added directories and launcher-created
  empty library/data entries. Empty PATH entries and system XDG defaults stay.
  `ARGV0` changes zsh's external-command argv and can break virtual environments.
  Bun's native environment may retain it after a JavaScript deletion, so Linux
  also attempts libc `unsetenv`. Missing FFI support remains harmless.
- POSIX PTYs launch through `env -u` when available to remove `ARGV0` and
  `NODE_CHANNEL_FD` from the native environment before executing the shell.
  Windows and systems without `env` retain their original launch.
- Address-family attempts allow 5 seconds for distant providers while retaining
  IPv6-to-IPv4 fallback. System certificates augment the default trust store
  unless OpenSSL trust was explicitly selected. Unsupported runtime APIs
  retain the existing catch-and-return behavior.
- Outbound proxy environment resolution accepts uppercase and lowercase names,
  appends loopback bypasses and writes both NO_PROXY spellings. Node's optional
  global proxy API and Bun's environment-based fetch retain their own behavior.
  WebSocket 代理匹配解析 `NO_PROXY` 时会将主机与端口分开比对：IPv6 地址按规范形式比较，
  仅方括号形式（如 `[fd00::1]:8443`）携带端口，裸 `fd00::1:8443` 视为 IPv6 地址；
  无法规范化的带作用域 IPv6（如 `fe80::1%en0`）会被跳过，不影响同一列表中的其他绕过规则。
- Enterprise policy parses file JSON through its existing schema. Invalid or
  unreadable policy enables protection. Environment values cannot override a
  file that enables enterprise mode. Policy polling rewrites managed config
  when its effective value changes, including when the policy file first
  appears.
- Cloudflare YAML ingress and ngrok JSON logs/API responses remain untrusted.
  Optional fields are `unknown` until their existing array or string test
  succeeds. Invalid ngrok log lines still fall back to text matching.
- Tunnel stdout remains drained without exposing managed Cloudflare stdout.
  Stderr, readiness patterns, timeout values, token-file permissions, cleanup
  order and SIGINT behavior stay unchanged. Child interruption errors remain
  ignored.
- Cloudflare provider options accept explicit undefined for optional config,
  hostname and token fields. Quick-tunnel options also carry the unused port
  forwarded by providers. Ngrok accepts a missing or null port at entry and
  retains its dependency, authentication and finite-port checks in that order.
- Session parent ids come from Pialo metadata: either a nonempty `parentID`
  or a schema-validated workflow/operator metadata link. Notification subtask
  filtering reads this without attaching a session.
- Realtime forwarding retains raw WebSocket data and its binary flag, including
  queued frames before the upstream opens. Runtime configuration fields remain
  unchecked until their string or object guard succeeds. Header arrays retain
  their enumerable string entries; authorization and malformed headers are
  excluded. Authentication, origin and target allowlists remain independent gates.

## Decisions

### Why runtime guards remain at external inputs

YAML, HTTP JSON, policy-file JSON, process output, thrown values and optional
runtime APIs are not established by TypeScript. Guards keep their existing
acceptance rules, including inherited dictionary members and malformed values.
The checked optional fields of tunnel data do not imply a complete provider
record.

### Why copied helper fixtures emit TypeScript

`path-realpath-cache.ts` declares its injected realpath callback and retained
cache entries. The bare Node fixture in `fs/routes.test.js` emits the helper
alongside the filesystem modules before importing them without dependencies.
Its string and callable guards retain the existing JavaScript fallback for
invalid injected values.

`web-package-paths.test.js` strips types before writing its installed-layout
JavaScript fixture. It runs without a workspace source resolver, preserving
the installed package's self-discovery contract.

### Why package entry fields retain Node validation

`web-package-paths.ts` reads the package-owned manifest contract, whose `main`
and `bin.pialo` fields are strings. The name check selects the web package
before using these fields. JSON decoding adds no schema or coercion, so missing
or malformed entry fields still produce the original property-access or Node
`path.resolve` errors. The malformed-entry fixture covers these failures.

### Why Tailscale diagnosis checks the target

`tailscale-tunnel.ts` requires a resolved target when checking backend status.
Availability can be true only when a target exists; diagnosis checks both
bindings so TypeScript can establish the same invariant. A missing target keeps
the dependency-installation result and never runs a status command.
The macOS app binary receives `TAILSCALE_BE_CLI=1`, and foreground Serve/Funnel
configuration ends with its CLI process. Approval links, backend state names,
SIGINT cleanup and startup timeout behavior follow the existing CLI contract.

### Why update versions retain decoded JSON types

`getCurrentVersion` and registry fallback results pass through truthy version
values without checking for strings. Their types retain numbers, booleans,
arrays and objects. The version comparator already coerces its inputs with
`String`; release-note range types let that comparator receive the original
values without claiming validation in the functions that forward them.

The API channel regex makes its existing string coercion explicit. `RegExp.test`
performs the same conversion for decoded JSON, so this preserves array and object
versions without changing standard-library declarations. Package discovery
passes a file URL's `href` to the JavaScript helper, whose inferred parameter is
a string; `fileURLToPath` resolves that href identically to the original URL.

JSON object guards establish field access only. String, number and array checks
still decide which API fields are usable. A missing or malformed installed
version retains the existing fallback; truthy unchecked versions remain visible
in update results.

### Why package-manager output accepts two version separators

[pnpm list](https://pnpm.io/cli/list) separates package names and versions with
whitespace; npm, Bun and Yarn print `name@version`. Global version detection
accepts both formats.

[pnpm add](https://pnpm.io/cli/add#--allow-build) restricts dependency build
scripts in pnpm 10+. Update commands approve the existing `msgpackr-extract` and
`node-pty` builds only from 10.4 onward, because earlier releases reject
`--allow-build`.

### 为什么重复检测包管理器不再执行外部命令

包管理器探测使用 `spawnSync`，执行期间服务端会阻塞所有请求。每次更新检查都会读取包管理器类型，`detectPackageManager()` 直接命中首次检测缓存，仅 `detectPackageManagerDetails()` 在需要完整路径诊断时重新执行全局目录探测，避免重复阻塞服务端事件循环。

### Why WebSocket send accepts raw Buffer arrays

The installed `ws` implementation forwards non-string send data through
`buffer-util.toBuffer`, which calls `Buffer.from` for arrays. `SendData` includes
`Buffer[]` to describe that existing acceptance without converting or
concatenating received frames in the proxy. This does not promise fragment
concatenation: the contract test retains the installed array-to-byte conversion.

The upstream WebSocket receives an explicit HTTP origin derived from its target.
The `ws` client makes origin optional, while protected upstreams require it.
The pending queue checks that a shifted frame exists before reading its tuple;
the synchronous queue loop guarantees occupancy during normal forwarding.

### 为什么 Linux 下 npm 更新检查所在目录的写入权限

npm 替换全局包和可执行链接前会移走旧包与旧链接，即使包文件本身可读，仍需要 scope 目录（`@pialo`）与全局 `bin` 目录的写和执行权限。当 npm 关闭了 bin 链接且不存在旧链接时，可以跳过 `bin` 目录检查。CLI 与 Web 更新路由在停止服务端前执行这项预检（`npm-update-permissions.ts`）；目录无法解析时交由 npm 自行处理，只有确认返回 `EACCES` 才触发 root 权限提示。

### 为什么 npm 自更新按运行中前缀定位并缓存完整探测结果

SSH 或自定义 `--prefix` 安装场景下，`npm prefix -g` 可能与当前正在运行的 `@pialo/web` 安装目录不同。`npm-install-prefix.ts` 从运行包路径反推实际前缀，供 `package-manager.ts` 与 `npm-update-permissions.ts` 在列表探测、权限预检与更新命令中统一附带 `--prefix`；`detectPackageManagerDetails()` 缓存完整探测结果对象，避免后续读取重复触发 `spawnSync` 探测阻塞事件循环。
