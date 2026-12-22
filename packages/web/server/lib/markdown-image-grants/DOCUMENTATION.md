# Markdown image grants

## Ownership

This module prepares local images and videos referenced by an assistant message for Web, desktop and mobile Web. The filesystem module owns raw asset serving and path-bound grants.

## Invariants

- `POST /api/pialo/sessions/:sessionId/markdown-image-grants` runs behind UI authentication and reads the assistant message once through Pi's `readMessageByEntryId`, without attaching a cold session. The request body carries the directory.
- Only destinations from inline or reference-style Markdown images are eligible. Fenced and inline code do not contribute destinations. A malformed part does not invalidate the remaining parts.
- Relative and workspace-contained absolute paths must remain inside the workspace after `realpath`. Explicit outside-workspace paths require the same message reference, file-signature and size checks and receive a path-bound raw-file grant.
- PNG, JPEG, GIF and WebP are limited to 10 MiB. MP4, M4V, MOV and WebM are limited to 1 GiB and stream through `/api/fs/raw` with range support.
- Only sources referenced by the requested assistant message are eligible; a source that appears solely in another message is refused rather than granted.
- 比对消息引用集合与请求来源时统一经 `decodeComparablePath` 解码（遇到非法 `%` 序列捕获 `URIError` 并回退原串），确保含中文空格百分比编码、原始 UTF-8 或字面量 `%` 的本地图片路径均可正常匹配而不抛异常。
- `renderPageImageSources` and `fitRenderPageImages` also serve the visualization resolve route, which inlines a fragment's local images into the sandbox document. The budget counts in page order and stops at the first image that does not fit, so the same page always shows the same first images.
- `renderPageImageMatches` returns the same sources with their offsets in the document. The resolve route rewrites only those spans, so a path that also appears in visible text or code keeps its text.
- The visualization resolve route applies one extra rule of its own: an image whose lexical path is outside the project directory is inlined only when its canonical path stays inside the session work directory, otherwise it is reported as `outside-workspace` and left as text. Chat rendering keeps the grant flow described above.
- Inspection and the byte read share one `O_NOFOLLOW` handle: the handle's `stat` decides regular file and size before any bytes are read, so replacing the file between the earlier `lstat` and the read cannot slip a larger or different file past the checks.
- The server returns per-source results. An unavailable file leaves its text label visible without blocking other images in the same request.

## Decisions

### Why preparation is separate from serving asset bytes

Preparation verifies the stored message and inspects file metadata and signatures. It reuses authenticated raw-file serving, so it needs no second asset copy or separate lifetime. The chat requests at most 12 sources per text part after it settles and nears the viewport.

### Why one page has its own image budget

A visualization fragment can name many local images, and each is inlined as a `data:` URI into the sandbox document the chat sends to the iframe. Keeping the sum at 25 MiB bounds that document and the memory of both sides, while a single file stays under 10 MiB so one image cannot exhaust the budget on its own.
