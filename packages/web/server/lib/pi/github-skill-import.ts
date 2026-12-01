import fs from 'node:fs';
import path from 'node:path';

import { randomUUID } from 'node:crypto';
import type {
  CatalogRefreshResult,
  ManagedSkillView,
  SkillImportRunResult,
  SkillSettingsSnapshot,
  SkillUpdateCheckItem,
  SkillUpdateFromSourceResult,
} from '@pialo/contracts';

import { PiHostError } from './errors.js';
import {
  checkoutGithubSkillDirectories,
  fetchGithubSkillDirectory,
  isPinnedCommit,
  listRemoteCommit,
  removeGithubWorkspace,
  type GithubScanCandidate,
  type GithubTransportPolicy,
} from './github-skill-source.js';
import { hashSkillDirectory, type SkillSourceRecord, type SkillSourcesStore } from './skill-sources-store.js';
import { assertNoSymlinks, type SkillsStore } from './skills-store.js';

export const MAX_DOCUMENT_BYTES = 128 * 1024;
const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 16 * 1024 * 1024;
const MAX_FILES = 256;
const MAX_DIRECTORY_DEPTH = 32;
const UPDATE_CHECK_CONCURRENCY = 4;

export interface GithubImportWorkspace {
  repository: string;
  ref: string;
  commit: string;
  tempDir: string;
  candidates: Map<string, GithubScanCandidate>;
}

export interface GithubImportOutcome {
  imported: SkillImportRunResult['imported'];
  skipped: SkillImportRunResult['skipped'];
  failed: SkillImportRunResult['failed'];
}

function errorOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export function copyTree(sourceDirectory: string, staging: string): void {
  let files = 0;
  let total = 0;
  const walk = (source: string, relative: string, depth: number): void => {
    if (depth > MAX_DIRECTORY_DEPTH) {
      throw new PiHostError('INVALID_PARAMS', 'The skill directory is nested too deeply');
    }
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const sourcePath = path.join(source, entry.name);
      const nextRelative = relative === '' ? entry.name : path.join(relative, entry.name);
      if (entry.isDirectory()) {
        fs.mkdirSync(path.join(staging, nextRelative), { recursive: true, mode: 0o700 });
        walk(sourcePath, nextRelative, depth + 1);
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
  walk(sourceDirectory, '', 0);
}

export function copyDocument(source: string, staging: string): void {
  const stat = fs.statSync(source);
  if (!stat.isFile() || stat.size > MAX_DOCUMENT_BYTES) {
    throw new PiHostError('INVALID_PARAMS', 'SKILL.md exceeds 128 KiB');
  }
  fs.copyFileSync(source, path.join(staging, 'SKILL.md'));
}

function copyGithubCandidate(input: {
  candidate: GithubScanCandidate;
  workspace: string;
  targetRoot: string;
}): { status: 'imported'; path: string } | { status: 'skipped' | 'failed'; reason: string } {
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
    return { status: 'failed', reason: errorOf(error) };
  }
}

function skillIdOf(scope: 'user' | 'project', slug: string): string {
  return scope === 'user' ? `user:skills/${slug}/SKILL.md` : `project:.pi/skills/${slug}/SKILL.md`;
}

async function recordGithubImport(input: {
  id: string;
  directory: string | null;
  skillPath: string;
  workspace: GithubImportWorkspace;
  candidate: GithubScanCandidate;
  sources: SkillSourcesStore;
}): Promise<void> {
  const now = Date.now();
  const record: SkillSourceRecord = {
    kind: 'github',
    repository: input.workspace.repository,
    ref: input.workspace.ref,
    commit: input.workspace.commit,
    repoPath: input.candidate.repoPath,
    contentHash: hashSkillDirectory(path.dirname(input.skillPath)),
    importedAt: now,
    updatedAt: now,
  };
  if (input.candidate.pluginName !== undefined) record.pluginName = input.candidate.pluginName;
  await input.sources.upsert({ id: input.id, directory: input.directory, record });
}

export async function importGithubCandidates(input: {
  workspace: GithubImportWorkspace;
  candidateIds: readonly string[];
  scope: 'user' | 'project';
  directory: string | undefined;
  root: string;
  sources: SkillSourcesStore;
  transport?: GithubTransportPolicy;
  outcome: GithubImportOutcome;
}): Promise<void> {
  const selected: Array<{ id: string; candidate: GithubScanCandidate }> = [];
  for (const id of input.candidateIds) {
    const candidate = input.workspace.candidates.get(id);
    if (candidate === undefined) {
      input.outcome.failed.push({ id, name: id, reason: 'The candidate is no longer available' });
      continue;
    }
    selected.push({ id, candidate });
  }
  if (selected.length === 0) return;

  const checkout: Parameters<typeof checkoutGithubSkillDirectories>[0] = {
    tempDir: input.workspace.tempDir,
    paths: selected.map((entry) => (entry.candidate.repoPath === '.' ? 'SKILL.md' : entry.candidate.repoPath)),
  };
  if (input.transport !== undefined) checkout.transport = input.transport;
  await checkoutGithubSkillDirectories(checkout);

  for (const entry of selected) {
    const result = copyGithubCandidate({
      candidate: entry.candidate,
      workspace: input.workspace.tempDir,
      targetRoot: input.root,
    });
    if (result.status !== 'imported') {
      const problem = { id: entry.id, name: entry.candidate.name, reason: result.reason };
      if (result.status === 'skipped') input.outcome.skipped.push(problem);
      else input.outcome.failed.push(problem);
      continue;
    }
    const id = skillIdOf(input.scope, entry.candidate.slug);
    const directory = input.scope === 'user' ? null : input.directory ?? null;
    try {
      await recordGithubImport({
        id,
        directory,
        skillPath: result.path,
        workspace: input.workspace,
        candidate: entry.candidate,
        sources: input.sources,
      });
    } catch (error) {
      fs.rmSync(path.dirname(result.path), { recursive: true, force: true });
      input.outcome.failed.push({ id: entry.id, name: entry.candidate.name, reason: errorOf(error) });
      continue;
    }
    input.outcome.imported.push({ id: entry.id, name: entry.candidate.name, scope: input.scope, path: result.path });
  }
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

export async function checkGithubSkillUpdates(input: {
  snapshot: SkillSettingsSnapshot;
  transport?: GithubTransportPolicy;
}): Promise<SkillUpdateCheckItem[]> {
  const tracked = input.snapshot.skills.filter((skill) => (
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
        const remote: Parameters<typeof listRemoteCommit>[0] = { repository: group.repository, ref: group.ref };
        if (input.transport !== undefined) remote.transport = input.transport;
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
        item.status = entry.latestCommit.toLowerCase() === origin.commit.toLowerCase()
          ? 'up-to-date'
          : 'update-available';
      }
      items.push(item);
    }
  }
  return items;
}

export interface UpdateGithubSkillInput {
  id: string;
  name: string;
  scope: 'user' | 'project';
  directory: string | null;
  overwriteLocalChanges: boolean;
  root: string;
  targetDirectory: string;
  record: SkillSourceRecord;
  snapshotSkills: ManagedSkillView[];
  sources: SkillSourcesStore;
  skills: SkillsStore;
  refreshCatalog: (scope: 'global' | 'project', directory: string | null) => Promise<CatalogRefreshResult>;
  publishCatalogChanged: (scope: 'global' | 'project', directory: string | null) => void;
  transport?: GithubTransportPolicy;
}

export async function updateGithubSkill(input: UpdateGithubSkillInput): Promise<SkillUpdateFromSourceResult> {
  assertNoSymlinks(input.root, input.targetDirectory);
  const upToDate = (): SkillUpdateFromSourceResult => ({
    status: 'up-to-date',
    id: input.id,
    name: input.name,
    commit: input.record.commit,
    skills: input.snapshotSkills,
  });

  if (!input.overwriteLocalChanges) {
    const currentHash = hashSkillDirectory(input.targetDirectory);
    if (currentHash !== input.record.contentHash) {
      const remote: Parameters<typeof listRemoteCommit>[0] = {
        repository: input.record.repository,
        ref: input.record.ref,
      };
      if (input.transport !== undefined) remote.transport = input.transport;
      const latestCommit = await listRemoteCommit(remote);
      if (latestCommit === null) {
        throw new PiHostError('INVALID_PARAMS', 'The tracked branch or tag no longer exists.');
      }
      if (latestCommit === input.record.commit) return upToDate();
      return {
        status: 'local-changes-conflict',
        id: input.id,
        name: input.name,
        currentCommit: input.record.commit,
        latestCommit,
      };
    }
  }

  const fetchInput: Parameters<typeof fetchGithubSkillDirectory>[0] = {
    repository: input.record.repository,
    ref: input.record.ref,
    repoPath: input.record.repoPath,
  };
  if (input.transport !== undefined) fetchInput.transport = input.transport;
  const fetched = await fetchGithubSkillDirectory(fetchInput);
  try {
    if (fetched.commit === input.record.commit) return upToDate();
    if (!input.overwriteLocalChanges && hashSkillDirectory(input.targetDirectory) !== input.record.contentHash) {
      throw new PiHostError('SESSION_CONFLICT', 'The skill changed while the update was fetched');
    }

    const staging = path.join(input.root, `.update-${randomUUID()}`);
    fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
    try {
      if (input.record.repoPath === '.') copyDocument(path.join(fetched.directory, 'SKILL.md'), staging);
      else copyTree(fetched.directory, staging);
    } catch (error) {
      fs.rmSync(staging, { recursive: true, force: true });
      throw error;
    }

    const backup = path.join(input.root, `.backup-${randomUUID()}`);
    let backedUp = false;
    try {
      fs.renameSync(input.targetDirectory, backup);
      backedUp = true;
      fs.renameSync(staging, input.targetDirectory);
    } catch (error) {
      if (backedUp) {
        try {
          fs.rmSync(input.targetDirectory, { recursive: true, force: true });
        } catch {
          void 0;
        }
        try {
          fs.renameSync(backup, input.targetDirectory);
        } catch {
          void 0;
        }
      }
      fs.rmSync(staging, { recursive: true, force: true });
      throw new PiHostError('INTERNAL_ERROR', `The skill directory cannot be replaced: ${errorOf(error)}`);
    }

    const restore = (): void => {
      try {
        fs.rmSync(input.targetDirectory, { recursive: true, force: true });
      } catch {
        void 0;
      }
      try {
        fs.renameSync(backup, input.targetDirectory);
      } catch {
        void 0;
      }
      try {
        fs.rmSync(staging, { recursive: true, force: true });
      } catch {
        void 0;
      }
    };

    let nextRecord: SkillSourceRecord;
    try {
      nextRecord = {
        ...input.record,
        commit: fetched.commit,
        updatedAt: Date.now(),
        contentHash: hashSkillDirectory(input.targetDirectory),
      };
    } catch (error) {
      restore();
      throw new PiHostError('INTERNAL_ERROR', `The updated skill cannot be read: ${errorOf(error)}`);
    }
    try {
      await input.sources.upsert({ id: input.id, directory: input.directory, record: nextRecord });
    } catch (error) {
      restore();
      throw error;
    }
    try {
      fs.rmSync(backup, { recursive: true, force: true });
    } catch {
      void 0;
    }

    const target = input.scope === 'user'
      ? { scope: 'global' as const, directory: null }
      : { scope: 'project' as const, directory: input.directory };
    const refresh = await input.refreshCatalog(target.scope, target.directory);
    input.publishCatalogChanged(target.scope, target.directory);
    const next = await input.skills.listManaged(input.directory ?? undefined);
    return {
      status: 'updated',
      id: input.id,
      name: input.name,
      previousCommit: input.record.commit,
      commit: fetched.commit,
      skills: next.skills,
      refresh,
    };
  } finally {
    removeGithubWorkspace(fetched.tempDir);
  }
}
