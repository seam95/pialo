# Desktop build and release scripts

## Ownership

These scripts own desktop asset staging, Electron bundling and native-module repair, package validation, update manifests, and signing handoffs. Native runtime behavior belongs to [the desktop shell](../DOCUMENTATION.md). Build commands and release procedures live in [README.md](../README.md).

## Invariants

- Packaging requires both each unpacked Git helper bootstrap and its sibling
  runtime. The helpers are launched from their physical unpacked paths.

- Development preloads the web package's `register-server-sources.mjs` before
  the launcher and Electron entry load. It resolves converted source modules
  behind `.js` specifiers; packaged builds continue to read emitted JavaScript.

- The web package contributes `build/server` and `build/bin` to the archive.
  Its original source trees stay out. Server source maps remain packaged while
  maps from other dependencies are stripped.

- Packaging rebuilds the SDK before the web server is bundled because the server imports its built exports. Asset-copy failure removes partially staged output so a later package cannot consume it.
- `early-startup.mjs` remains a shared runtime import of both main bundles. Inlining it gives entry and main separate handoff slots. The web server and native dependencies remain external: inlining the server can promote bun-pty's guarded dynamic import into a load-time `bun:ffi` import that Node cannot resolve.
- Canary and Stable keep the same app identity, installation, profile, and protocol handler so updates replace each other. Channel-specific icon paths remain complete when the release configuration gains another icon.
- macOS executable UUIDs derive from appId and remain stable across versions so Local Network consent survives updates. Rewriting the UUID precedes signing. ARM64 receives an ad-hoc signature after the rewrite so unsigned builds launch; x64 runs unsigned and its unsigned Electron framework prevents the same codesign operation.
- macOS icon assets for old and new OS versions come from the same icon document and the selected channel's directory.
- Package-content validation checks both accidental inclusions and missing runtime inputs. The UI ships once in Resources/web-dist; helper executables used by git and SSH exist outside ASAR, and the server's package manifest remains available for version reads. Target-specific ripgrep binaries ship in resources while build-host platform packages stay out of the archive.
- Electron repair validates executable architecture as well as version and presence. A same-version binary for another architecture still cannot launch. Repair removes partial extraction and stale path metadata before rerunning postinstall, preferring Bun extraction and retaining the Node fallback. Architecture selection follows Electron's Rosetta behavior.
- Native rebuilding uses the hoisted workspace node_modules and forces relinking against Electron. Prebuilt Node-API addons used by the separate speech worker are not rebuilt. Before electron-builder collects `node_modules`, `before-pack.cjs` stages the target platform/arch packages of `sherpa-onnx-node` and `piper-phonemize-node` beside their wrappers from the npm registry verified against `bun.lock` sha512, unless already installed. Foreign platform/arch speech packages are excluded from the archive, and `after-pack.cjs` validates unpacked addons, `espeak-ng-data/phontab`, and binary headers.
- Cross-built Windows ARM64 executables cannot run on x64 builders. Ripgrep archives are verified against the lockfile's platform-specific sha512, including cached archives and architectures absent from the host installation.
- A Windows build on macOS stages the target platform's ripgrep binary and node-pty prebuilds before `electron-builder` runs (speech addons are staged by `before-pack.cjs`), then puts the host's node-pty build back so a later macOS build packages no foreign binaries. `afterPack` validates all target native files and rejects foreign speech platform packages.
- Archive extraction uses paths relative to the destination because GNU tar under Git Bash interprets an absolute Windows drive path as a remote host.
- A macOS update manifest contains both architectures. Otherwise electron-updater can choose Intel files for Apple Silicon through its x64 fallback. Minimum system versions use Darwin kernel versions because electron-updater compares with `os.release()`; Darwin 22 is the floor for Electron 45.
- Release finalization can reconstruct Windows manifests from uploaded installers when earlier manifest artifacts are unavailable. Draft release assets are addressed by release id. Manifest hashes and blockmaps describe the final signed bytes, and Linux feeds contain each supported installer format for their architecture.
- SignPath signs only app-owned executables. The two signing requests bracket the app build and installer build; upstream binaries keep their upstream signatures. The second pass reuses the unpacked app because the signed executable contains its ASAR hash. The sign hook swaps the uninstaller at the point between NSIS generation and embedding.
- Pi, TypeBox, `jiti` and `@pialo/contracts` keep their only module identity inside `app.asar`. Package validation requires their archive entries, and runtime hooks resolve extension imports to those same URLs.
- `sherpa-onnx-node` 2.0.3 与 `piper-phonemize-node` 1.6.1 均提供全平台（含 Windows ARM64）原生包，打包校验要求每个目标平台都包含对应的 `sherpa-onnx`、`piper-phonemize` 原生库以及解包后的 `espeak-ng-data/phontab`，并拒绝任何非目标平台或架构的语音原生包进入归档。`mac.files`、`win.files`、`linux.files` 必须在 `!` 排除项前保留至少一个正向条目（`"package.json"`）：`electron-builder` 的 `doMergeConfigs` 只把顶层 `build.files` 规范化为对象过滤集，子平台的字符串数组会被放进独立的默认 matcher；如果其中只有 `!` 排除项，`getMainFileMatchers` 会自动补上 `**/*`，导致整个 `packages/electron/`（含 `.cache/`、脚本与测试文件）被打进 `app.asar`。
- 离线/免公证打包（`PIALO_DISABLE_NOTARIZE=1`）使用临时工作目录隔离项目内的 `electron-builder.env`，并统一使用绝对路径传入 hook 与 entitlements。它会清空 `CSC_*`、`APPLE_*` 等凭据并关闭公证，在 macOS 上默认自动选用本机受信任代码签名证书（等效于 `auto`），未检测到可用证书时回退为临时签名（`-`）并关闭时间戳；需要强制临时签名时可显式传入 `PIALO_MAC_SIGN_IDENTITY=-` 或 `adhoc`，也可以传入具体证书名。
- 本地一键发版脚本 `scripts/release-github.mjs`（`bun run release:github`）负责校验工作区版本一致、构建 macOS 与 Windows x64 产物、为 `latest-mac.yml` 补齐 `minimumSystemVersion: 22.0.0`、按字节与 SHA-512 校验清单与安装包一致性、上传全部安装包/清单/blockmap 到 GitHub Release，并在公开后拉取 `releases/latest/download/latest*.yml` 验证版本生效。

## Decisions

### Why executable headers and not installation metadata alone

Version files and path metadata can survive a partial or wrong-architecture Electron installation. Reading Mach-O, ELF, and PE headers verifies the binary that actually launches, including Rosetta and cross-build cases.

### Why the Windows cross build fetches two npm packages and not `bun install --os=win32`

Installing with a Windows `--os` resolves the optional dependencies for that platform, but Bun also drops the host platform's packages from `node_modules`, so the Mac checkout stops building and running the desktop app until a plain install restores them. That install brings `sherpa-onnx-win-x64` and not the Windows ripgrep package, so the binary still has to be fetched separately. Downloading the two archives, checking them against `bun.lock` and unpacking them where the app resolves them stages exactly what the package needs and leaves the host installation alone.

### Why archive validation and not packaging patterns alone

Electron Builder configuration changes can duplicate UI output or exclude a required runtime file. Checking the resulting ASAR header proves the package contains the intended runtime inputs independently of the pattern configuration.

### 为什么免公证打包默认自动选用本机证书并保留显式临时签名回退

默认使用临时签名（`-`）会让每次本地重新打包的 macOS 二进制哈希都发生变化，macOS TCC 无法跨版本保留隐私权限，Squirrel.Mac 原地自动更新也会因为缺少稳定签名身份而被阻止。现在 `PIALO_DISABLE_NOTARIZE=1` 仍清空 `CSC_*` 与 `APPLE_*` 并关闭公证，但默认改为在 macOS 上自动选用本机受信任的代码签名证书（找不到证书时自动回退为 `-`），同时保留 `PIALO_MAC_SIGN_IDENTITY=-` 或 `adhoc` 供明确需要临时签名的环境跳过钥匙串查询。

### Windows ConPTY 打包校验

`packaged-app-contents.cjs` 拒绝非 Windows 目标或与当前架构不匹配的 `server/lib/terminal/conpty/**/conpty.node` 产物；若包含目标架构的 `conpty.node`，则要求位于 `app.asar.unpacked`、PE 架构一致且通过 `conpty/loader.cjs` 的 `verifyBinding` 校验。`packages/electron/package.json` 已排除非目标平台/架构的 `conpty/**/*.node`。在 Windows CI 构建并向 `sha256.json` 写入自编译二进制哈希之前，仍保留 `node-pty/**/conpty.node` 作为回退；写入校验产物后再添加 `!**/node_modules/node-pty/**/conpty.node`。Windows 打包冒烟脚本为 `scripts/smoke-packaged-pty.mjs`，直接调用 `runtime.createSession` 与 `runtime.readTerminal` 验证命令输出、退出码、加载的 `conpty.node` 路径以及工作线程终止后的子进程退出清理。
