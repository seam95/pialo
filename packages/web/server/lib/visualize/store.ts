import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { z } from 'zod';

import {
  VISUALIZATION_MAX_BYTES,
  VISUALIZATION_MAX_TITLE_LENGTH,
  VIZ_ASSETS_VERSION,
  extractVisualizationRefsFromBlocks,
  prepareVizScripts,
  validateVisualizationFragment,
  type TranscriptMessage,
  type VisualizationMode,
  type VisualizationResolveResponse,
} from '@pialo/contracts';

import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { hasErrorCode } from '../shared/guards.js';
import { isString } from '../shared/object-guards.js';
import { inspectLocalImage, MAX_IMAGE_BYTES } from '../markdown-image-grants/inspect-image.js';
import { fitRenderPageImages, renderPageImageMatches } from '../markdown-image-grants/render-page-images.js';
import { getVisualizeNetworkPolicy, type VisualizeNetworkPolicy } from '../security/visualize-policy.js';
import type { VisualizationStateStore } from './state-store.js';

export const VISUALIZATION_ROOT_DIR = 'visualizations';

export const VISUALIZATION_SAFE_ID = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,198}[A-Za-z0-9])?$/;

const SNAPSHOT_ID = /^[a-f0-9]{16}$/;
const SNAPSHOT_KEY = /^[^:]+:\d+$/;
const MIME_BY_EXTENSION = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
]);

export interface VisualizationContentPart {
  type: string;
  text?: string | undefined;
}

export interface VisualizationCaptureMessage {
  entryId: string;
  content: readonly VisualizationContentPart[];
}

export interface VisualizationCaptureInput {
  sessionId: string;
  directory: string;
  messages: readonly VisualizationCaptureMessage[];
}

export interface VisualizationResolveInput {
  sessionId: string;
  directory: string;
  entryId: string;
  refIndex: number;
  path: string;
  title?: string | undefined;
  mode?: VisualizationMode | undefined;
}

export interface VisualizationPreviewInput {
  sessionId: string;
  directory: string;
  path: string;
  title?: string | undefined;
  mode?: VisualizationMode | undefined;
}

export interface VisualizationStoreLog {
  warn: (message: string, error?: Error) => void;
}

export interface VisualizationSessionPort {
  readMessageByEntryId: (
    directory: string,
    sessionId: string,
    entryId: string,
  ) => Promise<TranscriptMessage | null>;
  directoryOf: (sessionId: string) => Promise<string | null>;
}

export interface VisualizationStoreOptions {
  dataDir: string;
  sessions: VisualizationSessionPort;
  isEnabled?: (() => boolean) | undefined;
  networkPolicy?: (() => VisualizeNetworkPolicy) | undefined;
  log?: VisualizationStoreLog | undefined;
}

export interface VisualizationStore {
  ensureSessionWorkDir: (sessionId: string) => Promise<string>;
  captureTurnSnapshots: (input: VisualizationCaptureInput) => Promise<void>;
  cloneSnapshotsForFork: (
    fromSessionId: string,
    toSessionId: string,
    entryIdRemap?: ReadonlyMap<string, string> | null,
  ) => Promise<void>;
  resolveForMessage: (input: VisualizationResolveInput) => Promise<VisualizationResolveResult>;
  previewSource: (input: VisualizationPreviewInput) => Promise<VisualizationResolveResult>;
  removeSession: (sessionId: string) => Promise<void>;
}

export type VisualizationForkPort = Pick<VisualizationStore, 'cloneSnapshotsForFork' | 'removeSession'>
  & Pick<VisualizationStateStore, 'cloneStatesForFork'>;

export type VisualizationLifecyclePort = Pick<
  VisualizationStore,
  'captureTurnSnapshots' | 'cloneSnapshotsForFork' | 'removeSession'
> & Pick<VisualizationStateStore, 'cloneStatesForFork'>;

export type VisualizationForbidden = { status: 'forbidden'; reason: string };

export type VisualizationResolveResult = VisualizationResolveResponse | VisualizationForbidden;

export class VisualizationStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VisualizationStoreError';
  }
}

const snapshotRecordSchema = z.object({
  entryId: z.string().min(1).max(256),
  refIndex: z.number().int().nonnegative(),
  sourcePath: z.string().min(1),
  title: z.string(),
  mode: z.enum(['regular', 'wide']),
  snapshotId: z.string().regex(SNAPSHOT_ID),
});

const snapshotIndexSchema = z.object({
  version: z.literal(1),
  entries: z.record(z.string(), snapshotRecordSchema),
});

type SnapshotRecord = z.infer<typeof snapshotRecordSchema>;

interface SnapshotIndex {
  version: 1;
  entries: Record<string, SnapshotRecord>;
}

type CaptureOutcome =
  | { status: 'captured'; record: SnapshotRecord }
  | { status: 'forbidden' | 'invalid' | 'missing'; reason: string };

type SourceRead =
  | { status: 'read'; html: string; snapshotId: string }
  | { status: 'forbidden' | 'invalid' | 'missing'; reason: string };

const textBlocksOf = (content: readonly VisualizationContentPart[]): string[] => content.flatMap(
  (part) => (part.type === 'text' && isString(part.text) ? [part.text] : []),
);

const textBlocksOfMessage = (message: TranscriptMessage): string[] => {
  if (!('content' in message) || !Array.isArray(message.content)) return [];
  return message.content.flatMap((part) => (
    part.type === 'text' && 'text' in part && isString(part.text) ? [part.text] : []
  ));
};

const realpathOrNull = async (candidate: string): Promise<string | null> => {
  try {
    return await fs.promises.realpath(candidate);
  } catch {
    return null;
  }
};

const isWithin = (root: string, candidate: string): boolean => {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

const titleOf = (candidate: string | undefined, sourcePath: string): string => {
  const text = candidate?.trim();
  const fallback = path.basename(sourcePath, path.extname(sourcePath));
  return (text && text.length > 0 ? text : fallback).slice(0, VISUALIZATION_MAX_TITLE_LENGTH);
};

const hiddenReasonOf = (status: string): string => {
  if (status === 'missing') return 'missing';
  if (status === 'too-heavy') return 'too-heavy';
  return 'unreadable';
};

const readImageDataUrl = async (file: string): Promise<string | null> => {
  try {
    const canonical = await fs.promises.realpath(file);
    const mime = MIME_BY_EXTENSION.get(path.extname(canonical).toLowerCase());
    if (mime === undefined) return null;
    const handle = await fs.promises.open(canonical, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      const stats = await handle.stat();
      if (!stats.isFile() || stats.size > MAX_IMAGE_BYTES) return null;
      const bytes = await handle.readFile();
      if (bytes.length > MAX_IMAGE_BYTES) return null;
      return `data:${mime};base64,${bytes.toString('base64')}`;
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
};

export const createVisualizationStore = (options: VisualizationStoreOptions): VisualizationStore => {
  const isEnabled = options.isEnabled ?? (() => true);
  const networkPolicy = options.networkPolicy ?? (() => getVisualizeNetworkPolicy());
  const log = options.log ?? {
    warn: (message: string, error?: Error) => console.warn(`[visualize] ${message}`, error ?? ''),
  };
  const workRoot = path.join(options.dataDir, VISUALIZATION_ROOT_DIR);
  const queues = new Map<string, Promise<void>>();

  const assertSafeId = (sessionId: string): void => {
    if (!VISUALIZATION_SAFE_ID.test(sessionId)) {
      throw new VisualizationStoreError(`Unsafe visualization session id: ${sessionId}`);
    }
  };

  const serialized = async <Value>(sessionId: string, work: () => Promise<Value>): Promise<Value> => {
    const previous = queues.get(sessionId) ?? Promise.resolve();
    const run = previous.then(work, work);
    const tail = run.then(() => undefined, () => undefined);
    queues.set(sessionId, tail);
    try {
      return await run;
    } finally {
      if (queues.get(sessionId) === tail) queues.delete(sessionId);
    }
  };

  const sessionDir = (sessionId: string): string => path.join(workRoot, 'sessions', sessionId);

  const snapshotDir = (sessionId: string): string => path.join(workRoot, 'snapshots', sessionId);

  const snapshotFile = (sessionId: string, snapshotId: string): string => path.join(snapshotDir(sessionId), `${snapshotId}.html`);

  const indexFile = (sessionId: string): string => path.join(snapshotDir(sessionId), 'index.json');

  const keyOf = (entryId: string, refIndex: number): string => `${entryId}:${refIndex}`;

  const readIndex = async (sessionId: string): Promise<SnapshotIndex> => {
    let raw: string;
    try {
      raw = await fs.promises.readFile(indexFile(sessionId), 'utf8');
    } catch (error) {
      if (hasErrorCode(error) && error.code === 'ENOENT') return { version: 1, entries: {} };
      log.warn(`could not read the snapshot index of ${sessionId}`, error instanceof Error ? error : undefined);
      return { version: 1, entries: {} };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      log.warn(`ignored an unreadable snapshot index of ${sessionId}`);
      return { version: 1, entries: {} };
    }
    const result = snapshotIndexSchema.safeParse(parsed);
    if (!result.success) {
      log.warn(`ignored a malformed snapshot index of ${sessionId}`);
      return { version: 1, entries: {} };
    }
    const entries: Record<string, SnapshotRecord> = {};
    for (const [key, record] of Object.entries(result.data.entries)) {
      if (SNAPSHOT_KEY.test(key)) entries[key] = record;
    }
    return { version: 1, entries };
  };

  const writeIndex = async (sessionId: string, index: SnapshotIndex): Promise<void> => {
    await fs.promises.mkdir(snapshotDir(sessionId), { recursive: true, mode: 0o700 });
    writeFileAtomicSync(indexFile(sessionId), JSON.stringify(index));
  };

  const sessionWorkRoot = async (sessionId: string): Promise<string | null> => {
    try {
      const root = path.join(await fs.promises.realpath(workRoot), 'sessions', sessionId);
      const stats = await fs.promises.lstat(sessionDir(sessionId));
      if (stats.isSymbolicLink()) return null;
      const resolved = await fs.promises.realpath(sessionDir(sessionId));
      return resolved === root ? root : null;
    } catch {
      return null;
    }
  };

  const allowedRootsOf = async (sessionId: string, directory: string): Promise<string[]> => {
    const roots: string[] = [];
    for (const candidate of [await sessionWorkRoot(sessionId), await realpathOrNull(directory)]) {
      if (candidate !== null) roots.push(candidate);
    }
    return roots;
  };

  const readSource = async (input: {
    sessionId: string;
    directory: string;
    sourcePath: string;
    scope: 'session' | 'project';
  }): Promise<SourceRead> => {
    const { sourcePath } = input;
    let stats: fs.Stats;
    try {
      stats = await fs.promises.lstat(sourcePath);
    } catch (error) {
      if (hasErrorCode(error) && error.code === 'ENOENT') return { status: 'missing', reason: 'The visualization file no longer exists' };
      return { status: 'invalid', reason: 'The visualization file could not be read' };
    }
    if (stats.isSymbolicLink()) return { status: 'forbidden', reason: 'A visualization file must not be a symbolic link' };
    if (!stats.isFile()) return { status: 'invalid', reason: 'A visualization must be a regular file' };
    let canonical: string;
    try {
      canonical = await fs.promises.realpath(sourcePath);
    } catch {
      return { status: 'missing', reason: 'The visualization file no longer exists' };
    }
    const roots = input.scope === 'session'
      ? [await sessionWorkRoot(input.sessionId)]
      : await allowedRootsOf(input.sessionId, input.directory);
    const available = roots.filter((root): root is string => root !== null);
    if (!available.some((root) => isWithin(root, canonical))) {
      return {
        status: 'forbidden',
        reason: input.scope === 'session'
          ? 'The visualization file is outside the session directory'
          : 'The visualization file is outside the session and project directories',
      };
    }
    if (stats.size > VISUALIZATION_MAX_BYTES) {
      return { status: 'invalid', reason: `A visualization is limited to ${VISUALIZATION_MAX_BYTES} bytes` };
    }
    let bytes: Buffer;
    try {
      const handle = await fs.promises.open(canonical, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      try {
        const opened = await handle.stat();
        if (!opened.isFile() || opened.dev !== stats.dev || opened.ino !== stats.ino) {
          return { status: 'invalid', reason: 'A visualization must be a regular file' };
        }
        if (opened.size > VISUALIZATION_MAX_BYTES) {
          return { status: 'invalid', reason: `A visualization is limited to ${VISUALIZATION_MAX_BYTES} bytes` };
        }
        bytes = await handle.readFile();
      } finally {
        await handle.close();
      }
    } catch {
      return { status: 'missing', reason: 'The visualization file no longer exists' };
    }
    if (bytes.length > VISUALIZATION_MAX_BYTES) {
      return { status: 'invalid', reason: `A visualization is limited to ${VISUALIZATION_MAX_BYTES} bytes` };
    }
    let html: string;
    try {
      html = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return { status: 'invalid', reason: 'A visualization must be UTF-8 text' };
    }
    const validated = validateVisualizationFragment(html);
    if (!validated.ok) return { status: 'invalid', reason: validated.reason };
    const snapshotId = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    return { status: 'read', html, snapshotId };
  };

  const captureSource = async (input: {
    sessionId: string;
    directory: string;
    entryId: string;
    refIndex: number;
    sourcePath: string;
    title: string | undefined;
    mode: VisualizationMode | undefined;
  }): Promise<CaptureOutcome> => {
    const read = await readSource({
      sessionId: input.sessionId,
      directory: input.directory,
      sourcePath: input.sourcePath,
      scope: 'project',
    });
    if (read.status !== 'read') return read;
    await fs.promises.mkdir(snapshotDir(input.sessionId), { recursive: true, mode: 0o700 });
    writeFileAtomicSync(snapshotFile(input.sessionId, read.snapshotId), read.html);
    const record: SnapshotRecord = {
      entryId: input.entryId,
      refIndex: input.refIndex,
      sourcePath: input.sourcePath,
      title: titleOf(input.title, input.sourcePath),
      mode: input.mode ?? 'regular',
      snapshotId: read.snapshotId,
    };
    return { status: 'captured', record };
  };

  const storeRecord = async (sessionId: string, record: SnapshotRecord): Promise<void> => {
    const index = await readIndex(sessionId);
    index.entries[keyOf(record.entryId, record.refIndex)] = record;
    await writeIndex(sessionId, index);
  };

  const inlineImages = async (
    html: string,
    directory: string,
    sessionId: string,
  ): Promise<{ html: string; hiddenImages: Array<{ src: string; reason: string }> }> => {
    const sessionRoot = await sessionWorkRoot(sessionId);
    const { images } = await fitRenderPageImages(html, (source) => inspectLocalImage({
      source,
      directory,
      fsPromises: fs.promises,
      path,
    }).catch((error: Error) => {
      log.warn(`could not inspect a local image of ${directory}`, error);
      return { status: 'error' as const };
    }));
    const dataUrls = new Map<string, string>();
    const hiddenImages: Array<{ src: string; reason: string }> = [];
    for (const image of images) {
      if (image.status !== 'ready') {
        hiddenImages.push({ src: image.source, reason: hiddenReasonOf(image.status) });
        continue;
      }
      if (image.outsideWorkspace && (sessionRoot === null || !isWithin(sessionRoot, image.path))) {
        hiddenImages.push({ src: image.source, reason: 'outside-workspace' });
        continue;
      }
      const dataUrl = await readImageDataUrl(image.path);
      if (dataUrl === null) {
        hiddenImages.push({ src: image.source, reason: 'unreadable' });
        continue;
      }
      dataUrls.set(image.source, dataUrl);
    }
    let inlined = '';
    let cursor = 0;
    for (const match of renderPageImageMatches(html)) {
      const dataUrl = dataUrls.get(match.source);
      if (dataUrl === undefined) continue;
      inlined += html.slice(cursor, match.start) + dataUrl;
      cursor = match.end;
    }
    return { html: inlined + html.slice(cursor), hiddenImages };
  };

  const readyResponse = async (
    sessionId: string,
    record: Pick<SnapshotRecord, 'sourcePath' | 'title' | 'mode' | 'snapshotId'>,
    directory: string,
    preloadedHtml?: string,
  ): Promise<VisualizationResolveResult> => {
    let html: string;
    if (preloadedHtml !== undefined) {
      html = preloadedHtml;
    } else {
      try {
        html = await fs.promises.readFile(snapshotFile(sessionId, record.snapshotId), 'utf8');
      } catch {
        return { status: 'missing', reason: 'The saved snapshot is no longer on disk' };
      }
    }
    const policy = networkPolicy();
    const scripts = prepareVizScripts(html, policy.offlineOnly);
    if (!scripts.ok) return { status: 'invalid', reason: scripts.reason };
    const inlined = await inlineImages(html, directory, sessionId);
    const response: Extract<VisualizationResolveResponse, { status: 'ready' }> = {
      status: 'ready',
      html: inlined.html,
      title: record.title,
      mode: record.mode,
      sourcePath: record.sourcePath,
      snapshotId: record.snapshotId,
      offlineOnly: policy.offlineOnly,
      vizAssetsVersion: VIZ_ASSETS_VERSION,
    };
    if (inlined.hiddenImages.length > 0) response.hiddenImages = inlined.hiddenImages;
    return response;
  };

  const ensureSessionWorkDir = async (sessionId: string): Promise<string> => {
    assertSafeId(sessionId);
    const directory = sessionDir(sessionId);
    await fs.promises.mkdir(directory, { recursive: true, mode: 0o700 });
    return directory;
  };

  const captureTurnSnapshots = async (input: VisualizationCaptureInput): Promise<void> => {
    assertSafeId(input.sessionId);
    const { sessionId, directory } = input;
    await serialized(sessionId, async () => {
      const index = await readIndex(sessionId);
      let added = false;
      for (const message of input.messages) {
        if (!VISUALIZATION_SAFE_ID.test(message.entryId)) continue;
        for (const ref of extractVisualizationRefsFromBlocks(textBlocksOf(message.content))) {
          const key = keyOf(message.entryId, ref.refIndex);
          if (index.entries[key] !== undefined) continue;
          const outcome = await captureSource({
            sessionId,
            directory,
            entryId: message.entryId,
            refIndex: ref.refIndex,
            sourcePath: ref.path,
            title: ref.title,
            mode: ref.mode,
          });
          if (outcome.status !== 'captured') {
            log.warn(`skipped a visualization of ${sessionId} at ${ref.path}: ${outcome.reason}`);
            continue;
          }
          index.entries[key] = outcome.record;
          added = true;
        }
      }
      if (added) await writeIndex(sessionId, index);
    });
  };

  const cloneSnapshotsForFork = async (
    fromSessionId: string,
    toSessionId: string,
    entryIdRemap?: ReadonlyMap<string, string> | null,
  ): Promise<void> => {
    assertSafeId(fromSessionId);
    assertSafeId(toSessionId);
    if (fromSessionId === toSessionId) return;
    await serialized(toSessionId, async () => {
      const sourceIndex = await readIndex(fromSessionId);
      const remapped = Object.values(sourceIndex.entries).flatMap((record) => {
        const entryId = entryIdRemap ? entryIdRemap.get(record.entryId) : record.entryId;
        if (entryId === undefined) return [];
        return [{ ...record, entryId }];
      });
      const available = remapped.filter((record) => fs.existsSync(snapshotFile(fromSessionId, record.snapshotId)));
      if (available.length === 0) return;
      const index = await readIndex(toSessionId);
      await fs.promises.mkdir(snapshotDir(toSessionId), { recursive: true, mode: 0o700 });
      for (const record of available) {
        const sourceFile = snapshotFile(fromSessionId, record.snapshotId);
        const targetFile = snapshotFile(toSessionId, record.snapshotId);
        try {
          if (!fs.existsSync(targetFile)) await fs.promises.copyFile(sourceFile, targetFile);
        } catch (error) {
          log.warn(`skipped a snapshot of ${toSessionId} at ${record.sourcePath}`, error instanceof Error ? error : undefined);
          continue;
        }
        index.entries[keyOf(record.entryId, record.refIndex)] = record;
      }
      await writeIndex(toSessionId, index);
    });
  };

  const resolveForMessage = async (input: VisualizationResolveInput): Promise<VisualizationResolveResult> => {
    assertSafeId(input.sessionId);
    if (!isEnabled()) return { status: 'disabled', reason: 'The visualize plugin is turned off' };
    const directory = await realpathOrNull(await options.sessions.directoryOf(input.sessionId) ?? '');
    if (directory === null || directory !== await realpathOrNull(input.directory)) {
      return { status: 'forbidden', reason: 'The directory does not belong to this session' };
    }
    const index = await readIndex(input.sessionId);
    const existing = index.entries[keyOf(input.entryId, input.refIndex)];
    if (existing !== undefined) {
      if (existing.sourcePath !== input.path) {
        throw new VisualizationStoreError('The reference does not match the saved snapshot');
      }
      return readyResponse(input.sessionId, existing, directory);
    }
    if (!VISUALIZATION_SAFE_ID.test(input.entryId)) {
      throw new VisualizationStoreError(`Unsafe visualization entry id: ${input.entryId}`);
    }
    const message = await options.sessions.readMessageByEntryId(directory, input.sessionId, input.entryId);
    if (message === null || !('role' in message) || message.role !== 'assistant') {
      throw new VisualizationStoreError('The message that named this visualization does not exist');
    }
    const refs = extractVisualizationRefsFromBlocks(textBlocksOfMessage(message));
    const ref = refs[input.refIndex];
    if (ref === undefined || ref.path !== input.path) {
      throw new VisualizationStoreError('The reference does not match the message');
    }
    const outcome = await serialized(input.sessionId, async (): Promise<{ status: 'settled'; record: SnapshotRecord } | CaptureOutcome> => {
      const current = (await readIndex(input.sessionId)).entries[keyOf(input.entryId, input.refIndex)];
      if (current !== undefined) return { status: 'settled', record: current };
      const captured = await captureSource({
        sessionId: input.sessionId,
        directory,
        entryId: input.entryId,
        refIndex: input.refIndex,
        sourcePath: ref.path,
        title: input.title ?? ref.title,
        mode: input.mode ?? ref.mode,
      });
      if (captured.status === 'captured') await storeRecord(input.sessionId, captured.record);
      return captured;
    });
    if (outcome.status === 'settled') {
      if (outcome.record.sourcePath !== input.path) throw new VisualizationStoreError('The reference does not match the saved snapshot');
      return readyResponse(input.sessionId, outcome.record, directory);
    }
    if (outcome.status === 'forbidden') throw new VisualizationStoreError(outcome.reason);
    if (outcome.status !== 'captured') return { status: outcome.status, reason: outcome.reason };
    return readyResponse(input.sessionId, outcome.record, directory);
  };

  const previewSource = async (input: VisualizationPreviewInput): Promise<VisualizationResolveResult> => {
    assertSafeId(input.sessionId);
    if (!isEnabled()) return { status: 'disabled', reason: 'The visualize plugin is turned off' };
    const directory = await realpathOrNull(await options.sessions.directoryOf(input.sessionId) ?? '');
    if (directory === null || directory !== await realpathOrNull(input.directory)) {
      return { status: 'forbidden', reason: 'The directory does not belong to this session' };
    }
    const read = await readSource({
      sessionId: input.sessionId,
      directory,
      sourcePath: input.path,
      scope: 'session',
    });
    if (read.status !== 'read') return { status: read.status, reason: read.reason };
    return readyResponse(
      input.sessionId,
      {
        sourcePath: input.path,
        title: titleOf(input.title, input.path),
        mode: input.mode ?? 'regular',
        snapshotId: read.snapshotId,
      },
      directory,
      read.html,
    );
  };

  const removeSession = async (sessionId: string): Promise<void> => {
    if (!VISUALIZATION_SAFE_ID.test(sessionId)) return;
    await serialized(sessionId, () => Promise.all([
      fs.promises.rm(sessionDir(sessionId), { recursive: true, force: true }),
      fs.promises.rm(snapshotDir(sessionId), { recursive: true, force: true }),
    ]));
  };

  return {
    ensureSessionWorkDir,
    captureTurnSnapshots,
    cloneSnapshotsForFork,
    resolveForMessage,
    previewSource,
    removeSession,
  };
};
