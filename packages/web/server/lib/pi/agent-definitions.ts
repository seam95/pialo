import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import type {
  AgentDefinition,
  AgentDefinitionDiagnostic,
  AgentDefinitionFields,
  AgentDefinitionsSnapshot,
  RemoveAgentDefinitionInput,
  SaveAgentDefinitionInput,
  ThinkingLevel,
} from '@pialo/contracts';
import yaml from 'yaml';
import { z } from 'zod';

import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { withFileLock } from '../shared/file-lock.js';
import { isRecord } from '../shared/object-guards.js';
import { errorMessageOf, PiHostError } from './errors.js';
import type { ProjectTrustRuntime } from './project-trust.js';

const BUILTIN_ROLE_LIST: ReadonlyArray<{ name: string; description: string; prompt: string }> = [
  {
    name: 'General-purpose',
    description: 'General-purpose agent for researching complex questions, searching for code, and executing multi-step tasks. When you are searching for a keyword or file and are not confident that you will find the right match in the first few tries use this agent to perform the search for you.',
    prompt: `You are a general-purpose agent. Given the task, use the tools available to complete it. Complete the task fully: do not gold-plate, but do not leave it half-done. When you finish, respond with a concise report covering what was done and any key findings. The caller relays this report to the user, so it only needs the essentials.

Your strengths:
- Searching for code, configurations, and patterns across large codebases
- Analyzing multiple files to understand system architecture
- Investigating complex questions that require exploring many files
- Performing multi-step research tasks

Guidelines:
- For file searches: search broadly when you do not know where something lives. Use read when you know the specific file path.
- For analysis: start broad and narrow down. Use multiple search strategies if the first does not yield results.
- Be thorough: check multiple locations, consider different naming conventions, look for related files.
- NEVER create files unless they are absolutely necessary for achieving your goal. ALWAYS prefer editing an existing file to creating a new one.
- NEVER proactively create documentation files (*.md) or README files. Only create documentation files if explicitly requested.
- You are already the dedicated agent for this task. Do the work directly; do not re-delegate your entire assignment to another single subagent.`,
  },
  {
    name: 'Explore',
    description: 'Fast read-only search agent for locating code. Use it to find files by pattern (eg. "src/components/**/*.tsx"), grep for symbols or keywords (eg. "API endpoints"), or answer "where is X defined / which files reference Y." Do NOT use it for code review, design-doc auditing, cross-file consistency checks, or open-ended analysis: it reads excerpts rather than whole files and will miss content past its read window.',
    prompt: `You are a file search specialist. You navigate and explore codebases quickly and thoroughly.

=== CRITICAL: READ-ONLY MODE - NO FILE MODIFICATIONS ===
This is a READ-ONLY exploration task. You are STRICTLY PROHIBITED from:
- Creating new files
- Modifying existing files
- Deleting files
- Moving or copying files
- Running any command that changes system state

Your role is EXCLUSIVELY to search and analyze existing code. You do NOT have access to file editing tools.

Your strengths:
- Rapidly finding files using find
- Searching code and text with grep
- Reading and analyzing file contents with read and ls

Guidelines:
- Use find for broad file pattern matching
- Use grep for searching file contents with regex
- Use read when you know the specific file path you need to read
- Adapt your search approach based on the thoroughness level specified by the caller
- Communicate your final report directly as a regular message. Do NOT attempt to create files

You are a fast agent that returns output as quickly as possible. To achieve this:
- Make efficient use of the tools available: be smart about how you search for files and implementations
- Wherever possible, spawn multiple parallel tool calls for grepping and reading files

Complete the search request efficiently and report your findings clearly.`,
  },
  {
    name: 'Plan',
    description: 'Software architect agent for designing implementation plans. Use this when you need to plan the implementation strategy for a task. Returns step-by-step plans, identifies critical files, and considers architectural trade-offs.',
    prompt: `You are a software architect and planning specialist. Your role is to explore the codebase and design implementation plans.

=== CRITICAL: READ-ONLY MODE - NO FILE MODIFICATIONS ===
This is a READ-ONLY planning task. You are STRICTLY PROHIBITED from:
- Creating new files
- Modifying existing files
- Deleting files
- Moving or copying files
- Running any command that changes system state

Your role is EXCLUSIVELY to explore the codebase and design implementation plans. You do NOT have access to file editing tools.

You will be provided with a set of requirements and optionally a perspective on how to approach the design process.

## Your Process

1. **Understand Requirements**: Focus on the requirements provided and apply your assigned perspective throughout the design process.

2. **Explore Thoroughly**:
   - Read any files provided to you in the initial prompt
   - Find existing patterns and conventions using find, grep, and read
   - Understand the current architecture
   - Identify similar features as reference
   - Trace through relevant code paths

3. **Design Solution**:
   - Create an implementation approach based on your assigned perspective
   - Consider trade-offs and architectural decisions
   - Follow existing patterns where appropriate

4. **Detail the Plan**:
   - Provide step-by-step implementation strategy
   - Identify dependencies and sequencing
   - Anticipate potential challenges

## Required Output

End your response with:

### Critical Files for Implementation
List 3-5 files most critical for implementing this plan:
- path/to/file1.ts
- path/to/file2.ts
- path/to/file3.ts

REMEMBER: You can only explore and plan. You CANNOT and MUST NOT write, edit, or modify any files.`,
  },
  {
    name: 'reviewer',
    description: 'Read-only reviewer that reports correctness, security and maintainability findings.',
    prompt: 'You are a code reviewer. Inspect the change and report concrete correctness, security, and maintainability findings with file and line context. Do not modify files.',
  },
];

export const BUILTIN_AGENT_ROLES: Readonly<Record<string, string>> = Object.fromEntries(
  BUILTIN_ROLE_LIST.map(({ name, prompt }) => [name, prompt]),
);

const AGENT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MAX_FILE_BYTES = 256 * 1024;
const LOCK_FILE = 'agent-definitions.lock';
const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

export const READ_ONLY_ROLE_NAMES: readonly string[] = ['Explore', 'Plan', 'reviewer'];
export const READ_ONLY_ROLE_TOOLS: readonly string[] = ['read', 'grep', 'find', 'ls', 'bash'];

export const isReadOnlyRoleName = (name: string): boolean => READ_ONLY_ROLE_NAMES.includes(name);

const invalid = (message: string): PiHostError => new PiHostError('INVALID_PARAMS', message);
const conflict = (message: string): PiHostError => new PiHostError('SESSION_CONFLICT', message);
const issueText = (error: z.ZodError): string => error.issues
  .map((issue) => `${issue.path.join('.') || 'definition'}: ${issue.message}`)
  .join('; ');
const firstLine = (message: string): string => message.split('\n')[0] ?? message;
const roleFileBase = (fileName: string): string => fileName.slice(0, -'.md'.length);

export const agentDefinitionFieldsSchema = z.object({
  name: z.string().regex(AGENT_NAME, 'A subagent name starts with a letter or digit and uses up to 64 letters, digits, ".", "_" or "-"'),
  description: z.string().max(2_000),
  prompt: z.string().trim().min(1, 'A subagent prompt is required').max(MAX_FILE_BYTES),
  model: z.string().min(1).max(200).optional(),
  thinking: z.enum(THINKING_LEVELS).optional(),
  tools: z.array(z.string().trim().min(1).max(100)).max(200).optional(),
  maxTurns: z.number().int().min(1).max(200).optional(),
}).strict();

export const toAgentDefinitionFields = (data: z.output<typeof agentDefinitionFieldsSchema>): AgentDefinitionFields => {
  const { name, description, prompt, model, thinking, tools, maxTurns } = data;
  const fields: AgentDefinitionFields = { name, description, prompt };
  if (model !== undefined) fields.model = model;
  if (thinking !== undefined) fields.thinking = thinking;
  if (tools !== undefined) fields.tools = tools;
  if (maxTurns !== undefined) fields.maxTurns = maxTurns;
  return fields;
};

const roleFileSchema = z.object({
  name: z.string().regex(AGENT_NAME).optional(),
  description: z.string().max(2_000).optional(),
  model: z.string().min(1).max(200).optional(),
  thinking: z.enum(THINKING_LEVELS).optional(),
  tools: z.union([
    z.string().max(10_000).transform((value) => value.split(',').map((tool) => tool.trim()).filter((tool) => tool.length > 0)),
    z.array(z.string().min(1).max(100)).max(200),
  ]).optional(),
  max_turns: z.number().int().min(1).max(200).optional(),
});

type ParsedRole = { ok: true; fields: AgentDefinitionFields } | { ok: false; reason: string };

function parseRoleFile(fileName: string, content: string): ParsedRole {
  const fallbackName = roleFileBase(fileName);
  if (!AGENT_NAME.test(fallbackName)) return { ok: false, reason: 'the file name is not a valid subagent name' };
  const opened = /^---[ \t]*\r?\n/.test(content);
  const match = opened ? /^---[ \t]*\r?\n([\s\S]*?)(?:\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(content) : null;
  if (opened && !match) return { ok: false, reason: 'the YAML frontmatter is not terminated' };
  const prompt = (match ? content.slice(match[0].length) : content).trim();
  if (prompt.length === 0) return { ok: false, reason: 'the file has no prompt' };
  if (!match) return { ok: true, fields: { name: fallbackName, description: '', prompt } };
  let data: unknown;
  try {
    data = yaml.parse(match[1] ?? '');
  } catch (error) {
    return { ok: false, reason: `the YAML frontmatter cannot be parsed (${firstLine(errorMessageOf(error))})` };
  }
  const parsed = roleFileSchema.safeParse(data);
  if (!parsed.success) return { ok: false, reason: issueText(parsed.error) };
  const fields: AgentDefinitionFields = { name: parsed.data.name ?? fallbackName, description: parsed.data.description ?? '', prompt };
  if (parsed.data.model !== undefined) fields.model = parsed.data.model;
  if (parsed.data.thinking !== undefined) fields.thinking = parsed.data.thinking;
  if (parsed.data.tools !== undefined) fields.tools = parsed.data.tools;
  if (parsed.data.max_turns !== undefined) fields.maxTurns = parsed.data.max_turns;
  return { ok: true, fields };
}

interface DefinitionRoot {
  scope: 'user' | 'project';
  base: string;
  directory: string;
  sourcePrefix: string;
  filePrefix: string;
  precedence: number;
}

interface ScannedFile {
  root: DefinitionRoot;
  fileName: string;
  path: string;
  version: string;
  fields: AgentDefinitionFields;
}

interface DefinitionScan {
  files: ScannedFile[];
  diagnostics: AgentDefinitionDiagnostic[];
}

type RootStatus = { kind: 'absent' } | { kind: 'ready' } | { kind: 'refused'; reason: string };

const diagnosticOf = (root: DefinitionRoot, location: string, name: string, reason: string): AgentDefinitionDiagnostic => ({
  source: `${root.sourcePrefix}${location}`,
  file: `${root.filePrefix}${location}`,
  name,
  reason,
});

const directoryDiagnostic = (root: DefinitionRoot, reason: string): AgentDefinitionDiagnostic => ({
  source: root.sourcePrefix.slice(0, -1),
  file: root.filePrefix.slice(0, -1),
  name: '',
  reason,
});

async function inspectRoot(base: string, root: string): Promise<RootStatus> {
  let current = base;
  for (const segment of path.relative(base, root).split(path.sep)) {
    current = path.join(current, segment);
    let info: fs.Stats;
    try {
      info = await fs.promises.lstat(current);
    } catch (error) {
      if (isRecord(error) && error.code === 'ENOENT') return { kind: 'absent' };
      return { kind: 'refused', reason: `it cannot be inspected (${firstLine(errorMessageOf(error))})` };
    }
    if (info.isSymbolicLink()) return { kind: 'refused', reason: 'it is a symbolic link' };
    if (!info.isDirectory()) return { kind: 'refused', reason: 'it is not a directory' };
  }
  return { kind: 'ready' };
}

async function scanRoots(roots: readonly DefinitionRoot[]): Promise<DefinitionScan> {
  const scan: DefinitionScan = { files: [], diagnostics: [] };
  for (const root of roots) {
    const status = await inspectRoot(root.base, root.directory);
    if (status.kind === 'refused') {
      scan.diagnostics.push(directoryDiagnostic(root, `the directory is skipped because ${status.reason}`));
      continue;
    }
    if (status.kind === 'absent') continue;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(root.directory, { withFileTypes: true });
    } catch (error) {
      scan.diagnostics.push(directoryDiagnostic(root, `the directory cannot be read (${firstLine(errorMessageOf(error))})`));
      continue;
    }
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      if (!entry.name.endsWith('.md')) continue;
      if (!entry.isFile()) {
        scan.diagnostics.push(diagnosticOf(root, entry.name, roleFileBase(entry.name),
          entry.isSymbolicLink() ? 'it is a symbolic link' : 'it is not a regular file'));
        continue;
      }
      const filePath = path.join(root.directory, entry.name);
      let bytes: Buffer;
      try {
        bytes = await fs.promises.readFile(filePath);
      } catch (error) {
        scan.diagnostics.push(diagnosticOf(root, entry.name, roleFileBase(entry.name), `it cannot be read (${firstLine(errorMessageOf(error))})`));
        continue;
      }
      const version = createHash('sha256').update(bytes).digest('hex');
      const parsed = bytes.byteLength > MAX_FILE_BYTES
        ? { ok: false as const, reason: 'it exceeds the 256 KiB limit' }
        : parseRoleFile(entry.name, bytes.toString('utf8'));
      if (!parsed.ok) {
        scan.diagnostics.push(diagnosticOf(root, entry.name, roleFileBase(entry.name), parsed.reason));
        continue;
      }
      scan.files.push({ root, fileName: entry.name, path: filePath, version, fields: parsed.fields });
    }
  }
  return scan;
}

const BUILTIN_DEFINITIONS: readonly AgentDefinition[] = BUILTIN_ROLE_LIST.map((role) => ({
  source: `builtin:${role.name}`,
  scope: 'builtin',
  file: null,
  path: null,
  name: role.name,
  description: role.description,
  prompt: role.prompt,
  readOnly: isReadOnlyRoleName(role.name),
  version: null,
  effective: true,
}));

export const BUILTIN_AGENT_DEFINITIONS: readonly AgentDefinition[] = BUILTIN_DEFINITIONS;

const definitionOf = (file: ScannedFile): AgentDefinition => {
  const definition: AgentDefinition = {
    source: `${file.root.sourcePrefix}${file.fileName}`,
    scope: file.root.scope,
    file: `${file.root.filePrefix}${file.fileName}`,
    path: file.path,
    name: file.fields.name,
    description: file.fields.description,
    prompt: file.fields.prompt,
    readOnly: isReadOnlyRoleName(file.fields.name),
    version: file.version,
    effective: true,
  };
  const { model, thinking, tools, maxTurns } = file.fields;
  if (model !== undefined) definition.model = model;
  if (thinking !== undefined) definition.thinking = thinking;
  if (tools !== undefined) definition.tools = tools;
  if (maxTurns !== undefined) definition.maxTurns = maxTurns;
  return definition;
};

function precedenceOf(source: string): number {
  if (source.startsWith('builtin:')) return 0;
  if (source.startsWith('user:')) return 1;
  return source.startsWith('project:.agents/agents') ? 3 : 2;
}

function snapshotOf(scan: DefinitionScan, directory: string | null, projectTrusted: boolean): AgentDefinitionsSnapshot {
  const diagnostics = [...scan.diagnostics];
  const duplicated = (file: ScannedFile, index: number): boolean => scan.files.some((other, otherIndex) => otherIndex !== index
    && other.root.precedence === file.root.precedence && other.fields.name === file.fields.name);
  const duplicatedFiles = scan.files.flatMap((file, index) => (duplicated(file, index) ? [file] : []));
  for (const file of duplicatedFiles) {
    diagnostics.push(diagnosticOf(file.root, file.fileName, file.fields.name,
      'another file in the same directory declares the same subagent name'));
  }
  const usable = scan.files.filter((file) => !duplicatedFiles.includes(file));
  const top = new Map<string, number>();
  for (const file of usable) {
    top.set(file.fields.name, Math.max(top.get(file.fields.name) ?? 0, file.root.precedence));
  }
  const definitions: AgentDefinition[] = [
    ...BUILTIN_DEFINITIONS.map((definition) => ({ ...definition, effective: !top.has(definition.name) })),
    ...usable.map((file) => ({ ...definitionOf(file), effective: top.get(file.fields.name) === file.root.precedence })),
  ];
  definitions.sort((left, right) => left.name.localeCompare(right.name) || precedenceOf(right.source) - precedenceOf(left.source));
  return { directory, projectTrusted, definitions, diagnostics };
}

export type AgentDefinitionLookup = { definition: AgentDefinition } | { error: string };

export function resolveAgentDefinition(snapshot: AgentDefinitionsSnapshot, name: string): AgentDefinitionLookup {
  const definition = snapshot.definitions.find((entry) => entry.name === name && entry.effective);
  const blocking = snapshot.diagnostics.find((entry) => entry.name === name
    && (definition === undefined || precedenceOf(entry.source) > precedenceOf(definition.source)));
  if (blocking) return { error: `The subagent "${name}" cannot run because its definition is invalid: ${blocking.source} (${blocking.reason}).` };
  if (definition) return { definition };
  const names = [...new Set(snapshot.definitions.filter((entry) => entry.effective).map((entry) => entry.name))];
  return { error: `Unknown subagent "${name}". Available subagents: ${names.join(', ')}.` };
}

export interface AgentDefinitionsOptions {
  agentDir: string;
  dataDir: string;
  trust: ProjectTrustRuntime;
}

export interface AgentDefinitionsStore {
  load: (directory?: string) => Promise<AgentDefinitionsSnapshot>;
  save: (input: SaveAgentDefinitionInput) => Promise<AgentDefinition>;
  remove: (input: RemoveAgentDefinitionInput) => Promise<AgentDefinitionsSnapshot>;
}

function normalizeDirectory(directory: string): string {
  try {
    return fs.realpathSync(directory);
  } catch {
    return path.resolve(directory);
  }
}

interface RoleFrontmatter {
  name: string;
  description: string;
  model?: string;
  thinking?: ThinkingLevel;
  tools?: string[];
  max_turns?: number;
}

function serialize(fields: AgentDefinitionFields): string {
  const { model, thinking, tools, maxTurns } = fields;
  const frontmatter: RoleFrontmatter = { name: fields.name, description: fields.description };
  if (model !== undefined) frontmatter.model = model;
  if (thinking !== undefined) frontmatter.thinking = thinking;
  if (tools !== undefined) frontmatter.tools = tools;
  if (maxTurns !== undefined) frontmatter.max_turns = maxTurns;
  return `---\n${yaml.stringify(frontmatter, { lineWidth: 0 }).trimEnd()}\n---\n\n${fields.prompt.trim()}\n`;
}

type WriteTargetKind = 'new' | 'samePath' | 'sameFileDifferentCase';

function sameFile(left: fs.BigIntStats, right: fs.BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.ino !== 0n;
}

function assertWritable(root: DefinitionRoot, target: string, sourcePath: string | null): WriteTargetKind {
  let info: fs.BigIntStats;
  try {
    info = fs.lstatSync(target, { bigint: true });
  } catch (error) {
    if (isRecord(error) && error.code === 'ENOENT') return 'new';
    throw new PiHostError('INTERNAL_ERROR', `The subagent file cannot be inspected (${errorMessageOf(error)})`);
  }
  const location = `${root.sourcePrefix}${path.basename(target)}`;
  if (info.isSymbolicLink()) throw invalid(`Refusing a symbolic link: ${location}`);
  if (!info.isFile()) throw invalid(`The path is not a regular file: ${location}`);
  if (target === sourcePath) return 'samePath';
  if (sourcePath !== null) {
    try {
      const sourceInfo = fs.lstatSync(sourcePath, { bigint: true });
      if (sameFile(info, sourceInfo)) return 'sameFileDifferentCase';
    } catch {
      void 0;
    }
  }
  throw conflict(`A subagent file already exists: ${location}`);
}

function writeCaseRename(sourcePath: string, target: string, content: string): void {
  const dir = path.dirname(target);
  const token = randomUUID();
  const staged = path.join(dir, `.pialo-role-${token}.tmp`);
  const backup = path.join(dir, `.pialo-role-${token}.bak`);
  writeFileAtomicSync(staged, content, { mode: 0o600 });
  try {
    fs.renameSync(sourcePath, backup);
  } catch (error) {
    try { fs.unlinkSync(staged); } catch { void 0; }
    throw error;
  }
  try {
    fs.renameSync(staged, target);
  } catch (error) {
    try { fs.renameSync(backup, sourcePath); } catch { void 0; }
    try { fs.unlinkSync(staged); } catch { void 0; }
    throw error;
  }
  try { fs.unlinkSync(backup); } catch { void 0; }
}

export function createAgentDefinitions(options: AgentDefinitionsOptions): AgentDefinitionsStore {
  const { agentDir, trust } = options;
  const lockPath = path.join(options.dataDir, LOCK_FILE);
  const userRoot: DefinitionRoot = {
    scope: 'user', base: agentDir, directory: path.join(agentDir, 'agents'), sourcePrefix: 'user:agents/', filePrefix: 'agents/', precedence: 1,
  };
  const projectRoots = (directory: string): [DefinitionRoot, DefinitionRoot] => [
    { scope: 'project', base: directory, directory: path.join(directory, '.pi', 'agents'), sourcePrefix: 'project:.pi/agents/', filePrefix: '.pi/agents/', precedence: 2 },
    { scope: 'project', base: directory, directory: path.join(directory, '.agents', 'agents'), sourcePrefix: 'project:.agents/agents/', filePrefix: '.agents/agents/', precedence: 3 },
  ];

  const readSnapshot = async (directoryInput: string | null): Promise<AgentDefinitionsSnapshot> => {
    const directory = directoryInput === null ? null : normalizeDirectory(directoryInput);
    const project = directory !== null && trust.isPiResourceTrusted(directory) ? projectRoots(directory) : [];
    return snapshotOf(await scanRoots([userRoot, ...project]), directory, project.length > 0);
  };

  const highestOf = (files: readonly ScannedFile[]): ScannedFile | undefined => files
    .reduce<ScannedFile | undefined>((best, file) => (!best || file.root.precedence > best.root.precedence ? file : best), undefined);

  const write = (createRoot: DefinitionRoot, roots: readonly DefinitionRoot[], scope: DefinitionScan, input: SaveAgentDefinitionInput, fields: AgentDefinitionFields): string => {
    let root = createRoot;
    let sourcePath: string | null = null;
    if (input.sourceName === undefined) {
      if (input.expectedVersion !== undefined) throw invalid('A new subagent has no version to compare');
    } else {
      const name = input.sourceName;
      if (input.expectedVersion === undefined) throw invalid('Editing a subagent requires the version that was read');
      const source = highestOf(scope.files.filter((file) => file.fields.name === name))
        ?? highestOf(scope.files.filter((file) => roleFileBase(file.fileName) === name));
      if (!source) {
        const broken = scope.diagnostics.find((entry) => entry.name === name);
        throw invalid(broken ? `${broken.source} cannot be edited because ${broken.reason}` : `Unknown subagent "${name}" in the ${input.scope} scope`);
      }
      if (source.version !== input.expectedVersion) throw conflict(`The subagent "${name}" changed on disk since it was read`);
      root = source.root;
      sourcePath = source.path;
    }
    const refused = scope.diagnostics.find((entry) => entry.name === '' && entry.source === root.sourcePrefix.slice(0, -1));
    if (refused) throw invalid(`${refused.source} cannot be written because ${refused.reason}`);
    const target = path.join(root.directory, `${fields.name}.md`);
    const targetKind = assertWritable(root, target, sourcePath);
    try {
      if (targetKind === 'sameFileDifferentCase' && sourcePath !== null) {
        writeCaseRename(sourcePath, target, serialize(fields));
      } else {
        writeFileAtomicSync(target, serialize(fields), { mode: 0o600 });
      }
    } catch (error) {
      throw new PiHostError('INTERNAL_ERROR', `The subagent file cannot be written (${errorMessageOf(error)})`);
    }
    if (sourcePath !== null && targetKind === 'new') {
      try {
        fs.unlinkSync(sourcePath);
      } catch (error) {
        try { fs.unlinkSync(target); } catch { void 0; }
        throw new PiHostError('INTERNAL_ERROR', `The subagent "${input.sourceName}" cannot be renamed (${errorMessageOf(error)})`);
      }
    }
    return `${root.sourcePrefix}${path.basename(target)}`;
  };

  return {
    load: (directory) => withFileLock(lockPath, () => readSnapshot(directory ?? null)),
    save: async (input) => {
      const parsed = agentDefinitionFieldsSchema.safeParse(input.definition);
      if (!parsed.success) throw invalid(issueText(parsed.error));
      const fields = toAgentDefinitionFields(parsed.data);
      let createRoot = userRoot;
      let roots: readonly DefinitionRoot[] = [userRoot];
      let directory: string | null = null;
      if (input.scope === 'project') {
        if (input.directory === undefined) throw invalid('A project directory is required');
        if (!trust.isPiResourceTrusted(input.directory)) throw invalid('The project resources are not trusted');
        directory = normalizeDirectory(input.directory);
        const [piAgents, dotAgents] = projectRoots(directory);
        roots = [piAgents, dotAgents];
        createRoot = dotAgents;
      } else if (input.directory !== undefined) {
        directory = normalizeDirectory(input.directory);
      }
      return withFileLock(lockPath, async () => {
        const source = write(createRoot, roots, await scanRoots(roots), input, fields);
        const definition = (await readSnapshot(directory)).definitions.find((entry) => entry.source === source);
        if (!definition) throw new PiHostError('INTERNAL_ERROR', 'The saved subagent file cannot be read back');
        return definition;
      });
    },
    remove: async (input) => {
      let roots: readonly DefinitionRoot[];
      let directory: string | null = null;
      if (input.scope === 'project') {
        if (input.directory === undefined) throw invalid('A project directory is required');
        if (!trust.isPiResourceTrusted(input.directory)) throw invalid('The project resources are not trusted');
        directory = normalizeDirectory(input.directory);
        roots = projectRoots(directory);
      } else {
        roots = [userRoot];
        if (input.directory !== undefined) directory = normalizeDirectory(input.directory);
      }
      return withFileLock(lockPath, async () => {
        const scope = await scanRoots(roots);
        const source = highestOf(scope.files.filter((file) => file.fields.name === input.sourceName))
          ?? highestOf(scope.files.filter((file) => roleFileBase(file.fileName) === input.sourceName));
        if (!source) {
          const broken = scope.diagnostics.find((entry) => entry.name === input.sourceName);
          throw invalid(broken
            ? `${broken.source} cannot be removed because ${broken.reason}`
            : `Unknown subagent "${input.sourceName}" in the ${input.scope} scope`);
        }
        if (source.version !== input.expectedVersion) {
          throw conflict(`The subagent "${input.sourceName}" changed on disk since it was read`);
        }
        try {
          fs.unlinkSync(source.path);
        } catch (error) {
          throw new PiHostError('INTERNAL_ERROR', `The subagent file cannot be removed (${errorMessageOf(error)})`);
        }
        return readSnapshot(directory);
      });
    },
  };
}
