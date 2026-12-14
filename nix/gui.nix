# Pialo Desktop: the Electron GUI, packaged the way the Linux AppImage
# is assembled (see packages/electron/README.md "Packaging" and the Linux job
# in .github/workflows/release.yml), but using nixpkgs' Electron instead of
# electron-builder's runtime download.
#
# Recipe parity with the AppImage build:
#   1. build:web-assets    -> done by pialoCore (packages/web build)
#   3. bundle:main         -> bun ./scripts/bundle-main.mjs
#   4. rebuild:native      -> node-pty rebuilt against the Electron headers
#   4b. extraResources     -> web-dist, built-in-skills and icons under
#                             $out/share/pialo/resources
#   5. electron-builder    -> replaced by a plain Electron tree at
#                             $out/share/pialo (resources/app instead
#                             of app.asar); the renamed executable is what
#                             makes Electron treat it as a packaged app.
#
# Wayland / hardware acceleration: electron's ozone platform hint defaults
# to "auto", which picks native Wayland (GPU-accelerated) on Wayland
# sessions and falls back to X11 elsewhere. `ozonePlatformHint` overrides
# the default for the baked-in launcher, `extraCommandLineFlags` appends
# chromium/electron flags (e.g. [ "--ozone-platform=wayland" ] to force
# Wayland, or [ "--disable-gpu" ] for software rendering). Both are also
# reachable at runtime without rebuilding: the env var
# ELECTRON_OZONE_PLATFORM_HINT and trailing command-line arguments are
# passed straight through.
{
  lib,
  stdenv,
  makeWrapper,
  makeDesktopItem,
  bun,
  nodejs,
  python3,
  electron,
  git,
  openssh,
  cloudflared,
  less,
  bash,
  coreutils,
  gnutar,
  bzip2,
  self,
  version,
  src,
  pialoCore,
  ozonePlatformHint ? "auto",
  extraCommandLineFlags ? [ ],
}:

let
  runtimePath = lib.makeBinPath [
    git
    openssh
    nodejs
    python3
    cloudflared
    less
    bash
    coreutils
    # tar + bzip2: the Docker recipe installs them for local dictation
    # model extraction (a .tar.bz2 unpacked via tar, #2887).
    gnutar
    bzip2
  ];

  desktopItem = makeDesktopItem {
    name = "pialo";
    desktopName = "Pialo";
    comment = "Desktop runtime for Pialo";
    exec = "pialo-desktop %U";
    icon = "pialo";
    categories = [ "Development" ];
    startupWMClass = "pialo";
    mimeTypes = [ "x-scheme-handler/pialo" ];
    terminal = false;
  };
in
stdenv.mkDerivation {
  pname = "pialo-desktop";
  inherit version src;

  nativeBuildInputs = [
    bun
    nodejs
    python3
    makeWrapper
  ];

  configurePhase = ":";

  buildPhase = ''
    # Runtime tree: the same layout the server CLI ships...
    cp -a "${pialoCore}/lib/pialo" ./app
    chmod -R u+w ./app

    # Add the electron sources so bundle:main resolves its inlined deps
    # (electron-context-menu, electron-log, electron-updater) from the
    # hoisted node_modules, as in the workspace. Bun keeps those deps in the
    # per-package node_modules (relative symlinks into the root .bun store),
    # so overlay them from the pinned deps tree.
    cp -a packages/electron ./app/packages/electron
    cp -a "${pialoCore.passthru.bunDeps}/packages/electron/node_modules" \
      ./app/packages/electron/node_modules

    # bundle:main — small electron-* deps get inlined; @pialo/web and
    # the native modules stay external and resolve from node_modules at
    # runtime, exactly as in the packaged AppImage. The bundle rewriter lives
    # in the web package's scripts, which the runtime tree does not carry.
    mkdir -p ./app/packages/web
    ln -s "$PWD/packages/web/scripts" ./app/packages/web/scripts
    (
      cd ./app/packages/electron
      bun ./scripts/bundle-main.mjs
    )
    rm ./app/packages/web/scripts

    # ...plus rebuild:native. Under Electron the server runs on Node, so
    # node-pty must exist as a compiled addon. bun-pty stays untouched: its
    # import is guarded by isBunRuntime and never reached under Electron.
    nodePtyDir=$(readlink -f ./app/node_modules/node-pty)
    (
      cd "$nodePtyDir"
      node "${nodejs}/lib/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js" rebuild \
        --nodedir="${electron.headers}" --release
    )
  '';

  installPhase = ''
    ${if stdenv.hostPlatform.isDarwin then ''
      mkdir -p "$out/Applications"
      cp -a "${electron.dist}/Electron.app" "$out/Applications/Pialo.app"
      chmod -R u+w "$out/Applications/Pialo.app"
      tree="$out/Applications/Pialo.app/Contents"
      resources="$tree/Resources"
      mv "$tree/MacOS/Electron" "$tree/MacOS/Pialo"
      executable="$tree/MacOS/Pialo"
      cp "${self}/packages/electron/resources/icons/icon.icns" "$resources/pialo.icns"
      python3 - "$tree/Info.plist" "${self}/packages/electron/package.json" <<'PY'
    import json
    import plistlib
    import sys
    path = sys.argv[1]
    with open(sys.argv[2]) as handle:
        package = json.load(handle)
    with open(path, "rb") as handle:
        info = plistlib.load(handle)
    info.update(
        CFBundleName="Pialo",
        CFBundleDisplayName="Pialo",
        CFBundleExecutable="Pialo",
        CFBundleIdentifier=package["build"]["appId"],
        CFBundleIconFile="pialo.icns",
        CFBundleShortVersionString="${version}",
        CFBundleVersion="${version}",
        CFBundleURLTypes=[dict(CFBundleURLName="Pialo", CFBundleURLSchemes=["pialo"])],
        NSLocalNetworkUsageDescription=package["build"]["mac"]["extendInfo"]["NSLocalNetworkUsageDescription"],
        NSAppleEventsUsageDescription=package["build"]["mac"]["extendInfo"]["NSAppleEventsUsageDescription"],
        NSCalendarsUsageDescription=package["build"]["mac"]["extendInfo"]["NSCalendarsUsageDescription"],
        NSCalendarsFullAccessUsageDescription=package["build"]["mac"]["extendInfo"]["NSCalendarsFullAccessUsageDescription"],
        NSRemindersUsageDescription=package["build"]["mac"]["extendInfo"]["NSRemindersUsageDescription"],
        NSRemindersFullAccessUsageDescription=package["build"]["mac"]["extendInfo"]["NSRemindersFullAccessUsageDescription"],
        NSCameraUsageDescription=package["build"]["mac"]["extendInfo"]["NSCameraUsageDescription"],
    )
    with open(path, "wb") as handle:
        plistlib.dump(info, handle)
    PY
    '' else ''
      tree="$out/share/pialo"
      mkdir -p "$tree"
      cp -a "${electron.dist}"/. "$tree/"
      chmod -R u+w "$tree"
      mv "$tree/electron" "$tree/pialo"
      resources="$tree/resources"
      executable="$tree/pialo"
    ''}
    mkdir -p "$resources"

    # resources/app = the unpacked equivalent of app.asar: the electron
    # package.json (main: dist-bundle/entry.mjs), the bundled main process,
    # preload, and the production node_modules.
    app="$resources/app"
    mkdir -p "$app"
    cp "${self}/packages/electron/package.json" "$app/package.json"
    cp -a ./app/packages/electron/dist-bundle "$app/dist-bundle"
    cp "${self}/packages/electron/preload.cjs" "$app/preload.cjs"
    cp -a ./app/node_modules "$app/node_modules"

    # Keep the workspace geometry (root package.json + node_modules +
    # packages/* side by side) so bun's relative links — e.g.
    # packages/web/node_modules/reflect-metadata -> ../../../node_modules/.bun
    # — keep resolving, and expose the workspace packages the way bun does.
    mkdir -p "$app/packages" "$app/node_modules/@pialo"
    cp -a ./app/packages/web "$app/packages/web"
    cp -a ./app/packages/contracts "$app/packages/contracts"
    ln -s ../../packages/web "$app/node_modules/@pialo/web"
    # Packaged extension resolution starts beside the bundled Electron entry.
    # Link to the same copies used by the server's Bun workspace layout.
    for name in @earendil-works/pi-coding-agent @earendil-works/pi-agent-core @earendil-works/pi-ai @earendil-works/pi-tui typebox; do
      [ -e "$app/node_modules/$name" ] && continue
      target="$app/node_modules/.bun/node_modules/$name"
      test -e "$target"
      case "$name" in
        */*)
          mkdir -p "$app/node_modules/$(dirname "$name")"
          ln -s "../.bun/node_modules/$name" "$app/node_modules/$name"
          ;;
        *) ln -s ".bun/node_modules/$name" "$app/node_modules/$name" ;;
      esac
    done

    # extraResources (same set as the electron-builder config).
    cp -a ./app/packages/web/dist "$resources/web-dist"
    cp -a ./app/packages/web/build/server/built-in-skills "$resources/built-in-skills"
    mkdir -p "$resources/icons"
    cp -a "${self}/packages/electron/resources/icons/icon.png" \
      "${self}/packages/electron/resources/icons/app-icon.png" \
      "${self}/packages/electron/resources/icons/tray" "$resources/icons/"
    mkdir -p "$out/bin"
    platformFlags=()
    ${lib.optionalString stdenv.hostPlatform.isLinux ''
    platformFlags=(
      --set CHROME_DEVEL_SANDBOX "$tree/chrome-sandbox"
      --set-default ELECTRON_OZONE_PLATFORM_HINT "${ozonePlatformHint}"
    )
    ''}
    makeWrapper "$executable" "$out/bin/pialo-desktop" \
      --prefix PATH : "${runtimePath}" \
      --set NODE_ENV production \
      "''${platformFlags[@]}" \
      ${lib.strings.concatStringsSep " " (
        map (flag: "--add-flags ${lib.strings.escapeShellArg flag}") extraCommandLineFlags
      )}

    ${lib.optionalString stdenv.hostPlatform.isLinux ''
    # Desktop identity, same as the AppImage: executable pialo, desktop
    # entry pialo.desktop, StartupWMClass=pialo.
    install -Dm644 "${desktopItem}/share/applications/pialo.desktop" \
      "$out/share/applications/pialo.desktop"
    install -Dm644 "${self}/packages/electron/resources/icons/app-icon.png" \
      "$out/share/icons/hicolor/512x512/apps/pialo.png"
    install -Dm644 "${self}/packages/electron/resources/icons/app-icon.png" \
      "$out/share/pixmaps/pialo.png"
    ''}
    ${lib.optionalString stdenv.hostPlatform.isDarwin ''
    # Changing the app bundle invalidates Electron's resource seal.
    /usr/bin/codesign --force --deep --sign - \
      --entitlements "${self}/packages/electron/resources/entitlements.mac.plist" \
      "$out/Applications/Pialo.app"
    ''}
  '';

  # Prebuilt Electron tree plus plain JS: keep everything pristine.
  dontFixup = true;

  passthru = {
    inherit pialoCore;
  };

  meta = {
    description = "Pialo desktop GUI (Electron) for the Pi agent";
    homepage = "https://github.com/seam95/pialo";
    license = lib.licenses.mit;
    mainProgram = "pialo-desktop";
    platforms = [
      "x86_64-linux"
      "aarch64-linux"
      "aarch64-darwin"
    ];
  };
}
