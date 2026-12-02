
import { asNonEmptyString } from '../shared/guards.js';
import { createHash } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'yaml';
import { z } from 'zod';
import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { MAX_TASK_NAME_LENGTH, MAX_TASK_PROMPT_LENGTH } from '../projects/task-text-limits.js';
import { isBoolean } from '../shared/object-guards.js';
import type { JsonObject, JsonValue } from '../shared/json-values.js';

const frontmatterSchema = z.record(z.string(), z.json());

interface MarkdownDocument {
  frontmatter: JsonObject;
  body: string;
}

const parseMarkdownContent = (raw: string): MarkdownDocument => {
  const content = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/);
  if (!match) return { frontmatter: {}, body: content.trim() };
  let source: JsonValue = {};
  try {
    source = yaml.parse(match[1] ?? '') ?? {};
  } catch {
    source = {};
  }
  const parsed = frontmatterSchema.safeParse(source);
  return { frontmatter: parsed.success ? parsed.data : {}, body: (match[2] ?? '').trim() };
};

const parseMarkdown = (filePath: string): MarkdownDocument => (
  parseMarkdownContent(fs.readFileSync(filePath, 'utf8'))
);

const writeMarkdown = (filePath: string, frontmatter: JsonObject, body: string) => {
  const cleaned: JsonObject = {};
  for (const [key, value] of Object.entries(frontmatter)) {
    if (value != null) cleaned[key] = value;
  }
  writeFileAtomicSync(filePath, `---\n${yaml.stringify(cleaned)}---\n\n${body}`, { mode: 0o600 });
};

const getAncestors = (startDir: string, stopDir: string) => {
  const result: string[] = [];
  let current = path.resolve(startDir);
  const resolvedStop = path.resolve(stopDir);
  while (true) {
    result.push(current);
    if (current === resolvedStop) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return result;
};

const findWorktreeRoot = async (startDir: string) => {
  let current = path.resolve(startDir);
  while (true) {
    try {
      await fs.promises.access(path.join(current, '.git'));
      return current;
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
        return null;
      }
    }
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
};

export interface LoopDefinition {
  name: string;
  enabled: boolean;
  schedule: { kind: 'cron'; cron: string; timezone?: string };
  execution: { prompt: string; providerID: string; modelID: string };
}

export interface LoopFile {
  filePath: string;
  scope: 'user' | 'project';
}

export interface DiscoveredLoop extends LoopFile {
  definition: LoopDefinition | null;
  fingerprint?: string;
}

const isLoopFrontmatter = (value: unknown): value is {
  name?: unknown;
  schedule?: unknown;
  model?: unknown;
  timezone?: unknown;
  enabled?: unknown;
} => Boolean(value && typeof value === 'object');

const LOOP_DIR_NAME = 'loops';
const USER_LOOP_ROOT = () => path.join(os.homedir(), '.agents', LOOP_DIR_NAME);

const splitProviderModel = (value: string | null) => {
  const raw = value;
  if (!raw) {
    return null;
  }
  const separator = raw.indexOf('/');
  if (separator <= 0 || separator === raw.length - 1) {
    return null;
  }
  return {
    providerId: raw.slice(0, separator).trim(),
    modelId: raw.slice(separator + 1).trim(),
  };
};

const parseLoopDefinitionFromParsed = (filePath: string, parsed: MarkdownDocument): LoopDefinition | null => {
  const frontmatter = isLoopFrontmatter(parsed.frontmatter)
    ? parsed.frontmatter
    : {};
  const name = asNonEmptyString(frontmatter.name);
  if (!name) {
    console.warn(`[loops] skipped ${filePath}: frontmatter "name" is required`);
    return null;
  }
  if (name.length > MAX_TASK_NAME_LENGTH) {
    console.warn(`[loops] skipped ${filePath}: frontmatter "name" exceeds ${MAX_TASK_NAME_LENGTH} characters`);
    return null;
  }

  const cron = asNonEmptyString(frontmatter.schedule);
  if (!cron) {
    console.warn(`[loops] skipped ${filePath}: frontmatter "schedule" (cron expression) is required`);
    return null;
  }

  const prompt = asNonEmptyString(parsed.body);
  if (!prompt) {
    console.warn(`[loops] skipped ${filePath}: markdown body (the execution prompt) is required`);
    return null;
  }
  if (prompt.length > MAX_TASK_PROMPT_LENGTH) {
    console.warn(`[loops] skipped ${filePath}: markdown body exceeds ${MAX_TASK_PROMPT_LENGTH} characters`);
    return null;
  }

  const providerModel = splitProviderModel(asNonEmptyString(frontmatter.model));
  if (!providerModel) {
    console.warn(`[loops] skipped ${filePath}: frontmatter "model" must be "provider/model"`);
    return null;
  }

  const timezone = asNonEmptyString(frontmatter.timezone);
  const schedule: LoopDefinition['schedule'] = { kind: 'cron', cron };
  if (timezone) schedule.timezone = timezone;
  const execution: LoopDefinition['execution'] = {
    prompt,
    providerID: providerModel.providerId,
    modelID: providerModel.modelId,
  };

  return {
    name,
    enabled: isBoolean(frontmatter.enabled) ? frontmatter.enabled : false,
    schedule,
    execution,
  };
};

const parseLoopDefinitionFromContent = (filePath: string, raw: string): LoopDefinition | null => {
  try {
    return parseLoopDefinitionFromParsed(filePath, parseMarkdownContent(raw));
  } catch (error) {
    console.warn(`[loops] skipped malformed loop file ${filePath}:`, error instanceof Error ? error.message : error);
    return null;
  }
};

export const parseLoopDefinition = (filePath: string): LoopDefinition | null => {
  let parsed;
  try {
    parsed = parseMarkdown(filePath);
  } catch (error) {
    console.warn(`[loops] skipped malformed loop file ${filePath}:`, error instanceof Error ? error.message : error);
    return null;
  }
  return parseLoopDefinitionFromParsed(filePath, parsed);
};

export const loopFingerprint = (definition: LoopDefinition) => createHash('sha256')
  .update(JSON.stringify({ name: definition.name, schedule: definition.schedule, execution: definition.execution }))
  .digest('hex');

export const setLoopFileEnabled = (filePath: string, enabled: boolean) => {
  if (!parseLoopDefinition(filePath)) {
    return false;
  }
  const { frontmatter, body } = parseMarkdown(filePath);
  writeMarkdown(filePath, { ...frontmatter, enabled: Boolean(enabled) }, body);
  return true;
};

const walkLoopMdFiles = async (rootDir: string) => {
  try {
    const entries = await fs.promises.readdir(rootDir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => path.join(rootDir, entry.name))
      .sort();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    console.warn(`[loops] failed to read loop directory ${rootDir}:`, error instanceof Error ? error.message : error);
    return [];
  }
};

export const discoverLoopFiles = async (projectPath: string | null | undefined): Promise<LoopFile[]> => {
  const files: LoopFile[] = [];
  for (const filePath of await walkLoopMdFiles(USER_LOOP_ROOT())) {
    files.push({ filePath, scope: 'user' });
  }
  if (projectPath) {
    const worktreeRoot = (await findWorktreeRoot(projectPath)) || path.resolve(projectPath);
    for (const ancestor of getAncestors(projectPath, worktreeRoot)) {
      const root = path.join(ancestor, '.agents', LOOP_DIR_NAME);
      for (const filePath of await walkLoopMdFiles(root)) {
        files.push({ filePath, scope: 'project' });
      }
    }
  }
  return files;
};

export const discoverLoops = async (projectPath: string | null | undefined): Promise<DiscoveredLoop[]> => {
  const byName = new Map<string, DiscoveredLoop>();
  const loops: DiscoveredLoop[] = [];
  for (const { filePath, scope } of await discoverLoopFiles(projectPath)) {
    let definition: LoopDefinition | null = null;
    try {
      const raw = await fs.promises.readFile(filePath, 'utf8');
      definition = parseLoopDefinitionFromContent(filePath, raw);
    } catch (error) {
      console.warn(`[loops] skipped malformed loop file ${filePath}:`, error instanceof Error ? error.message : error);
    }
    if (!definition) {
      loops.push({ scope, filePath, definition: null });
      continue;
    }
    const existing = byName.get(definition.name);
    if (existing && (existing.scope === 'project' || scope === 'user')) {
      continue;
    }
    byName.set(definition.name, { scope, filePath, definition, fingerprint: loopFingerprint(definition) });
  }
  for (const entry of byName.values()) {
    loops.push(entry);
  }
  return loops;
};
