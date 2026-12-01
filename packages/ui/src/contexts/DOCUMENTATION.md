# Shared UI contexts

## Ownership

This module owns React providers for runtime APIs, cached file reads, theme preferences, and diff worker pools. Runtime adapters own platform I/O. Theme parsing, palettes, and CSS generation belong to `../lib/theme`; persistence owns settings synchronization.

## Invariants

- Theme storage is scoped by runtime endpoint so windows connected to different instances cannot overwrite or adopt each other's preferences through shared localStorage.
- Malformed or partial scoped theme entries are failures. They allow the caller to use the legacy seed or retain current preferences without treating corruption as a valid default.
- Cross-window adoption preserves current preferences when values already match, preventing adoption loops. Storage events for another runtime leave the current theme unchanged.
- Boot uses the scoped theme entry or seeds it from legacy global keys, preserving the last-known theme on the first scoped write. An endpoint switch uses the destination's stored theme when available and otherwise preserves the current object until authoritative settings arrive.
- Only bootstrap-grade settings syncs with `adoptTheme` apply theme values. Mid-session save echoes can contain another window's theme, defaults, or stale values. Absent theme fields independently retain current preferences; the incoming settings document is already sanitized, and unknown IDs receive a rendering fallback.
- Only explicit UI theme changes authorize server writes. Mounting, runtime switches, OS mode changes, and adopting synchronized preferences must not write a default or adopted theme back to the server.
- Global theme keys remain cosmetic last-writer-wins hints for pre-React splash pages and the Android status bar, plus a migration seed. Scoped preferences and per-instance server settings own the app's theme. Desktop startup colors go directly to the shell because they belong to that installation.
- Custom themes take precedence over built-ins with the same ID. Development theme events apply validated built-in edits without reloading the page.
- Theme reloads run after event-stream reconnection because folder-change events can be missed. A missing selection triggers one fetch per runtime and missing-ID set so another window's import can appear without endless polling for deleted or invalid IDs. The UI auth gate owns prompting after a 401; theme loading adds no retry loop.
- The root's inline `color-scheme` follows theme changes after the splash. A stale scheme leaves native controls in the previous mode and can make extension frames paint an opaque canvas when their scheme differs from the page.
- A successful theme import invalidates older reloads so they cannot erase the saved item. A selection or newer import made during an upload takes precedence over that upload's activation.
- Disposed file-cache owners reject reads. Endpoint changes invalidate cached content and advance its generation while keeping the owner active because `apis.files` usually retains its identity across switches.
- Diff theme registration uses deferred imports to keep the Pierre runtime out of the eager startup graph. Each diff view also registers its own themes so rendering order remains valid before provider registration resolves.
- The provider creates a pool's workers together before handing the first one to Pierre. If worker creation throws, the provider terminates the workers already created for that attempt. This avoids rejecting a worker setup request before Pierre starts awaiting it.
- Worker initialization and theme update failures are logged at the provider boundary. Pierre can fall back to rendering on the main thread when a worker fails to initialize.
- The idle warm-up loads the chat highlights engine only. A diff pool is created when a view first asks for one, so a chat-only window holds no diff worker. Every rejection is caught and logged at the provider, because an idle callback that leaves a rejected import unhandled fails the whole page's error reporting.
- A pool request always creates the `unified` pool beside the requested style: large-content views fall back to `unified` when they switch, and a missing pool there would send the work to the main thread.

## Decisions

### Why retain all runtime theme entries and not cap the index

Each entry is about 150 bytes and there is at most one per distinct runtime visited from the origin. Eviction saves trivial space while discarding the last-known theme of rarely visited instances, so retention stays unbounded even though the settings mirror caps its index at 5 runtimes.

### Why create cache owners in an effect and not useMemo

React Strict Mode disposes and remounts effects, so each effect setup creates a fresh owner. Memoizing an owner across cleanup reuses a disposed cache and breaks subsequent text-file opens, while binary files can conceal the failure because they skip the pre-read.

### Why defer diff warmup and not initialize pools during mount

Static Pierre runtime imports pull Highlights and fallback Shiki into the eager graph, and pool initialization creates workers and a main-thread highlighter before a diff is visible. Heavy modules load on demand, pool and chat Highlights warmup waits for startup idle to avoid competing with initial load, and language preloading stays small because workers load other languages on demand.

### Why the diff worker pools start on first use and not at startup

Three workers per window cost about 9 MB of worker heap and 10 to 15 MB of process memory, and a user who only chats never asks for a diff. The idle warm-up therefore loads the chat highlights engine only; `useWorkerPool` creates `unified` and the requested style when a diff or file view mounts. Until the pool is ready, the view highlights on the main thread through the 64 KiB path, so the first frame does not wait for a worker.

`terminateWorkerPoolsForTests` waits for an in-flight module load, terminates every pool and clears the requested set, so a test can prove the idle warm-up creates none and can start the next case from an empty pool registry.

### Why highlight small inputs on the main thread and not send every input to a worker

The 64 KiB threshold lets small files and diffs paint highlighted in their first frame: Highlights tokenizes that amount in about a millisecond, less than a worker round trip. Shiki is slower, so the threshold remains small.

### Why idle warm-up catches its own rejections and not the caller's

Warm-up runs from an idle callback nobody awaits. Module-load failures are expected on a broken deployment or a stale chunk, and the page already degrades to unhighlighted text and main-thread diffs. Attaching the handler at the warm-up boundary keeps that degradation invisible to the app while still leaving a warning in the console; a shared helper would hide which optional feature failed.
