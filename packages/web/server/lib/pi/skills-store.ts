import fs from 'node:fs';
import path from 'node:path';

import type {
  ManagedSkillView,
  SkillDocument,
  SkillOriginInfo,
  SkillRemoveInput,
  SkillSaveInput,
  SkillSetEnabledInput,
  SkillSettingsSnapshot,
} from '@pialo/contracts';
import { loadSkills } from '@earendil-works/pi-coding-agent';

import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { isRecord } from '../shared/object-guards.js';
import { PiHostError } from './errors.js';
import type { ProjectTrustRuntime } from './project-trust.js';
import type { SkillSourceRecord, SkillSourcesStore } from './skill-sources-store.js';
import { managedSkills, type SkillCandidate } from './skills-governance.js';

const MAX_DOCUMENT_BYTES = 128 * 1024;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export interface SkillsStoreOptions {
  agentDir: string;
  trust: ProjectTrustRuntime;
  sources?: SkillSourcesStore;
  candidatesFor: (directory?: string) => Promise<SkillCandidate[]> | SkillCandidate[];
}

export interface SkillsStore {
  listManaged: (directory?: string) => Promise<SkillSettingsSnapshot>;
  read: (input: { id: string; directory?: string | undefined }) => Promise<SkillDocument>;
  save: (input: SkillSaveInput) => Promise<{ document: SkillDocument; snapshot: SkillSettingsSnapshot }>;
  remove: (input: SkillRemoveInput) => Promise<{ removed: true; snapshot: SkillSettingsSnapshot }>;
  setEnabled: (input: SkillSetEnabledInput) => Promise<SkillSettingsSnapshot>;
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

function assertInside(root: string, target: string): void {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new PiHostError('INVALID_PARAMS', `Path is outside the managed root: ${target}`);
  }
}

export function assertNoSymlinks(root: string, target: string): void {
  assertInside(root, target);
  const base = path.resolve(root);
  const relative = path.relative(base, path.resolve(target));
  let current = base;
  for (const segment of relative.split(path.sep)) {
    current = path.join(current, segment);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) {
        throw new PiHostError('INVALID_PARAMS', `Refusing a symbolic link: ${current}`);
      }
    } catch (error) {
      if (error instanceof PiHostError) throw error;
      if (isRecord(error) && error.code === 'ENOENT') return;
      throw error;
    }
  }
}

function assertDocumentSize(content: string): void {
  if (Buffer.byteLength(content, 'utf8') > MAX_DOCUMENT_BYTES) {
    throw new PiHostError('INVALID_PARAMS', `The document exceeds the 128 KiB limit`);
  }
}

function statMtime(filePath: string): number {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    throw new PiHostError('INVALID_PARAMS', `The document no longer exists: ${filePath}`);
  }
}

function assertVersion(filePath: string, expectedMtimeMs: number): void {
  if (statMtime(filePath) !== expectedMtimeMs) {
    throw new PiHostError('SESSION_CONFLICT', 'The document changed since it was read');
  }
}

function scopeOfEntry(entry: ManagedSkillView): 'user' | 'project' {
  if (entry.scope === 'user') return 'user';
  if (entry.scope === 'project') return 'project';
  throw new PiHostError('INVALID_PARAMS', `The ${entry.scope} skill is read-only`);
}

function originOf(record: SkillSourceRecord): SkillOriginInfo {
  const origin: SkillOriginInfo = {
    kind: 'github',
    repository: record.repository,
    ref: record.ref,
    commit: record.commit,
    repoPath: record.repoPath,
    importedAt: record.importedAt,
    updatedAt: record.updatedAt,
  };
  if (record.pluginName !== undefined) origin.pluginName = record.pluginName;
  return origin;
}

function withOrigins(input: {
  skills: ManagedSkillView[];
  sources: SkillSourcesStore;
  directory: string | null;
}): SkillSettingsSnapshot {
  const sources = input.sources.snapshot();
  if (sources.status === 'unreadable') {
    const snapshot: SkillSettingsSnapshot = { directory: input.directory, skills: input.skills, sourcesStatus: 'unreadable' };
    if (sources.error !== undefined) snapshot.sourcesError = sources.error;
    return snapshot;
  }
  for (const skill of input.skills) {
    if (skill.readOnly || (skill.scope !== 'user' && skill.scope !== 'project')) continue;
    const record = skill.scope === 'user'
      ? sources.user[skill.id]
      : input.directory === null ? undefined : sources.projects[input.directory]?.[skill.id];
    if (record !== undefined) skill.origin = originOf(record);
  }
  return { directory: input.directory, skills: input.skills, sourcesStatus: 'ok' };
}

export function createSkillsStore(options: SkillsStoreOptions): SkillsStore {
  const snapshotFor = async (directory?: string): Promise<SkillSettingsSnapshot> => {
    const normalized = directory === undefined ? undefined : normalizeDirectory(directory);
    const candidates = await options.candidatesFor(normalized);
    const skills = managedSkills({
      cwd: normalized ?? options.agentDir,
      candidates,
      trust: options.trust,
    });
    if (options.sources === undefined) {
      return { directory: normalized ?? null, skills };
    }
    return withOrigins({ skills, sources: options.sources, directory: normalized ?? null });
  };

  const readEntry = async (id: string, directory?: string | undefined): Promise<{ entry: ManagedSkillView; snapshot: SkillSettingsSnapshot }> => {
    const snapshot = await snapshotFor(directory);
    const entry = snapshot.skills.find((candidate) => candidate.id === id);
    if (!entry) throw new PiHostError('INVALID_PARAMS', `Unknown skill: ${id}`);
    return { entry, snapshot };
  };

  const documentOf = (entry: ManagedSkillView, directory?: string): SkillDocument => {
    if (entry.path.startsWith('builtin:')) {
      throw new PiHostError('INVALID_PARAMS', `The built-in skill has no file to read: ${entry.name}`);
    }
    if (!entry.readOnly && (entry.scope === 'user' || entry.scope === 'project')) {
      assertNoSymlinks(managedRoot(entry.scope, directory, options.agentDir), entry.path);
    } else if (entry.readOnly) {
      try {
        if (fs.lstatSync(entry.path).isSymbolicLink()) {
          throw new PiHostError('INVALID_PARAMS', `Refusing a symbolic link: ${entry.path}`);
        }
      } catch (error) {
        if (error instanceof PiHostError) throw error;
      }
    }
    let content: string;
    try {
      content = fs.readFileSync(entry.path, 'utf8');
    } catch {
      throw new PiHostError('INVALID_PARAMS', `The skill file cannot be read: ${entry.path}`);
    }
    return {
      id: entry.id,
      content,
      metadata: {
        name: entry.name,
        description: entry.description,
        scope: entry.scope,
        path: entry.path,
        readOnly: entry.readOnly,
        mtimeMs: statMtime(entry.path),
        disableModelInvocation: entry.disableModelInvocation,
      },
    };
  };

  const read = async (input: { id: string; directory?: string | undefined }): Promise<SkillDocument> => {
    const { entry } = await readEntry(input.id, input.directory);
    return documentOf(entry, input.directory);
  };

  const save = async (input: SkillSaveInput) => {
    assertDocumentSize(input.content);
    if (input.mode === 'create') {
      if (!SLUG_PATTERN.test(input.name)) {
        throw new PiHostError('INVALID_PARAMS', `Invalid skill slug: ${input.name}`);
      }
      if (input.scope === 'project') {
        const directory = input.directory;
        if (directory === undefined) throw new PiHostError('INVALID_PARAMS', 'A project directory is required');
        if (!options.trust.isPiResourceTrusted(directory)) {
          throw new PiHostError('INVALID_PARAMS', 'The project resources are not trusted');
        }
      }
      const root = managedRoot(input.scope, input.directory, options.agentDir);
      const target = path.join(root, input.name, 'SKILL.md');
      assertNoSymlinks(root, target);
      if (fs.existsSync(target)) {
        throw new PiHostError('SESSION_CONFLICT', `The skill already exists: ${target}`);
      }
      try {
        fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
        writeFileAtomicSync(target, input.content, { mode: 0o600 });
      } catch (error) {
        if (error instanceof PiHostError) throw error;
        throw new PiHostError('INTERNAL_ERROR', `Cannot write the skill: ${target}`);
      }
      const cwd = input.directory === undefined ? options.agentDir : normalizeDirectory(input.directory);
      const loaded = loadSkills({ cwd, agentDir: options.agentDir, skillPaths: [target], includeDefaults: false }).skills[0];
      const id = input.scope === 'user'
        ? `user:${path.relative(options.agentDir, target).split(path.sep).join('/')}`
        : `project:${path.relative(cwd, target).split(path.sep).join('/')}`;
      if (options.sources !== undefined && options.sources.lookup(id, input.scope === 'user' ? null : cwd) !== undefined) {
        await options.sources.forget({ id, directory: input.scope === 'user' ? null : cwd });
      }
      return {
        document: {
          id,
          content: input.content,
          metadata: {
            name: loaded?.name ?? input.name,
            description: loaded?.description ?? '',
            scope: input.scope,
            path: target,
            readOnly: false,
            mtimeMs: statMtime(target),
            disableModelInvocation: loaded?.disableModelInvocation ?? false,
          },
        },
        snapshot: await snapshotFor(input.directory),
      };
    }

    const { entry } = await readEntry(input.id, input.directory);
    if (entry.readOnly) throw new PiHostError('INVALID_PARAMS', `The ${entry.scope} skill is read-only`);
    const scope = scopeOfEntry(entry);
    if (scope === 'project') {
      const directory = input.directory;
      if (directory === undefined) throw new PiHostError('INVALID_PARAMS', 'A project directory is required');
      if (!options.trust.isPiResourceTrusted(directory)) {
        throw new PiHostError('INVALID_PARAMS', 'The project resources are not trusted');
      }
    }
    const root = managedRoot(scope, input.directory, options.agentDir);
    assertNoSymlinks(root, entry.path);
    assertVersion(entry.path, input.expectedMtimeMs);
    try {
      writeFileAtomicSync(entry.path, input.content, { mode: 0o600 });
    } catch (error) {
      if (error instanceof PiHostError) throw error;
      throw new PiHostError('INTERNAL_ERROR', `Cannot write the skill: ${entry.path}`);
    }
    return { document: documentOf(entry, input.directory), snapshot: await snapshotFor(input.directory) };
  };

  const remove = async (input: SkillRemoveInput) => {
    const { entry } = await readEntry(input.id, input.directory);
    if (entry.readOnly) throw new PiHostError('INVALID_PARAMS', `The ${entry.scope} skill is read-only`);
    const scope = scopeOfEntry(entry);
    if (scope === 'project') {
      const directory = input.directory;
      if (directory === undefined) throw new PiHostError('INVALID_PARAMS', 'A project directory is required');
      if (!options.trust.isPiResourceTrusted(directory)) {
        throw new PiHostError('INVALID_PARAMS', 'The project resources are not trusted');
      }
    }
    const root = managedRoot(scope, input.directory, options.agentDir);
    assertNoSymlinks(root, entry.path);
    assertVersion(entry.path, input.expectedMtimeMs);
    const storeDirectory = scope === 'user' ? null : normalizeDirectory(input.directory ?? '');
    const record = options.sources?.lookup(entry.id, storeDirectory);
    if (options.sources !== undefined && record !== undefined) {
      await options.sources.forget({ id: entry.id, directory: storeDirectory });
    }
    const parent = path.dirname(entry.path);
    try {
      if (path.basename(entry.path) === 'SKILL.md' && parent !== root) {
        fs.rmSync(parent, { recursive: true, force: true });
      } else {
        fs.unlinkSync(entry.path);
        if (parent !== root) {
          try {
            fs.rmdirSync(parent);
          } catch (error) {
            if (!isRecord(error) || (error.code !== 'ENOTEMPTY' && error.code !== 'ENOENT')) throw error;
          }
        }
      }
    } catch (error) {
      if (options.sources !== undefined && record !== undefined) {
        await options.sources.upsert({ id: entry.id, directory: storeDirectory, record }).catch(() => undefined);
      }
      if (error instanceof PiHostError) throw error;
      throw new PiHostError('INTERNAL_ERROR', `Cannot remove the skill: ${entry.path}`);
    }
    return { removed: true as const, snapshot: await snapshotFor(input.directory) };
  };

  const setEnabled = async (input: SkillSetEnabledInput): Promise<SkillSettingsSnapshot> => {
    const { entry } = await readEntry(input.id, input.directory);
    if (entry.packageSource !== undefined) {
      throw new PiHostError('INVALID_PARAMS', 'Package skills follow their package switch');
    }
    if (input.scope === 'global') {
      if (entry.scope !== 'user' && entry.scope !== 'builtin') {
        throw new PiHostError('INVALID_PARAMS', 'Only user and built-in skills have a global switch');
      }
      if (input.enabled === null) throw new PiHostError('INVALID_PARAMS', 'A global switch needs a boolean value');
      options.trust.setGlobalSkillEnabled(entry.id, input.enabled);
    } else {
      if (input.directory === undefined) throw new PiHostError('INVALID_PARAMS', 'A project directory is required');
      const directory = normalizeDirectory(input.directory);
      const sharedSkill = entry.scope === 'user' || entry.scope === 'builtin';
      if (sharedSkill && input.enabled === true) {
        if (options.trust.skillSwitches().globalDisabledSkills.includes(entry.id)) {
          throw new PiHostError('INVALID_PARAMS', 'The skill is disabled globally');
        }
        options.trust.setProjectSkillEnabled(directory, entry.id, null);
      } else {
        options.trust.setProjectSkillEnabled(directory, entry.id, input.enabled);
      }
    }
    return snapshotFor(input.directory);
  };

  return {
    listManaged: snapshotFor,
    read,
    save,
    remove,
    setEnabled,
  };
}
