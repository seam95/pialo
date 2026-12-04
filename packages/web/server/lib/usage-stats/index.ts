import fs from 'node:fs';
import path from 'node:path';

import type { UsageStats, UsageStatsRequest } from '@pialo/contracts';

import { mapLimited } from '../shared/map-limited.js';
import { aggregateUsageStats } from './aggregator.js';
import { extractUsageFromFile, type ExtractedSessionUsage } from './extract.js';

export class UsageStatsProjectNotFoundError extends Error {
  readonly code = 'USAGE_STATS_PROJECT_NOT_FOUND';
}

export class UsageStatsUnavailableError extends Error {
  readonly code = 'USAGE_STATS_UNAVAILABLE';
}

export interface UsageStatsService {
  query: (request: UsageStatsRequest, signal?: AbortSignal) => Promise<UsageStats>;
}

export interface UsageStatsServiceDependencies {
  sessionsRoot: string;
  subagentsRoot: string;
  listProjects: () => Promise<Array<{ id: string; path: string }>>;
  resolvePrimaryWorktreeRoot: (directory: string) => Promise<string | null>;
  extractFile?: typeof extractUsageFromFile;
  now?: () => number;
}

interface Candidate {
  path: string;
  kind: 'session' | 'subagent';
  ownerSessionId: string | null;
  stats: fs.Stats;
}

interface CacheEntry {
  mtimeMs: number;
  size: number;
  ino: number;
  value: ExtractedSessionUsage;
}

const MAX_CONCURRENT_FILE_READS = 8;
const MAX_CACHED_FILES = 5000;
const MAX_WORKTREE_CACHE = 500;
const WORKTREE_CACHE_TTL_MS = 60_000;
const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/;

function isInside(directory: string, root: string): boolean {
  return directory === root || directory.startsWith(`${root}${path.sep}`);
}

function resolved(value: string): string {
  return path.resolve(value);
}

function isMissing(error: Error): boolean {
  return 'code' in error && error.code === 'ENOENT';
}

async function realDirectory(root: string): Promise<string | null> {
  try {
    return await fs.promises.realpath(root);
  } catch (error) {
    if (error instanceof Error && isMissing(error)) return null;
    throw new UsageStatsUnavailableError('The usage transcript directory is unavailable');
  }
}

async function namesOf(directory: string): Promise<string[]> {
  try {
    return await fs.promises.readdir(directory);
  } catch {
    return [];
  }
}

async function collectFromRoot(
  root: string,
  kind: 'session' | 'subagent',
  seen: Set<string>,
  signal: AbortSignal | undefined,
): Promise<Candidate[]> {
  const realRoot = await realDirectory(root);
  if (realRoot === null) return [];
  let rootEntries: fs.Dirent[];
  try {
    rootEntries = await fs.promises.readdir(realRoot, { withFileTypes: true });
  } catch {
    throw new UsageStatsUnavailableError('The usage transcript directory is unavailable');
  }
  const candidates: Candidate[] = [];
  for (const entry of rootEntries) {
    signal?.throwIfAborted();
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    if (kind === 'subagent' && !SAFE_ID.test(entry.name)) continue;
    let directory: string;
    try {
      directory = await fs.promises.realpath(path.join(realRoot, entry.name));
    } catch {
      continue;
    }
    if (!isInside(directory, realRoot) || directory === realRoot) continue;
    const names = await namesOf(directory);
    for (const name of names) {
      signal?.throwIfAborted();
      if (!name.endsWith('.jsonl')) continue;
      let file: string;
      try {
        file = await fs.promises.realpath(path.join(directory, name));
      } catch {
        continue;
      }
      if (!isInside(file, realRoot) || file === realRoot) continue;
      let stats: fs.Stats;
      try {
        stats = await fs.promises.stat(file);
      } catch {
        continue;
      }
      const key = `${stats.dev}:${stats.ino}`;
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push({
        path: file,
        kind,
        ownerSessionId: kind === 'subagent' ? entry.name : null,
        stats,
      });
    }
  }
  return candidates;
}

export function createUsageStatsService(dependencies: UsageStatsServiceDependencies): UsageStatsService {
  const cache = new Map<string, CacheEntry>();
  const worktreeRoots = new Map<string, { root: string | null; at: number }>();
  const worktreeResolves = new Map<string, Promise<string | null>>();
  const extractFile = dependencies.extractFile ?? extractUsageFromFile;
  const now = dependencies.now ?? (() => Date.now());

  const readCached = (key: string): CacheEntry | undefined => {
    const entry = cache.get(key);
    if (entry === undefined) return undefined;
    cache.delete(key);
    cache.set(key, entry);
    return entry;
  };

  const storeCached = (key: string, entry: CacheEntry): void => {
    cache.delete(key);
    cache.set(key, entry);
    while (cache.size > MAX_CACHED_FILES) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  };

  const loadRecord = async (
    candidate: Candidate,
    signal: AbortSignal | undefined,
  ): Promise<ExtractedSessionUsage | null> => {
    signal?.throwIfAborted();
    const cached = readCached(candidate.path);
    if (cached
      && cached.mtimeMs === candidate.stats.mtimeMs
      && cached.size === candidate.stats.size
      && cached.ino === candidate.stats.ino) {
      return cached.value;
    }
    let stats: fs.Stats;
    try {
      stats = await fs.promises.stat(candidate.path);
    } catch {
      return null;
    }
    let value: ExtractedSessionUsage | null;
    try {
      value = await extractFile(candidate.path, {
        kind: candidate.kind,
        ownerSessionId: candidate.ownerSessionId,
        signal,
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      return null;
    }
    if (value === null) return null;
    storeCached(candidate.path, {
      mtimeMs: stats.mtimeMs,
      size: stats.size,
      ino: stats.ino,
      value,
    });
    return value;
  };

  let sharedScan: Promise<ExtractedSessionUsage[]> | null = null;

  const scanRecords = async (signal: AbortSignal | undefined): Promise<ExtractedSessionUsage[]> => {
    signal?.throwIfAborted();
    if (sharedScan === null) {
      const scan = loadRecords(undefined);
      sharedScan = scan;
      scan.then(
        () => { if (sharedScan === scan) sharedScan = null; },
        () => { if (sharedScan === scan) sharedScan = null; },
      );
    }
    const scan = sharedScan;
    if (signal === undefined) return scan;
    let onAbort: (() => void) | undefined;
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      return await Promise.race([scan, aborted]);
    } finally {
      if (onAbort !== undefined) signal.removeEventListener('abort', onAbort);
    }
  };

  const loadRecords = async (
    signal: AbortSignal | undefined,
  ): Promise<ExtractedSessionUsage[]> => {
    const seen = new Set<string>();
    const candidates = [
      ...await collectFromRoot(dependencies.sessionsRoot, 'session', seen, signal),
      ...await collectFromRoot(dependencies.subagentsRoot, 'subagent', seen, signal),
    ];
    const records = await mapLimited(candidates, MAX_CONCURRENT_FILE_READS, async (candidate) => {
      if (candidate === undefined) return null;
      return loadRecord(candidate, signal);
    });
    const present = new Set(candidates.map((candidate) => candidate.path));
    for (const key of cache.keys()) {
      if (!present.has(key)) cache.delete(key);
    }
    return records.flatMap((record) => (record === null ? [] : [record]));
  };

  const worktreeRootOf = async (directory: string): Promise<string | null> => {
    const cached = worktreeRoots.get(directory);
    if (cached !== undefined && now() - cached.at < WORKTREE_CACHE_TTL_MS) {
      worktreeRoots.delete(directory);
      worktreeRoots.set(directory, cached);
      return cached.root;
    }
    const pending = worktreeResolves.get(directory);
    if (pending !== undefined) return pending;
    const resolve = (async (): Promise<string | null> => {
      let exists = false;
      try {
        exists = (await fs.promises.stat(directory)).isDirectory();
      } catch {
        exists = false;
      }
      const root = exists ? await dependencies.resolvePrimaryWorktreeRoot(directory) : null;
      worktreeRoots.delete(directory);
      worktreeRoots.set(directory, { root, at: now() });
      while (worktreeRoots.size > MAX_WORKTREE_CACHE) {
        const oldest = worktreeRoots.keys().next().value;
        if (oldest === undefined) break;
        worktreeRoots.delete(oldest);
      }
      return root;
    })();
    worktreeResolves.set(directory, resolve);
    try {
      return await resolve;
    } finally {
      worktreeResolves.delete(directory);
    }
  };

  const belongsTo = async (cwd: string, target: string): Promise<boolean> => {
    if (cwd.length === 0) return false;
    const directory = resolved(cwd);
    if (isInside(directory, target)) return true;
    const root = await worktreeRootOf(directory);
    return root !== null && resolved(root) === target;
  };

  const filterByProject = async (
    records: readonly ExtractedSessionUsage[],
    target: string,
  ): Promise<ExtractedSessionUsage[]> => {
    const sessionCwds = new Map<string, string>();
    for (const record of records) {
      if (record.kind === 'session') sessionCwds.set(record.sessionId, record.cwd);
    }
    const decisions = await Promise.all(records.map(async (record) => {
      const cwd = record.kind === 'subagent' && record.ownerSessionId !== null
        ? sessionCwds.get(record.ownerSessionId) ?? record.cwd
        : record.cwd;
      return belongsTo(cwd, target);
    }));
    return records.filter((_, index) => decisions[index] === true);
  };

  return {
    query: async (request, signal) => {
      let target: string | null = null;
      if (request.projectId !== undefined) {
        const projects = await dependencies.listProjects();
        const project = projects.find((candidate) => candidate.id === request.projectId);
        if (project === undefined) {
          throw new UsageStatsProjectNotFoundError(`Unknown project: ${request.projectId}`);
        }
        target = resolved(project.path);
      }
      const records = await scanRecords(signal);
      const scoped = target === null ? records : await filterByProject(records, target);
      return aggregateUsageStats(scoped, {
        from: request.from,
        to: request.to ?? now(),
        timezone: request.timezone,
        tools: request.tools ?? 'none',
      });
    },
  };
}
