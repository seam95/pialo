import { randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';

import type { BackgroundCommandLogIssue } from '@pialo/contracts';
import { z } from 'zod';

import { sliceUtf8Prefix, sliceUtf8Suffix } from './background-command-log-format.js';
import type {
  BackgroundCommandLogFile,
  BackgroundCommandLogFileState,
  BackgroundCommandLogStorePort,
  LogLineEntry,
  LogLineSliceRequest,
  LogLineSliceResult,
} from './background-command-log.js';

export const DEFAULT_MAX_COMMAND_LOG_BYTES = 64 * 1024 * 1024;
export const DEFAULT_MAX_SESSION_LOG_BYTES = 256 * 1024 * 1024;
export const DEFAULT_MAX_PENDING_LOG_BYTES = 4 * 1024 * 1024;
export const DEFAULT_LOG_RETENTION_MS = 24 * 60 * 60 * 1000;
const INDEX_INTERVAL_BYTES = 64 * 1024;
const DEFAULT_FLUSH_TIMEOUT_MS = 1_000;
const COMMAND_ID_PATTERN = /^bg-[0-9a-f-]{36}$/;
const INSTANCE_MARKER_FILE = 'instance.json';
const OPEN_CREATE_FLAGS = fsConstants.O_WRONLY
  | fsConstants.O_CREAT
  | fsConstants.O_EXCL
  | (fsConstants.O_NOFOLLOW ?? 0);
const OPEN_READ_FLAGS = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);

interface InstanceMarker {
  version: 1;
  host: string;
  pid: number;
  instanceId: string;
}

interface SparseCheckpoint {
  line: number;
  byteOffset: number;
}

interface QueuedChunk {
  data: Buffer;
  lineCount: number;
}

export interface BackgroundCommandLogStoreFs {
  mkdir: typeof fs.mkdir;
  lstat: typeof fs.lstat;
  chmod: typeof fs.chmod;
  open: typeof fs.open;
  readdir: typeof fs.readdir;
  readFile: typeof fs.readFile;
  unlink: typeof fs.unlink;
  rmdir: typeof fs.rmdir;
  rm: typeof fs.rm;
}

const defaultFs: BackgroundCommandLogStoreFs = {
  mkdir: fs.mkdir.bind(fs),
  lstat: fs.lstat.bind(fs),
  chmod: fs.chmod.bind(fs),
  open: fs.open.bind(fs),
  readdir: fs.readdir.bind(fs),
  readFile: fs.readFile.bind(fs),
  unlink: fs.unlink.bind(fs),
  rmdir: fs.rmdir.bind(fs),
  rm: fs.rm.bind(fs),
};

export interface BackgroundCommandLogStoreOptions {
  rootDir: string;
  maxCommandBytes?: number;
  maxSessionBytes?: number;
  maxPendingBytes?: number;
  retentionMs?: number;
  instanceId?: string;
  hostname?: string;
  pid?: number;
  isProcessAlive?: (pid: number) => boolean;
  setTimeout?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  clearTimeout?: (timer: ReturnType<typeof setTimeout>) => void;
  fs?: Partial<BackgroundCommandLogStoreFs>;
  log?: { warn: (message: string, error?: Error) => void };
}

export interface BackgroundCommandLogStore extends BackgroundCommandLogStorePort {
  readonly instanceId: string;
  readonly instanceDir: string;
  markSettled: (sessionId: string, commandId: string) => void;
  disposeSession: (sessionId: string) => Promise<void>;
  shutdown: () => Promise<void>;
  sweepStaleInstances: () => Promise<number>;
  sessionReservedBytes: (sessionId: string) => number;
  totalReservedBytes: () => number;
}

const errorWithCodeSchema = z.object({ code: z.string() });
const instanceMarkerSchema = z.object({
  version: z.literal(1),
  host: z.string(),
  pid: z.number().int().safe().positive(),
  instanceId: z.string(),
});

function errorCodeOf(error: NodeJS.ErrnoException | Error | string): string | undefined {
  const parsed = errorWithCodeSchema.safeParse(error);
  return parsed.success ? parsed.data.code : undefined;
}

function defaultIsProcessAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errorCodeOf(error instanceof Error ? error : String(error)) !== 'ESRCH';
  }
}

function parseInstanceMarker(raw: string, expectedDirName: string): InstanceMarker | null {
  try {
    const parsed = instanceMarkerSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || parsed.data.instanceId !== expectedDirName) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

async function waitWithTimeout(promise: Promise<void>, timeoutMs: number): Promise<boolean> {
  if (timeoutMs <= 0) {
    let finished = false;
    void promise.then(() => { finished = true; }, () => { finished = true; });
    await Promise.resolve();
    return finished;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = await Promise.race([
    promise.then(() => false, () => false),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(true), timeoutMs);
      timer.unref?.();
    }),
  ]);
  if (timer) clearTimeout(timer);
  return !timedOut;
}

export function createBackgroundCommandLogStore(options: BackgroundCommandLogStoreOptions): BackgroundCommandLogStore {
  const fsApi: BackgroundCommandLogStoreFs = { ...defaultFs, ...options.fs };
  const rootDir = path.resolve(options.rootDir);
  const instanceId = options.instanceId ?? `inst-${randomUUID()}`;
  const instanceDir = path.join(rootDir, instanceId);
  const maxCommandBytes = options.maxCommandBytes ?? DEFAULT_MAX_COMMAND_LOG_BYTES;
  const maxSessionBytes = options.maxSessionBytes ?? DEFAULT_MAX_SESSION_LOG_BYTES;
  const maxPendingBytes = options.maxPendingBytes ?? DEFAULT_MAX_PENDING_LOG_BYTES;
  const retentionMs = options.retentionMs ?? DEFAULT_LOG_RETENTION_MS;
  const hostname = options.hostname ?? os.hostname();
  const pid = options.pid ?? process.pid;
  const isProcessAlive = options.isProcessAlive ?? defaultIsProcessAlive;
  const schedule = options.setTimeout ?? ((callback, delayMs) => {
    const timer = setTimeout(callback, delayMs);
    timer.unref?.();
    return timer;
  });
  const cancelTimer = options.clearTimeout ?? ((timer) => clearTimeout(timer));

  const sessionBytes = new Map<string, number>();
  const filesByKey = new Map<string, ManagedLogFile>();
  const retryDeletes = new Set<ManagedLogFile>();
  let instanceDirCreated = false;
  let dirOp: Promise<void> = Promise.resolve();
  let shuttingDown = false;

  const withDirLock = <T>(work: () => Promise<T>): Promise<T> => {
    const run = dirOp.then(work, work);
    dirOp = run.then(() => undefined, () => undefined);
    return run;
  };

  const keyOf = (sessionId: string, commandId: string): string => `${sessionId}\0${commandId}`;

  const addCharge = (sessionId: string, bytes: number): void => {
    if (bytes <= 0) return;
    sessionBytes.set(sessionId, (sessionBytes.get(sessionId) ?? 0) + bytes);
  };

  const releaseCharge = (sessionId: string, bytes: number): void => {
    if (bytes <= 0) return;
    const next = (sessionBytes.get(sessionId) ?? 0) - bytes;
    if (next <= 0) sessionBytes.delete(sessionId);
    else sessionBytes.set(sessionId, next);
  };

  const ensureSafeDir = async (dirPath: string, recursive: boolean): Promise<boolean> => {
    try {
      await fsApi.mkdir(dirPath, { recursive, mode: 0o700 });
    } catch (error) {
      if (errorCodeOf(error instanceof Error ? error : '') !== 'EEXIST') return false;
    }
    const stat = await fsApi.lstat(dirPath);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
    if (process.platform !== 'win32') {
      await fsApi.chmod(dirPath, 0o700);
    }
    return true;
  };

  const writeInstanceMarker = async (): Promise<void> => {
    const markerPath = path.join(instanceDir, INSTANCE_MARKER_FILE);
    const marker: InstanceMarker = { version: 1, host: hostname, pid, instanceId };
    const handle = await fsApi.open(markerPath, OPEN_CREATE_FLAGS, 0o600);
    try {
      await handle.writeFile(JSON.stringify(marker), 'utf8');
    } finally {
      await handle.close();
    }
  };

  const ensureInstanceDir = (): Promise<boolean> => withDirLock(async () => {
    if (instanceDirCreated) return true;
    try {
      if (!(await ensureSafeDir(rootDir, true))) return false;
      try {
        await fsApi.mkdir(instanceDir, { mode: 0o700 });
      } catch (error) {
        if (errorCodeOf(error instanceof Error ? error : '') !== 'EEXIST') return false;
      }
      const stat = await fsApi.lstat(instanceDir);
      if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
      if (process.platform !== 'win32') {
        await fsApi.chmod(instanceDir, 0o700);
      }
      await writeInstanceMarker();
      instanceDirCreated = true;
      return true;
    } catch (error) {
      options.log?.warn('Failed to prepare background command log directory', error instanceof Error ? error : new Error(String(error)));
      return false;
    }
  });

  const removeFileSafely = async (filePath: string): Promise<boolean> => {
    try {
      await fsApi.unlink(filePath);
      return true;
    } catch (error) {
      if (errorCodeOf(error instanceof Error ? error : '') === 'ENOENT') return true;
      return false;
    }
  };

  const cleanupInstanceDirIfEmpty = (): Promise<void> => withDirLock(async () => {
    if (!instanceDirCreated || filesByKey.size > 0 || retryDeletes.size > 0) return;
    const markerPath = path.join(instanceDir, INSTANCE_MARKER_FILE);
    await removeFileSafely(markerPath);
    if (filesByKey.size > 0 || retryDeletes.size > 0) {
      await writeInstanceMarker().catch(() => undefined);
      return;
    }
    try {
      await fsApi.rmdir(instanceDir);
      instanceDirCreated = false;
    } catch {
      await writeInstanceMarker().catch(() => undefined);
      return;
    }
  });

  interface ManagedLogFile extends BackgroundCommandLogFile {
    readonly sessionId: string;
    readonly commandId: string;
    readonly filePath: string;
    scheduleExpiry: () => void;
    retryDelete: () => Promise<void>;
  }

  const createManagedFile = (sessionId: string, commandId: string): ManagedLogFile => {
    const filePath = path.join(instanceDir, `${commandId}.log`);
    const queue: QueuedChunk[] = [];
    const checkpoints: SparseCheckpoint[] = [{ line: 1, byteOffset: 0 }];
    let lastCheckpointOffset = 0;

    let handle: fs.FileHandle | undefined;
    let fileCreated = false;
    let openFailed = false;
    let writeFailed = false;
    let frozen = false;
    let closingRequested = false;
    let disposed = false;
    let expired = false;
    let deleted = false;

    let issue: BackgroundCommandLogIssue | undefined;
    let pendingBytes = 0;
    let reservedBytes = 0;
    let committedBytes = 0;
    let committedLines = 0;
    let pumpTask: Promise<void> | undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    let deleteTask: Promise<void> | undefined;

    const releaseBytes = (bytes: number): void => {
      if (bytes <= 0) return;
      const actual = Math.min(bytes, reservedBytes);
      reservedBytes -= actual;
      releaseCharge(sessionId, actual);
    };

    const dropQueued = (): void => {
      let dropped = 0;
      while (queue.length > 0) {
        const chunk = queue.shift();
        if (chunk) dropped += chunk.data.length;
      }
      pendingBytes = 0;
      releaseBytes(dropped);
    };

    const closeHandle = async (): Promise<void> => {
      const current = handle;
      handle = undefined;
      if (!current) return;
      try {
        await current.close();
      } catch (error) {
        if (!issue) issue = 'write_failed';
        options.log?.warn('Failed to close background command log file', error instanceof Error ? error : new Error(String(error)));
      }
    };

    const writeAll = async (target: fs.FileHandle, buffer: Buffer): Promise<void> => {
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesWritten } = await target.write(buffer, offset, buffer.length - offset, null);
        if (bytesWritten <= 0) {
          throw new Error('Short write returned 0 bytes');
        }
        offset += bytesWritten;
      }
    };

    const openHandle = async (): Promise<fs.FileHandle | undefined> => {
      if (handle) return handle;
      if (openFailed || writeFailed || disposed || expired) return undefined;
      const ready = await ensureInstanceDir();
      if (!ready || disposed || expired || writeFailed) {
        openFailed = true;
        issue ??= 'write_failed';
        return undefined;
      }
      try {
        const stat = await fsApi.lstat(instanceDir);
        if (!stat.isDirectory() || stat.isSymbolicLink()) {
          openFailed = true;
          issue ??= 'write_failed';
          return undefined;
        }
        const opened = await fsApi.open(filePath, OPEN_CREATE_FLAGS, 0o600);
        if (process.platform !== 'win32') {
          await fsApi.chmod(filePath, 0o600).catch(() => undefined);
        }
        fileCreated = true;
        handle = opened;
        return opened;
      } catch (error) {
        openFailed = true;
        issue ??= 'write_failed';
        options.log?.warn('Failed to open background command log file', error instanceof Error ? error : new Error(String(error)));
        return undefined;
      }
    };

    const runPump = async (): Promise<void> => {
      try {
        while (queue.length > 0 && !writeFailed && !openFailed && !disposed && !expired) {
          const target = await openHandle();
          if (!target || disposed || expired || writeFailed) {
            dropQueued();
            break;
          }
          const chunk = queue.shift();
          if (!chunk) continue;
          pendingBytes = Math.max(0, pendingBytes - chunk.data.length);
          try {
            await writeAll(target, chunk.data);
            committedBytes += chunk.data.length;
            committedLines += chunk.lineCount;
            if (
              chunk.lineCount > 0
              && chunk.data.length > 0
              && chunk.data[chunk.data.length - 1] === 0x0a
              && committedBytes - lastCheckpointOffset >= INDEX_INTERVAL_BYTES
            ) {
              checkpoints.push({ line: committedLines + 1, byteOffset: committedBytes });
              lastCheckpointOffset = committedBytes;
            }
          } catch (error) {
            writeFailed = true;
            issue ??= 'write_failed';
            dropQueued();
            options.log?.warn('Failed to write background command log file', error instanceof Error ? error : new Error(String(error)));
            break;
          }
        }
      } finally {
        if (writeFailed || openFailed || frozen || closingRequested || disposed || expired) {
          await closeHandle();
        }
      }
    };

    const startPump = (): Promise<void> => {
      if (pumpTask) return pumpTask;
      const task = runPump().finally(() => {
        if (pumpTask === task) pumpTask = undefined;
        if (queue.length > 0 && !writeFailed && !openFailed && !disposed && !expired) {
          void startPump();
        }
      });
      pumpTask = task;
      return task;
    };

    const performDelete = async (): Promise<void> => {
      if (deleted) return;
      if (pumpTask) {
        await waitWithTimeout(pumpTask, DEFAULT_FLUSH_TIMEOUT_MS);
      }
      await closeHandle();
      if (!fileCreated) {
        releaseBytes(reservedBytes);
        deleted = true;
        retryDeletes.delete(managed);
        filesByKey.delete(keyOf(sessionId, commandId));
        return;
      }
      const removed = await removeFileSafely(filePath);
      if (removed) {
        releaseBytes(reservedBytes);
        deleted = true;
        retryDeletes.delete(managed);
        filesByKey.delete(keyOf(sessionId, commandId));
        await cleanupInstanceDirIfEmpty();
      } else {
        retryDeletes.add(managed);
      }
    };

    const retryDelete = (): Promise<void> => {
      if (deleted) return Promise.resolve();
      deleteTask ??= performDelete().finally(() => { deleteTask = undefined; });
      return deleteTask;
    };

    const expire = (): void => {
      if (expired || disposed) return;
      if (expiryTimer) {
        cancelTimer(expiryTimer);
        expiryTimer = undefined;
      }
      expired = true;
      frozen = true;
      closingRequested = true;
      dropQueued();
      void retryDelete();
    };

    const scheduleExpiry = (): void => {
      if (expired || disposed || expiryTimer) return;
      expiryTimer = schedule(expire, retentionMs);
    };

    const checkpointForLine = (targetLine: number, strictBefore: boolean): SparseCheckpoint => {
      let chosen: SparseCheckpoint = checkpoints[0] ?? { line: 1, byteOffset: 0 };
      for (let index = 1; index < checkpoints.length; index += 1) {
        const candidate = checkpoints[index];
        if (!candidate) break;
        const ok = strictBefore ? candidate.line < targetLine : candidate.line <= targetLine;
        if (!ok) break;
        chosen = candidate;
      }
      return chosen;
    };

    const managed: ManagedLogFile = {
      sessionId,
      commandId,
      filePath,
      scheduleExpiry,
      retryDelete,
      write: (data, lineCount) => {
        if (data.length === 0 || frozen || closingRequested || writeFailed || openFailed || disposed || expired || shuttingDown) {
          return;
        }
        if (reservedBytes + data.length > maxCommandBytes) {
          frozen = true;
          issue ??= 'command_limit';
          void startPump();
          return;
        }
        if ((sessionBytes.get(sessionId) ?? 0) + data.length > maxSessionBytes) {
          frozen = true;
          issue ??= 'session_limit';
          void startPump();
          return;
        }
        if (pendingBytes + data.length > maxPendingBytes) {
          writeFailed = true;
          issue = 'write_failed';
          dropQueued();
          void startPump();
          return;
        }
        reservedBytes += data.length;
        addCharge(sessionId, data.length);
        pendingBytes += data.length;
        queue.push({ data, lineCount });
        void startPump();
      },
      flush: async (timeoutMs = DEFAULT_FLUSH_TIMEOUT_MS) => {
        if (disposed || expired) return;
        const task = pumpTask;
        if (task) {
          await waitWithTimeout(task, timeoutMs);
        }
      },
      finish: async (timeoutMs = DEFAULT_FLUSH_TIMEOUT_MS) => {
        closingRequested = true;
        if (disposed || expired) return;
        const task = startPump();
        const completed = await waitWithTimeout(task, timeoutMs);
        if (!completed) {
          writeFailed = true;
          issue ??= 'write_failed';
          dropQueued();
        }
      },
      dispose: async () => {
        if (expiryTimer) {
          cancelTimer(expiryTimer);
          expiryTimer = undefined;
        }
        disposed = true;
        expired = true;
        frozen = true;
        closingRequested = true;
        dropQueued();
        await retryDelete();
      },
      state: (): BackgroundCommandLogFileState => ({
        path: fileCreated && !expired && !disposed && committedBytes > 0 ? filePath : undefined,
        committedLines,
        committedBytes,
        issue,
        expired,
      }),
      readLines: async (request: LogLineSliceRequest): Promise<LogLineSliceResult> => {
        if (!fileCreated || expired || disposed || committedBytes === 0) {
          return { lines: [] };
        }
        const upperBound = committedBytes;
        const checkpoint = request.beforeLine !== undefined
          ? checkpointForLine(request.beforeLine, true)
          : checkpointForLine(request.fromLine ?? 1, false);

        const targetStart = request.fromLine ?? 1;
        const targetEnd = request.beforeLine !== undefined ? request.beforeLine - 1 : Number.POSITIVE_INFINITY;
        if (request.beforeLine !== undefined && targetEnd < 1) return { lines: [] };

        let readHandle: fs.FileHandle;
        try {
          readHandle = await fsApi.open(filePath, OPEN_READ_FLAGS);
        } catch (error) {
          if (errorCodeOf(error instanceof Error ? error : '') === 'ENOENT') {
            return { lines: [] };
          }
          throw error;
        }
        try {
          const stream = readHandle.createReadStream({
            start: checkpoint.byteOffset,
            end: upperBound - 1,
            autoClose: false,
          });
          const decoder = new StringDecoder('utf8');
          let currentLine = checkpoint.line;
          let carry = '';
          const collected: LogLineEntry[] = [];
          let usedBytes = 0;
          let truncatedLine = false;
          let stopReading = false;

          const consumeLine = (lineText: string): void => {
            const lineNum = currentLine;
            currentLine += 1;
            if (request.fromLine !== undefined) {
              if (lineNum < targetStart) return;
              const lineBytes = Buffer.byteLength(lineText, 'utf8');
              const cost = lineBytes + (collected.length > 0 ? 1 : 0);
              if (collected.length >= request.limit || (collected.length > 0 && usedBytes + cost > request.maxBytes)) {
                stopReading = true;
                return;
              }
              if (collected.length === 0 && lineBytes > request.maxBytes) {
                const clipped = sliceUtf8Prefix(lineText, request.maxBytes);
                collected.push({ lineNumber: lineNum, text: clipped, bytes: Buffer.byteLength(clipped, 'utf8') });
                truncatedLine = true;
                stopReading = true;
                return;
              }
              collected.push({ lineNumber: lineNum, text: lineText, bytes: lineBytes });
              usedBytes += cost;
              if (collected.length >= request.limit) stopReading = true;
              return;
            }
            if (lineNum > targetEnd) {
              stopReading = true;
              return;
            }
            const lineBytes = Buffer.byteLength(lineText, 'utf8');
            collected.push({ lineNumber: lineNum, text: lineText, bytes: lineBytes });
            usedBytes += lineBytes + (collected.length > 1 ? 1 : 0);
            while (collected.length > 1 && (collected.length > request.limit || usedBytes > request.maxBytes)) {
              const dropped = collected.shift();
              if (dropped) usedBytes -= dropped.bytes + 1;
            }
            if (collected.length === 1 && collected[0] && collected[0].bytes > request.maxBytes) {
              if (request.allowPartialSingleLine === false) {
                collected.length = 0;
                usedBytes = 0;
                truncatedLine = true;
              } else {
                const clipped = sliceUtf8Suffix(collected[0].text, request.maxBytes);
                const clippedBytes = Buffer.byteLength(clipped, 'utf8');
                collected[0] = { lineNumber: collected[0].lineNumber, text: clipped, bytes: clippedBytes };
                usedBytes = clippedBytes;
                truncatedLine = true;
              }
            }
            if (lineNum === targetEnd) {
              stopReading = true;
            }
          };

          const consumeText = (chunkText: string): void => {
            if (chunkText.length === 0 || stopReading) return;
            const combined = carry + chunkText;
            let start = 0;
            while (!stopReading) {
              const nl = combined.indexOf('\n', start);
              if (nl === -1) break;
              consumeLine(combined.slice(start, nl));
              start = nl + 1;
            }
            carry = stopReading ? '' : combined.slice(start);
          };

          for await (const rawChunk of stream) {
            consumeText(decoder.write(Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk)));
            if (stopReading) break;
          }
          if (!stopReading) {
            consumeText(decoder.end());
          }
          if (!stopReading && carry.length > 0) {
            consumeLine(carry);
          }

          return truncatedLine ? { lines: collected, truncatedLine: true } : { lines: collected };
        } finally {
          await readHandle.close();
        }
      },
    };

    return managed;
  };

  return {
    instanceId,
    instanceDir,
    openFile: (sessionId, commandId) => {
      if (shuttingDown || !COMMAND_ID_PATTERN.test(commandId)) return null;
      const key = keyOf(sessionId, commandId);
      const existing = filesByKey.get(key);
      if (existing) return existing;
      const created = createManagedFile(sessionId, commandId);
      filesByKey.set(key, created);
      return created;
    },
    markSettled: (sessionId, commandId) => {
      filesByKey.get(keyOf(sessionId, commandId))?.scheduleExpiry();
    },
    disposeSession: async (sessionId) => {
      const targets = new Set<ManagedLogFile>();
      for (const file of filesByKey.values()) {
        if (file.sessionId === sessionId) targets.add(file);
      }
      for (const file of retryDeletes) {
        if (file.sessionId === sessionId) targets.add(file);
      }
      await Promise.all([...targets].map((file) => file.dispose()));
      await cleanupInstanceDirIfEmpty();
    },
    shutdown: async () => {
      shuttingDown = true;
      const targets = new Set<ManagedLogFile>([...filesByKey.values(), ...retryDeletes]);
      await Promise.all([...targets].map((file) => file.dispose()));
      await cleanupInstanceDirIfEmpty();
    },
    sweepStaleInstances: async () => {
      let entries: string[];
      try {
        entries = await fsApi.readdir(rootDir);
      } catch (error) {
        if (errorCodeOf(error instanceof Error ? error : '') === 'ENOENT') return 0;
        return 0;
      }
      let removed = 0;
      for (const name of entries) {
        if (name === instanceId) continue;
        const candidateDir = path.join(rootDir, name);
        let dirStat: Awaited<ReturnType<typeof fs.lstat>>;
        try {
          dirStat = await fsApi.lstat(candidateDir);
        } catch {
          continue;
        }
        if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) continue;
        const markerPath = path.join(candidateDir, INSTANCE_MARKER_FILE);
        let markerStat: Awaited<ReturnType<typeof fs.lstat>>;
        try {
          markerStat = await fsApi.lstat(markerPath);
        } catch {
          continue;
        }
        if (!markerStat.isFile() || markerStat.isSymbolicLink()) continue;
        let raw: string;
        try {
          raw = await fsApi.readFile(markerPath, 'utf8');
        } catch {
          continue;
        }
        const marker = parseInstanceMarker(raw, name);
        if (!marker || marker.host !== hostname) continue;
        if (isProcessAlive(marker.pid)) continue;
        try {
          await fsApi.rm(candidateDir, { recursive: true, force: true });
          removed += 1;
        } catch {
          continue;
        }
      }
      return removed;
    },
    sessionReservedBytes: (sessionId) => sessionBytes.get(sessionId) ?? 0,
    totalReservedBytes: () => [...sessionBytes.values()].reduce((sum, value) => sum + value, 0),
  };
}

export function createBackgroundCommandLogStoreForHost(
  dataDir: string,
  log?: { warn: (message: string, error?: Error) => void },
): BackgroundCommandLogStore {
  const storeOptions: BackgroundCommandLogStoreOptions = {
    rootDir: path.join(dataDir, 'background-command-logs'),
  };
  if (log) storeOptions.log = log;
  const store = createBackgroundCommandLogStore(storeOptions);
  void store.sweepStaleInstances().catch((error: Error) => {
    log?.warn('Failed to sweep stale background command logs', error);
  });
  return store;
}
