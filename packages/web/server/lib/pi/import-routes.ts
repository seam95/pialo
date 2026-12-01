import fs from 'node:fs';
import path from 'node:path';

import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type {
  CatalogRefreshResult,
  GithubSkillDiscoveryMode,
  GithubSkillScanResult,
  McpImportRunResult,
  McpScanCandidate,
  McpScanResult,
  SkillImportCandidate,
  SkillImportRunResult,
  SkillScanResult,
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
  removeGithubWorkspace,
  scanGithubSkillWorkspace,
  sweepStaleGithubWorkspaces,
  type GithubScanCandidate,
  type GithubScanOptions,
  type GithubTransportPolicy,
} from './github-skill-source.js';
import {
  checkGithubSkillUpdates,
  copyTree,
  importGithubCandidates,
  MAX_DOCUMENT_BYTES,
  updateGithubSkill,
  type GithubImportWorkspace,
} from './github-skill-import.js';
import type { McpConfigRuntime } from './mcp-config.js';
import type { ProjectTrustRuntime } from './project-trust.js';
import type { SkillSourcesStore } from './skill-sources-store.js';
import type { SkillsStore } from './skills-store.js';

const SCAN_TTL_MS = 10 * 60 * 1000;
const MAX_ACTIVE_REMOTE_SCANS = 8;

export const IMPORT_METHODS: ReadonlySet<WsMethodName> = new Set<WsMethodName>([
  'import.scanSkills',
  'import.scanGithubSkills',
  'import.runSkills',
  'import.checkSkillUpdates',
  'import.updateSkillFromSource',
  'import.scanMcp',
  'import.runMcp',
]);

interface StoredGithubScan extends GithubImportWorkspace {
  subpath: string | null;
  discoveryMode: GithubSkillDiscoveryMode;
  warnings: string[];
  truncated: boolean;
  totalCount: number;
}

interface StoredScan {
  kind: 'skills' | 'github' | 'mcp';
  clientKey: string;
  directory: string | null;
  createdAt: number;
  active: number;
  busy: boolean;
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

export function createImportRoutes(dependencies: ImportRoutesDependencies): ImportRoutes {
  const scans = new Map<string, StoredScan>();
  const activeUpdates = new Set<string>();
  let pendingRemoteScans = 0;
  let disposed = false;

  setTimeout(() => {
    sweepStaleGithubWorkspaces();
  }, 0).unref?.();

  const disposeScan = (scan: StoredScan): void => {
    if (scan.github !== null) removeGithubWorkspace(scan.github.tempDir);
  };

  const pruneScans = (): void => {
    const now = Date.now();
    for (const [id, scan] of scans) {
      if (scan.active > 0 || now - scan.createdAt <= SCAN_TTL_MS) continue;
      disposeScan(scan);
      scans.delete(id);
    }
  };

  const evictRemoteScans = (): void => {
    const remote = [...scans.entries()]
      .filter(([, scan]) => scan.github !== null && scan.active === 0)
      .sort((left, right) => left[1].createdAt - right[1].createdAt);
    const live = [...scans.values()].filter((scan) => scan.github !== null).length;
    const excess = live + pendingRemoteScans - MAX_ACTIVE_REMOTE_SCANS;
    if (excess <= 0) return;
    for (const [id, scan] of remote.slice(0, excess)) {
      disposeScan(scan);
      scans.delete(id);
    }
  };

  const reserveRemoteScan = (): void => {
    evictRemoteScans();
    const live = [...scans.values()].filter((scan) => scan.github !== null).length;
    if (live + pendingRemoteScans >= MAX_ACTIVE_REMOTE_SCANS) {
      throw new PiHostError('INVALID_PARAMS', 'Too many GitHub scans are running. Try again in a moment.');
    }
    pendingRemoteScans += 1;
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
      active: 0,
      busy: false,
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
    const directory = input.directory === undefined ? undefined : normalizeDirectory(input.directory);
    const scanOptions: GithubScanOptions = { agentDir: dependencies.agentDir };
    if (directory !== undefined) scanOptions.directory = directory;
    if (dependencies.githubTransport !== undefined) scanOptions.transport = dependencies.githubTransport;
    reserveRemoteScan();
    let workspace: Awaited<ReturnType<typeof scanGithubSkillWorkspace>>;
    try {
      workspace = await scanGithubSkillWorkspace({ source: input.source, options: scanOptions });
    } finally {
      pendingRemoteScans -= 1;
    }
    if (disposed) {
      removeGithubWorkspace(workspace.tempDir);
      throw new PiHostError('INTERNAL_ERROR', 'The Pialo host is shutting down.');
    }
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

  const runSkills = async (
    input: z.infer<typeof runSchema>,
    clientKey: string,
  ): Promise<SkillImportRunResult> => {
    pruneScans();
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

    if (scan === undefined) {
      rejectAll('The scan expired. Scan again.');
    } else if (scan.kind !== 'skills' && scan.kind !== 'github') {
      rejectAll('The scan is not a skill scan');
    } else if (scan.clientKey !== clientKey) {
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
        const workspace = scan.github;
        if (workspace === null) {
          rejectAll('The scan is no longer available');
        } else if (scan.busy) {
          rejectAll('The scan is already importing');
        } else {
          scan.active += 1;
          scan.busy = true;
          try {
            const importInput: Parameters<typeof importGithubCandidates>[0] = {
              workspace,
              candidateIds,
              scope,
              directory,
              root,
              sources: dependencies.sources,
              outcome: { imported, skipped, failed },
            };
            if (dependencies.githubTransport !== undefined) importInput.transport = dependencies.githubTransport;
            await importGithubCandidates(importInput);
          } finally {
            scan.busy = false;
            scan.active -= 1;
          }
        }
      } else {
        scan.active += 1;
        try {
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
        } finally {
          scan.active -= 1;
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
    const checkInput: Parameters<typeof checkGithubSkillUpdates>[0] = { snapshot };
    if (dependencies.githubTransport !== undefined) checkInput.transport = dependencies.githubTransport;
    const items = await checkGithubSkillUpdates(checkInput);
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
    if (skill.origin === undefined) throw new PiHostError('INVALID_PARAMS', 'The skill has no tracked GitHub source');
    const root = managedRoot(input.scope, directory, dependencies.agentDir);
    const targetDirectory = path.dirname(skill.path);
    const inside = path.relative(root, targetDirectory);
    if (inside === '' || inside.startsWith('..') || path.isAbsolute(inside)) {
      throw new PiHostError('INVALID_PARAMS', 'The skill is outside its managed root');
    }
    const storeDirectory = input.scope === 'user' ? null : directory ?? null;
    const record = dependencies.sources.lookup(input.id, storeDirectory);
    if (record === undefined) throw new PiHostError('INVALID_PARAMS', 'The skill has no tracked GitHub source');
    const updateKey = `${storeDirectory ?? 'user'}\0${input.id}`;
    if (activeUpdates.has(updateKey)) {
      throw new PiHostError('INVALID_PARAMS', 'The skill is already being updated');
    }
    activeUpdates.add(updateKey);
    try {
      const update: Parameters<typeof updateGithubSkill>[0] = {
        id: input.id,
        name: skill.name,
        scope: input.scope,
        directory: storeDirectory,
        overwriteLocalChanges: input.overwriteLocalChanges === true,
        root,
        targetDirectory,
        record,
        snapshotSkills: snapshot.skills,
        sources: dependencies.sources,
        skills: dependencies.skills,
        refreshCatalog: dependencies.refreshCatalog,
        publishCatalogChanged: dependencies.publishCatalogChanged,
      };
      if (dependencies.githubTransport !== undefined) update.transport = dependencies.githubTransport;
      return await updateGithubSkill(update);
    } finally {
      activeUpdates.delete(updateKey);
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
    pruneScans();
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
      scan.active += 1;
      try {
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
      } finally {
        scan.active -= 1;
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
      disposed = true;
      for (const scan of scans.values()) disposeScan(scan);
      scans.clear();
    },
  };
}
