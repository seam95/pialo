import fs from 'node:fs';
import path from 'node:path';

import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type {
  CatalogRefreshResult,
  GithubSkillDiscoveryMode,
  GithubSkillScanResult,
  ManagedSkillView,
  McpImportRunResult,
  McpScanCandidate,
  McpScanResult,
  SkillImportCandidate,
  SkillImportRunResult,
  SkillScanResult,
  SkillUpdateCheckItem,
  SkillUpdateFromSourceResult,
  SkillUpdatesCheckResult,
  WireJson,
  WsMethodName,
} from '@pialo/contracts';
import { skillImportSlug } from '@pialo/contracts';

import { PiHostError } from './errors.js';
import {
  scanExternalMcpSources,
  type McpScanCandidateInternal,
} from './external-mcp-scan.js';
import {
  scanExternalSkillSources,
  type SkillScanCandidateInternal,
} from './external-skill-scan.js';
import {
  checkoutGithubSkillDirectories,
  fetchGithubSkillDirectory,
  isPinnedCommit,
  listRemoteCommit,
  removeGithubWorkspace,
  scanGithubSkillWorkspace,
  sweepStaleGithubWorkspaces,
  type GithubScanCandidate,
  type GithubScanOptions,
  type GithubTransportPolicy,
} from './github-skill-source.js';
import type { McpConfigRuntime } from './mcp-config.js';
import type { ProjectTrustRuntime } from './project-trust.js';
import { hashSkillDirectory, type SkillSourceRecord, type SkillSourcesStore } from './skill-sources-store.js';
import type { SkillsStore } from './skills-store.js';

const SCAN_TTL_MS = 10 * 60 * 1000;
const MAX_ACTIVE_REMOTE_SCANS = 8;
const MAX_DOCUMENT_BYTES = 128 * 1024;
const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 16 * 1024 * 1024;
const MAX_FILES = 256;
const UPDATE_CHECK_CONCURRENCY = 4;

export const IMPORT_METHODS: ReadonlySet<WsMethodName> = new Set<WsMethodName>([
  'import.scanSkills',
  'import.scanGithubSkills',
  'import.runSkills',
  'import.checkSkillUpdates',
  'import.updateSkillFromSource',
  'import.scanMcp',
  'import.runMcp',
]);

interface StoredGithubScan {
  repository: string;
  ref: string;
  commit: string;
  subpath: string | null;
  discoveryMode: GithubSkillDiscoveryMode;
  tempDir: string;
  warnings: string[];
  truncated: boolean;
  totalCount: number;
  candidates: Map<string, GithubScanCandidate>;
}

interface StoredScan {
  kind: 'skills' | 'github' | 'mcp';
  clientKey: string;
  directory: string | null;
  createdAt: number;
  skillCandidates: Map<string, SkillScanCandidateInternal>;
  github: StoredGithubScan | null;
  mcpCandidates: Map<string, McpScanCandidateInternal>;
}

export interface ImportRoutesDependencies {
  agentDir: string;
  home?: string;
  env?: NodeJS.ProcessEnv;
  trust: ProjectTrustRuntime;
  skills: SkillsStore;
  sources: SkillSourcesStore;
  mcp: McpConfigRuntime;
  refreshCatalog: (scope: 'global' | 'project', directory: string | null) => Promise<CatalogRefreshResult>;
  publishCatalogChanged: (scope: 'global' | 'project', directory: string | null) => void;
  githubTransport?: GithubTransportPolicy;
}

export interface ImportRoutes {
  handles: (method: WsMethodName) => boolean;
  handleRequest: (method: WsMethodName, params: WireJson, clientKey?: string) => Promise<WireJson>;
  dispose: () => void;
}

const scanSchema = z.object({ directory: z.string().min(1).optional() });
const githubScanSchema = z.object({
  source: z.string().min(1),
  directory: z.string().min(1).optional(),
});
const runSchema = z.object({
  scanId: z.string().min(1),
  candidateIds: z.array(z.string().min(1)).max(256),
  scope: z.enum(['user', 'project']),
  directory: z.string().min(1).optional(),
});
const updateSchema = z.object({
  id: z.string().min(1),
  scope: z.enum(['user', 'project']),
  directory: z.string().min(1).optional(),
  overwriteLocalChanges: z.boolean().optional(),
});

function parse<Schema extends z.ZodType>(schema: Schema, params: WireJson): z.infer<Schema> {
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    throw new PiHostError('INVALID_PARAMS', parsed.error.issues.map((issue) => issue.message).join('; '));
  }
  return parsed.data;
}

function wire<Value>(value: Value): WireJson {
  // SAFETY: both results contain only JSON primitives and contract records.
  return value as WireJson;
}

function normalizeDirectory(directory: string): string {
  try {
    return fs.realpathSync(directory);
  } catch {
    return path.resolve(directory);
  }
}

function managedRoot(scope: 'user' | 'project', directory: string | undefined, agentDir: string): string {
  if (scope === 'user') return path.join(agentDir, 'skills');
  if (directory === undefined) throw new PiHostError('INVALID_PARAMS', 'A project directory is required');
  return path.join(normalizeDirectory(directory), '.pi', 'skills');
}

function managedRootForScan(directory: string | undefined, agentDir: string): string {
  return directory === undefined ? path.join(agentDir, 'skills') : path.join(normalizeDirectory(directory), '.pi', 'skills');
}

function slugOf(name: string): string {
  const slug = skillImportSlug(name);
  if (slug.length === 0) throw new PiHostError('INVALID_PARAMS', `Cannot derive a slug from ${name}`);
  return slug;
}

function versionOf(filePath: string): string {
  const stat = fs.statSync(filePath);
  return `${stat.mtimeMs}:${stat.size}`;
}

function copyTree(sourceDirectory: string, staging: string): void {
  let files = 0;
  let total = 0;
  const walk = (source: string, relative: string): void => {
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const sourcePath = path.join(source, entry.name);
      const nextRelative = relative === '' ? entry.name : path.join(relative, entry.name);
      if (entry.isDirectory()) {
        fs.mkdirSync(path.join(staging, nextRelative), { recursive: true, mode: 0o700 });
        walk(sourcePath, nextRelative);
        continue;
      }
      if (!entry.isFile()) continue;
      files += 1;
      if (files > MAX_FILES) throw new PiHostError('INVALID_PARAMS', 'The skill has more than 256 files');
      const stat = fs.statSync(sourcePath);
      if (stat.size > MAX_ATTACHMENT_BYTES) {
        throw new PiHostError('INVALID_PARAMS', `The file ${entry.name} exceeds 2 MiB`);
      }
      if (nextRelative === 'SKILL.md' && stat.size > MAX_DOCUMENT_BYTES) {
        throw new PiHostError('INVALID_PARAMS', 'SKILL.md exceeds 128 KiB');
      }
      total += stat.size;
      if (total > MAX_TOTAL_BYTES) throw new PiHostError('INVALID_PARAMS', 'The skill exceeds 16 MiB');
      fs.copyFileSync(sourcePath, path.join(staging, nextRelative));
    }
  };
  walk(sourceDirectory, '');
}

function copyDocument(source: string, staging: string): void {
  const stat = fs.statSync(source);
  if (!stat.isFile() || stat.size > MAX_DOCUMENT_BYTES) {
    throw new PiHostError('INVALID_PARAMS', 'SKILL.md exceeds 128 KiB');
  }
  fs.copyFileSync(source, path.join(staging, 'SKILL.md'));
}

type CopyCandidateResult =
  | { status: 'imported'; path: string }
  | { status: 'skipped' | 'failed'; reason: string };

function copyCandidate(
  candidate: SkillScanCandidateInternal,
  targetRoot: string,
): CopyCandidateResult {
  const slug = slugOf(candidate.name);
  const target = path.join(targetRoot, slug);
  if (fs.existsSync(target)) return { status: 'skipped', reason: 'A skill with the same name already exists' };

  fs.mkdirSync(targetRoot, { recursive: true, mode: 0o700 });
  const staging = path.join(targetRoot, `.import-${randomUUID()}`);
  fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
  try {
    if (path.basename(candidate.entryPath) === 'SKILL.md') {
      copyTree(candidate.baseDir, staging);
    } else {
      const content = fs.readFileSync(candidate.entryPath, 'utf8');
      if (Buffer.byteLength(content, 'utf8') > MAX_DOCUMENT_BYTES) {
        throw new PiHostError('INVALID_PARAMS', 'SKILL.md exceeds 128 KiB');
      }
      fs.writeFileSync(path.join(staging, 'SKILL.md'), content);
    }
    if (fs.existsSync(target)) {
      fs.rmSync(staging, { recursive: true, force: true });
      return { status: 'skipped', reason: 'A skill with the same name already exists' };
    }
    fs.renameSync(staging, target);
    return { status: 'imported', path: path.join(target, 'SKILL.md') };
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    if (error instanceof PiHostError) return { status: 'failed', reason: error.message };
    return { status: 'failed', reason: error instanceof Error ? error.message : String(error) };
  }
}

function copyGithubCandidate(input: {
  candidate: GithubScanCandidate;
  workspace: string;
  targetRoot: string;
}): CopyCandidateResult {
  const target = path.join(input.targetRoot, input.candidate.slug);
  if (fs.existsSync(target)) return { status: 'skipped', reason: 'A skill with the same name already exists' };

  fs.mkdirSync(input.targetRoot, { recursive: true, mode: 0o700 });
  const staging = path.join(input.targetRoot, `.import-${randomUUID()}`);
  fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
  try {
    if (input.candidate.repoPath === '.') {
      copyDocument(path.join(input.workspace, 'SKILL.md'), staging);
    } else {
      copyTree(path.join(input.workspace, ...input.candidate.repoPath.split('/')), staging);
    }
    if (fs.existsSync(target)) {
      fs.rmSync(staging, { recursive: true, force: true });
      return { status: 'skipped', reason: 'A skill with the same name already exists' };
    }
    fs.renameSync(staging, target);
    return { status: 'imported', path: path.join(target, 'SKILL.md') };
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    if (error instanceof PiHostError) return { status: 'failed', reason: error.message };
    return { status: 'failed', reason: error instanceof Error ? error.message : String(error) };
  }
}

function skillIdOf(scope: 'user' | 'project', slug: string): string {
  return scope === 'user' ? `user:skills/${slug}/SKILL.md` : `project:.pi/skills/${slug}/SKILL.md`;
}

function publicCandidate(input: {
  id: string;
  candidate: SkillScanCandidateInternal;
  root: string;
}): SkillImportCandidate {
  const slug = skillImportSlug(input.candidate.name);
  const result: SkillImportCandidate = {
    id: input.id,
    name: input.candidate.name,
    description: input.candidate.description,
    tool: input.candidate.tool,
    source: input.candidate.source,
    path: input.candidate.path,
  };
  if (slug !== '') {
    result.slug = slug;
    result.alreadyExists = fs.existsSync(path.join(input.root, slug));
  }
  return result;
}

function publicGithubCandidate(input: {
  id: string;
  candidate: GithubScanCandidate;
  scan: StoredGithubScan;
}): SkillImportCandidate {
  const result: SkillImportCandidate = {
    id: input.id,
    name: input.candidate.name,
    description: input.candidate.description,
    tool: 'github',
    source: input.scan.repository,
    path: input.candidate.repoPath,
    slug: input.candidate.slug,
    alreadyExists: input.candidate.alreadyExists,
    repository: input.scan.repository,
    ref: input.scan.ref,
    commit: input.scan.commit,
  };
  if (input.candidate.pluginName !== undefined) result.pluginName = input.candidate.pluginName;
  return result;
}

async function mapWithConcurrency<Value, Result>(
  values: readonly Value[],
  limit: number,
  run: (value: Value) => Promise<Result>,
): Promise<Result[]> {
  const results: Result[] = new Array(values.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, values.length) }, async () => {
    while (cursor < values.length) {
      const index = cursor;
      cursor += 1;
      const value = values[index];
      if (value === undefined) continue;
      results[index] = await run(value);
    }
  });
  await Promise.all(workers);
  return results;
}

function errorOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export function createImportRoutes(dependencies: ImportRoutesDependencies): ImportRoutes {
  const scans = new Map<string, StoredScan>();

  setTimeout(() => {
    sweepStaleGithubWorkspaces();
  }, 0).unref?.();

  const disposeScan = (scan: StoredScan): void => {
    if (scan.github !== null) removeGithubWorkspace(scan.github.tempDir);
  };

  const pruneScans = (): void => {
    const now = Date.now();
    for (const [id, scan] of scans) {
      if (now - scan.createdAt <= SCAN_TTL_MS) continue;
      disposeScan(scan);
      scans.delete(id);
    }
  };

  const evictRemoteScans = (): void => {
    const remote = [...scans.entries()].filter(([, scan]) => scan.github !== null);
    if (remote.length < MAX_ACTIVE_REMOTE_SCANS) return;
    remote.sort((left, right) => left[1].createdAt - right[1].createdAt);
    for (const [id, scan] of remote.slice(0, remote.length - MAX_ACTIVE_REMOTE_SCANS + 1)) {
      disposeScan(scan);
      scans.delete(id);
    }
  };

  const storeScan = (input: {
    kind: StoredScan['kind'];
    clientKey: string;
    directory: string | null;
    skillCandidates?: Map<string, SkillScanCandidateInternal>;
    github?: StoredGithubScan;
    mcpCandidates?: Map<string, McpScanCandidateInternal>;
  }): string => {
    const scanId = randomUUID();
    scans.set(scanId, {
      kind: input.kind,
      clientKey: input.clientKey,
      directory: input.directory,
      createdAt: Date.now(),
      skillCandidates: input.skillCandidates ?? new Map(),
      github: input.github ?? null,
      mcpCandidates: input.mcpCandidates ?? new Map(),
    });
    return scanId;
  };

  const scanSkills = (input: z.infer<typeof scanSchema>, clientKey: string): SkillScanResult => {
    pruneScans();
    const directory = input.directory === undefined ? undefined : normalizeDirectory(input.directory);
    const scanOptions: Parameters<typeof scanExternalSkillSources>[0] = {};
    if (dependencies.home !== undefined) scanOptions.home = dependencies.home;
    if (dependencies.env !== undefined) scanOptions.env = dependencies.env;
    if (directory !== undefined) scanOptions.cwd = directory;
    const scan = scanExternalSkillSources(scanOptions);
    const scanId = storeScan({
      kind: 'skills',
      clientKey,
      directory: directory ?? null,
      skillCandidates: new Map(),
    });
    const stored = scans.get(scanId);
    const root = managedRootForScan(directory, dependencies.agentDir);
    const candidates: SkillImportCandidate[] = [];
    scan.candidates.forEach((candidate, index) => {
      const id = `${scanId}:${index}`;
      stored?.skillCandidates.set(id, candidate);
      candidates.push(publicCandidate({ id, candidate, root }));
    });
    return { scanId, sources: scan.sources, candidates };
  };

  const scanGithub = async (
    input: z.infer<typeof githubScanSchema>,
    clientKey: string,
  ): Promise<GithubSkillScanResult> => {
    pruneScans();
    evictRemoteScans();
    const directory = input.directory === undefined ? undefined : normalizeDirectory(input.directory);
    const scanOptions: GithubScanOptions = { agentDir: dependencies.agentDir };
    if (directory !== undefined) scanOptions.directory = directory;
    if (dependencies.githubTransport !== undefined) scanOptions.transport = dependencies.githubTransport;
    const workspace = await scanGithubSkillWorkspace({ source: input.source, options: scanOptions });
    const storedGithub: StoredGithubScan = {
      repository: workspace.repository,
      ref: workspace.ref,
      commit: workspace.commit,
      subpath: workspace.subpath,
      discoveryMode: workspace.discoveryMode,
      tempDir: workspace.tempDir,
      warnings: workspace.warnings,
      truncated: workspace.truncated,
      totalCount: workspace.totalCount,
      candidates: new Map(),
    };
    const scanId = storeScan({ kind: 'github', clientKey, directory: directory ?? null, github: storedGithub });
    const candidates: SkillImportCandidate[] = [];
    workspace.candidates.forEach((candidate, index) => {
      const id = `${scanId}:${index}`;
      storedGithub.candidates.set(id, candidate);
      candidates.push(publicGithubCandidate({ id, candidate, scan: storedGithub }));
    });
    return {
      scanId,
      repository: workspace.repository,
      ref: workspace.ref,
      commit: workspace.commit,
      subpath: workspace.subpath,
      discoveryMode: workspace.discoveryMode,
      totalCount: workspace.totalCount,
      truncated: workspace.truncated,
      warnings: workspace.warnings,
      candidates,
    };
  };

  const recordGithubImport = async (input: {
    id: string;
    directory: string | null;
    skillPath: string;
    scan: StoredGithubScan;
    candidate: GithubScanCandidate;
  }): Promise<SkillSourceRecord> => {
    const now = Date.now();
    const record: SkillSourceRecord = {
      kind: 'github',
      repository: input.scan.repository,
      ref: input.scan.ref,
      commit: input.scan.commit,
      repoPath: input.candidate.repoPath,
      contentHash: hashSkillDirectory(path.dirname(input.skillPath)),
      importedAt: now,
      updatedAt: now,
    };
    if (input.candidate.pluginName !== undefined) record.pluginName = input.candidate.pluginName;
    await dependencies.sources.upsert({ id: input.id, directory: input.directory, record });
    return record;
  };

  const runGithubSkills = async (input: {
    scan: StoredScan;
    candidateIds: readonly string[];
    scope: 'user' | 'project';
    directory: string | undefined;
    root: string;
    imported: SkillImportRunResult['imported'];
    skipped: SkillImportRunResult['skipped'];
    failed: SkillImportRunResult['failed'];
  }): Promise<void> => {
    const github = input.scan.github;
    if (github === null) return;
    const selected: Array<{ id: string; candidate: GithubScanCandidate }> = [];
    for (const id of input.candidateIds) {
      const candidate = github.candidates.get(id);
      if (candidate === undefined) {
        input.failed.push({ id, name: id, reason: 'The candidate is no longer available' });
        continue;
      }
      selected.push({ id, candidate });
    }
    if (selected.length === 0) return;
    const checkout: Parameters<typeof checkoutGithubSkillDirectories>[0] = {
      tempDir: github.tempDir,
      paths: selected.map((entry) => (entry.candidate.repoPath === '.' ? 'SKILL.md' : entry.candidate.repoPath)),
    };
    if (dependencies.githubTransport !== undefined) checkout.transport = dependencies.githubTransport;
    await checkoutGithubSkillDirectories(checkout);
    for (const entry of selected) {
      const result = copyGithubCandidate({
        candidate: entry.candidate,
        workspace: github.tempDir,
        targetRoot: input.root,
      });
      if (result.status !== 'imported') {
        const problem = { id: entry.id, name: entry.candidate.name, reason: result.reason };
        if (result.status === 'skipped') input.skipped.push(problem);
        else input.failed.push(problem);
        continue;
      }
      const id = skillIdOf(input.scope, entry.candidate.slug);
      const directory = input.scope === 'user' ? null : input.directory ?? null;
      try {
        await recordGithubImport({
          id,
          directory,
          skillPath: result.path,
          scan: github,
          candidate: entry.candidate,
        });
      } catch (error) {
        fs.rmSync(path.dirname(result.path), { recursive: true, force: true });
        input.failed.push({ id: entry.id, name: entry.candidate.name, reason: errorOf(error) });
        continue;
      }
      input.imported.push({ id: entry.id, name: entry.candidate.name, scope: input.scope, path: result.path });
    }
  };

  const runSkills = async (
    input: z.infer<typeof runSchema>,
    clientKey: string,
  ): Promise<SkillImportRunResult> => {
    const scan = scans.get(input.scanId);
    const scope = input.scope;
    const directory = input.directory === undefined ? undefined : normalizeDirectory(input.directory);
    const candidateIds = [...new Set(input.candidateIds)];

    const imported: SkillImportRunResult['imported'] = [];
    const skipped: SkillImportRunResult['skipped'] = [];
    const failed: SkillImportRunResult['failed'] = [];
    const targetDirectory = scope === 'project' ? directory : undefined;

    const rejectAll = (reason: string): void => {
      for (const id of candidateIds) {
        const candidate = scan?.skillCandidates.get(id) ?? scan?.github?.candidates.get(id);
        failed.push({ id, name: candidate?.name ?? id, reason });
      }
    };

    if (!scan || (scan.kind !== 'skills' && scan.kind !== 'github') || scan.clientKey !== clientKey) {
      rejectAll('The scan belongs to another client');
    } else if (scan.directory === null && scope === 'project') {
      rejectAll('A project scan is required');
    } else if (scan.directory !== null && directory !== scan.directory) {
      rejectAll('The scan was made for another directory');
    } else if (scope === 'project' && (directory === undefined || !dependencies.trust.isPiResourceTrusted(directory))) {
      rejectAll('The project resources are not trusted');
    } else {
      const root = scope === 'project' && directory === undefined
        ? null
        : managedRoot(scope, directory, dependencies.agentDir);
      if (root === null) {
        rejectAll('A project directory is required');
      } else if (scan.kind === 'github') {
        await runGithubSkills({
          scan,
          candidateIds,
          scope,
          directory,
          root,
          imported,
          skipped,
          failed,
        });
      } else {
        for (const id of candidateIds) {
          const candidate = scan.skillCandidates.get(id);
          if (!candidate) {
            failed.push({ id, name: id, reason: 'The candidate is no longer available' });
            continue;
          }
          try {
            if (versionOf(candidate.entryPath) !== candidate.version) {
              failed.push({ id, name: candidate.name, reason: 'The source changed since the scan' });
              continue;
            }
            const result = copyCandidate(candidate, root);
            if (result.status === 'imported') {
              imported.push({ id, name: candidate.name, scope, path: result.path });
            } else if (result.status === 'skipped') {
              skipped.push({ id, name: candidate.name, reason: result.reason });
            } else {
              failed.push({ id, name: candidate.name, reason: result.reason });
            }
          } catch (error) {
            failed.push({
              id,
              name: candidate.name,
              reason: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }
    }

    const snapshot = await dependencies.skills.listManaged(targetDirectory);
    let refresh: CatalogRefreshResult = { completed: [], deferred: [], failed: [] };
    if (imported.length > 0) {
      const target = scope === 'user'
        ? { scope: 'global' as const, directory: null }
        : { scope: 'project' as const, directory: targetDirectory ?? null };
      refresh = await dependencies.refreshCatalog(target.scope, target.directory);
      dependencies.publishCatalogChanged(target.scope, target.directory);
    }
    return { imported, skipped, failed, skills: snapshot.skills, refresh };
  };

  const checkSkillUpdates = async (
    input: z.infer<typeof scanSchema>,
  ): Promise<SkillUpdatesCheckResult> => {
    const directory = input.directory === undefined ? undefined : normalizeDirectory(input.directory);
    const checkedAt = Date.now();
    const snapshot = await dependencies.skills.listManaged(directory);
    if (snapshot.sourcesStatus === 'unreadable') {
      const result: SkillUpdatesCheckResult = { checkedAt, sourcesStatus: 'unreadable', items: [] };
      if (snapshot.sourcesError !== undefined) result.sourcesError = snapshot.sourcesError;
      return result;
    }

    const tracked = snapshot.skills.filter((skill) => (
      skill.origin !== undefined && (skill.scope === 'user' || skill.scope === 'project')
    ));
    const groups = new Map<string, { repository: string; ref: string; skills: ManagedSkillView[] }>();
    for (const skill of tracked) {
      const origin = skill.origin;
      if (origin === undefined) continue;
      const key = `${origin.repository}#${origin.ref}`;
      const group = groups.get(key);
      if (group === undefined) groups.set(key, { repository: origin.repository, ref: origin.ref, skills: [skill] });
      else group.skills.push(skill);
    }

    const groupResults = await mapWithConcurrency(
      [...groups.values()],
      UPDATE_CHECK_CONCURRENCY,
      async (group): Promise<{ group: typeof group; latestCommit: string | null; error?: string }> => {
        if (isPinnedCommit(group.ref)) return { group, latestCommit: group.ref };
        try {
          const remote: Parameters<typeof listRemoteCommit>[0] = {
            repository: group.repository,
            ref: group.ref,
          };
          if (dependencies.githubTransport !== undefined) remote.transport = dependencies.githubTransport;
          const latestCommit = await listRemoteCommit(remote);
          if (latestCommit === null) {
            return { group, latestCommit: null, error: 'The tracked branch or tag no longer exists.' };
          }
          return { group, latestCommit };
        } catch (error) {
          return { group, latestCommit: null, error: errorOf(error) };
        }
      },
    );

    const items: SkillUpdateCheckItem[] = [];
    for (const entry of groupResults) {
      for (const skill of entry.group.skills) {
        const origin = skill.origin;
        if (origin === undefined) continue;
        const item: SkillUpdateCheckItem = {
          id: skill.id,
          name: skill.name,
          scope: skill.scope === 'project' ? 'project' : 'user',
          repository: origin.repository,
          ref: origin.ref,
          currentCommit: origin.commit,
          status: 'up-to-date',
        };
        if (entry.error !== undefined) {
          item.status = 'error';
          item.error = entry.error;
        } else if (entry.latestCommit !== null) {
          item.latestCommit = entry.latestCommit;
          item.status = entry.latestCommit === origin.commit ? 'up-to-date' : 'update-available';
        }
        items.push(item);
      }
    }
    return { checkedAt, sourcesStatus: 'ok', items };
  };

  const updateSkillFromSource = async (
    input: z.infer<typeof updateSchema>,
  ): Promise<SkillUpdateFromSourceResult> => {
    const directory = input.directory === undefined ? undefined : normalizeDirectory(input.directory);
    if (input.scope === 'project' && (directory === undefined || !dependencies.trust.isPiResourceTrusted(directory))) {
      throw new PiHostError('INVALID_PARAMS', 'The project resources are not trusted');
    }
    const snapshot = await dependencies.skills.listManaged(directory);
    if (snapshot.sourcesStatus === 'unreadable') {
      throw new PiHostError('INTERNAL_ERROR', snapshot.sourcesError ?? 'The skill source records are unreadable.');
    }
    const skill = snapshot.skills.find((entry) => entry.id === input.id);
    if (skill === undefined) throw new PiHostError('INVALID_PARAMS', `Unknown skill: ${input.id}`);
    if (skill.readOnly) throw new PiHostError('INVALID_PARAMS', 'The skill is read-only');
    if ((skill.scope === 'project' ? 'project' : 'user') !== input.scope) {
      throw new PiHostError('INVALID_PARAMS', 'The skill belongs to another scope');
    }
    const origin = skill.origin;
    if (origin === undefined) throw new PiHostError('INVALID_PARAMS', 'The skill has no tracked GitHub source');
    const root = managedRoot(input.scope, directory, dependencies.agentDir);
    const targetDirectory = path.dirname(skill.path);
    const inside = path.relative(root, targetDirectory);
    if (inside === '' || inside.startsWith('..') || path.isAbsolute(inside)) {
      throw new PiHostError('INVALID_PARAMS', 'The skill is outside its managed root');
    }
    const storeDirectory = input.scope === 'user' ? null : directory ?? null;
    const record = dependencies.sources.lookup(input.id, storeDirectory);
    if (record === undefined) throw new PiHostError('INVALID_PARAMS', 'The skill has no tracked GitHub source');

    if (input.overwriteLocalChanges !== true) {
      let currentHash: string;
      try {
        currentHash = hashSkillDirectory(targetDirectory);
      } catch (error) {
        throw new PiHostError('INVALID_PARAMS', `The skill files cannot be read: ${errorOf(error)}`);
      }
      if (currentHash !== record.contentHash) {
        const remote: Parameters<typeof listRemoteCommit>[0] = {
          repository: record.repository,
          ref: record.ref,
        };
        if (dependencies.githubTransport !== undefined) remote.transport = dependencies.githubTransport;
        const latestCommit = await listRemoteCommit(remote);
        if (latestCommit === null) {
          throw new PiHostError('INVALID_PARAMS', 'The tracked branch or tag no longer exists.');
        }
        return {
          status: 'local-changes-conflict',
          id: input.id,
          name: skill.name,
          currentCommit: record.commit,
          latestCommit,
        };
      }
    }

    const fetchInput: Parameters<typeof fetchGithubSkillDirectory>[0] = {
      repository: record.repository,
      ref: record.ref,
      repoPath: record.repoPath,
    };
    if (dependencies.githubTransport !== undefined) fetchInput.transport = dependencies.githubTransport;
    const fetched = await fetchGithubSkillDirectory(fetchInput);
    try {
      if (fetched.commit === record.commit) {
        return {
          status: 'up-to-date',
          id: input.id,
          name: skill.name,
          commit: record.commit,
          skills: snapshot.skills,
        };
      }

      const staging = path.join(root, `.update-${randomUUID()}`);
      fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
      try {
        if (record.repoPath === '.') copyDocument(path.join(fetched.directory, 'SKILL.md'), staging);
        else copyTree(fetched.directory, staging);
      } catch (error) {
        fs.rmSync(staging, { recursive: true, force: true });
        throw error;
      }

      const backup = path.join(root, `.backup-${randomUUID()}`);
      try {
        fs.renameSync(targetDirectory, backup);
      } catch (error) {
        fs.rmSync(staging, { recursive: true, force: true });
        throw new PiHostError('INTERNAL_ERROR', `The skill directory cannot be replaced: ${errorOf(error)}`);
      }
      try {
        fs.renameSync(staging, targetDirectory);
      } catch (error) {
        fs.renameSync(backup, targetDirectory);
        fs.rmSync(staging, { recursive: true, force: true });
        throw new PiHostError('INTERNAL_ERROR', `The skill directory cannot be replaced: ${errorOf(error)}`);
      }

      const updatedAt = Date.now();
      const nextRecord: SkillSourceRecord = {
        ...record,
        commit: fetched.commit,
        updatedAt,
        contentHash: hashSkillDirectory(targetDirectory),
      };
      try {
        await dependencies.sources.upsert({ id: input.id, directory: storeDirectory, record: nextRecord });
      } catch (error) {
        fs.rmSync(targetDirectory, { recursive: true, force: true });
        fs.renameSync(backup, targetDirectory);
        throw error;
      }
      fs.rmSync(backup, { recursive: true, force: true });

      const target = input.scope === 'user'
        ? { scope: 'global' as const, directory: null }
        : { scope: 'project' as const, directory: directory ?? null };
      const refresh = await dependencies.refreshCatalog(target.scope, target.directory);
      dependencies.publishCatalogChanged(target.scope, target.directory);
      const next = await dependencies.skills.listManaged(directory);
      return {
        status: 'updated',
        id: input.id,
        name: skill.name,
        previousCommit: record.commit,
        commit: fetched.commit,
        skills: next.skills,
        refresh,
      };
    } finally {
      removeGithubWorkspace(fetched.tempDir);
    }
  };

  const scanMcp = (input: z.infer<typeof scanSchema>, clientKey: string): McpScanResult => {
    pruneScans();
    const directory = input.directory === undefined ? undefined : normalizeDirectory(input.directory);
    const scanOptions: Parameters<typeof scanExternalMcpSources>[0] = {};
    if (dependencies.home !== undefined) scanOptions.home = dependencies.home;
    if (dependencies.env !== undefined) scanOptions.env = dependencies.env;
    if (directory !== undefined) scanOptions.cwd = directory;
    const scan = scanExternalMcpSources(scanOptions);
    const scanId = storeScan({ kind: 'mcp', clientKey, directory: directory ?? null });
    const stored = scans.get(scanId);
    const candidates: McpScanCandidate[] = [];
    scan.candidates.forEach((candidate, index) => {
      const id = `${scanId}:${index}`;
      stored?.mcpCandidates.set(id, candidate);
      candidates.push({
        id,
        name: candidate.name,
        tool: candidate.tool,
        source: candidate.source,
        path: candidate.path,
        transport: candidate.transport,
        target: candidate.target,
        risk: [...candidate.risk],
        disabled: candidate.disabled,
      });
    });
    return { scanId, sources: scan.sources, candidates };
  };

  const runMcp = async (
    input: z.infer<typeof runSchema>,
    clientKey: string,
  ): Promise<McpImportRunResult> => {
    const scan = scans.get(input.scanId);
    const scope = input.scope;
    const directory = input.directory === undefined ? undefined : normalizeDirectory(input.directory);
    const candidateIds = [...new Set(input.candidateIds)];
    const imported: McpImportRunResult['imported'] = [];
    const skipped: McpImportRunResult['skipped'] = [];
    const failed: McpImportRunResult['failed'] = [];

    const rejectAll = (reason: string): void => {
      for (const id of candidateIds) {
        const candidate = scan?.mcpCandidates.get(id);
        failed.push({ id, name: candidate?.name ?? id, reason });
      }
    };

    if (!scan || scan.kind !== 'mcp' || scan.clientKey !== clientKey) {
      rejectAll('The scan belongs to another client');
    } else if (scan.directory === null && scope === 'project') {
      rejectAll('A project scan is required');
    } else if (scan.directory !== null && directory !== scan.directory) {
      rejectAll('The scan was made for another directory');
    } else if (scope === 'project' && (directory === undefined || !dependencies.trust.isPiResourceTrusted(directory))) {
      rejectAll('The project resources are not trusted');
    } else {
      for (const id of candidateIds) {
        const candidate = scan.mcpCandidates.get(id);
        if (!candidate) {
          failed.push({ id, name: id, reason: 'The candidate is no longer available' });
          continue;
        }
        try {
          if (versionOf(candidate.filePath) !== candidate.version) {
            failed.push({ id, name: candidate.name, reason: 'The source changed since the scan' });
            continue;
          }
          if (scope === 'project' && (candidate.config.auth !== undefined || candidate.risk.includes('credentials'))) {
            failed.push({ id, name: candidate.name, reason: 'Project imports cannot contain credentials or auth' });
            continue;
          }
          dependencies.mcp.addServer(scope, directory, candidate.name, candidate.config);
          imported.push({ id, name: candidate.name, scope, target: candidate.target });
        } catch (error) {
          if (error instanceof PiHostError && error.code === 'SESSION_CONFLICT') {
            skipped.push({ id, name: candidate.name, reason: 'A server with the same name already exists' });
          } else {
            failed.push({
              id,
              name: candidate.name,
              reason: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }
    }

    if (imported.length > 0) {
      await dependencies.refreshCatalog(
        scope === 'user' ? 'global' : 'project',
        scope === 'user' ? null : directory ?? null,
      );
    }
    return { imported, skipped, failed, status: dependencies.mcp.status(directory) };
  };

  return {
    handles: (method) => IMPORT_METHODS.has(method),
    handleRequest: async (method, params, clientKey = 'local') => {
      if (method === 'import.scanSkills') return wire(scanSkills(parse(scanSchema, params), clientKey));
      if (method === 'import.scanGithubSkills') {
        return wire(await scanGithub(parse(githubScanSchema, params), clientKey));
      }
      if (method === 'import.runSkills') return wire(await runSkills(parse(runSchema, params), clientKey));
      if (method === 'import.checkSkillUpdates') {
        return wire(await checkSkillUpdates(parse(scanSchema, params)));
      }
      if (method === 'import.updateSkillFromSource') {
        return wire(await updateSkillFromSource(parse(updateSchema, params)));
      }
      if (method === 'import.scanMcp') return wire(scanMcp(parse(scanSchema, params), clientKey));
      if (method === 'import.runMcp') return wire(await runMcp(parse(runSchema, params), clientKey));
      throw new PiHostError('UNKNOWN_METHOD', `Unknown import method: ${String(method)}`);
    },
    dispose: () => {
      for (const scan of scans.values()) disposeScan(scan);
      scans.clear();
    },
  };
}
