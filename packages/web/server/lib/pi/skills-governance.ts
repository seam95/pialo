import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type {
  BeforeAgentStartEvent,
  BeforeAgentStartEventResult,
  ContextEvent,
  ContextEventResult,
  ExtensionAPI,
  ExtensionContext,
  ExtensionHandler,
  Skill,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import {
  type CompactionEntry,
  getLatestCompactionEntry,
  loadSkills,
  loadSkillsFromDir,
  stripFrontmatter,
} from '@earendil-works/pi-coding-agent';
import type { ManagedSkillView, SkillScope, WireSkillEntry } from '@pialo/contracts';

import { isRecord, isString } from '../shared/object-guards.js';
import { isAgentVisualizeEnabled } from '../security/visualize-policy.js';
import type { ProjectTrustRuntime } from './project-trust.js';

const SKILL_SEARCH_TOOL = 'skill_search';
const MAX_HINTED_SKILLS = 3;
const MAX_CARRYOVER_SKILL_TOKENS = 5_000;
const MAX_CARRYOVER_TOKENS = 25_000;
export const ALIAS_DIRS = ['.claude/skills', '.github/skills', '.gemini/skills'];
export const BUILT_IN_SKILLS_DIRECTORY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'built-in-skills');
export const VISUALIZE_SKILL_ID = 'builtin:visualize';

export function resolveBuiltInSkillDirs(env: NodeJS.ProcessEnv = process.env): readonly string[] {
  const configured = env.PIALO_BUILTIN_SKILLS_DIR?.trim();
  const directory = configured !== undefined && configured.length > 0 ? path.resolve(configured) : BUILT_IN_SKILLS_DIRECTORY;
  return fs.existsSync(directory) ? [directory] : [];
}
const STOP_WORDS: ReadonlySet<string> = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'into', 'your', 'please', 'about', 'when', 'what', 'have', 'will',
]);

export interface LoadedSkill {
  skill: Skill;
  scope: SkillScope;
}

function normalizeDirectory(directory: string): string {
  try {
    return fs.realpathSync(directory);
  } catch {
    return path.resolve(directory);
  }
}

function isBuiltIn(skill: Skill, builtInDirs: readonly string[] = resolveBuiltInSkillDirs()): boolean {
  const filePath = path.resolve(skill.filePath);
  return builtInDirs.some((directory) => isUnder(directory, filePath));
}

function findGitRepoRoot(startDir: string): string | null {
  let current = path.resolve(startDir);
  while (true) {
    if (fs.existsSync(path.join(current, '.git'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function collectAncestorAgentsSkillDirs(startDir: string, userAgentsSkillsDir: string): string[] {
  const skillDirs: string[] = [];
  const resolvedStart = normalizeDirectory(startDir);
  const resolvedUserAgents = normalizeDirectory(userAgentsSkillsDir);
  const gitRepoRoot = findGitRepoRoot(resolvedStart);
  let current = resolvedStart;
  while (true) {
    const candidate = path.join(current, '.agents', 'skills');
    if (normalizeDirectory(candidate) !== resolvedUserAgents) skillDirs.push(candidate);
    if (gitRepoRoot && current === gitRepoRoot) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return skillDirs;
}

function scopeOf(
  skill: Skill,
  cwd: string,
  builtInDirs: readonly string[] = resolveBuiltInSkillDirs(),
  projectAgentsDirs: readonly string[] = [],
): SkillScope {
  const filePath = path.resolve(skill.filePath);
  if (isBuiltIn(skill, builtInDirs)) return 'builtin';
  const alias = ALIAS_DIRS.some((relative) => isUnder(path.join(cwd, relative), filePath))
    || isUnder(path.join(cwd, '.claude'), filePath);
  if (alias) return 'alias';
  if (
    isUnder(path.join(cwd, '.pi'), filePath)
    || isUnder(path.join(cwd, '.agents'), filePath)
    || projectAgentsDirs.some((directory) => isUnder(directory, filePath))
  ) {
    return 'project';
  }
  return skill.sourceInfo?.source === 'builtin' ? 'builtin' : 'user';
}

export interface SkillAdmissionInput {
  cwd: string;
  agentDir: string;
  trust: ProjectTrustRuntime;
  builtInSkillDirs?: readonly string[] | undefined;
  homeDir?: string | undefined;
}

const ADMISSION_ORDER = { project: 0, user: 2, builtin: 5, alias: 6 } satisfies Record<SkillScope, number>;

export function admittedSkills(input: SkillAdmissionInput): LoadedSkill[] {
  const cwd = normalizeDirectory(input.cwd);
  const builtInDirs = input.builtInSkillDirs ?? resolveBuiltInSkillDirs();
  const homeDir = normalizeDirectory(input.homeDir ?? os.homedir());
  const userAgentsSkillsDir = path.join(homeDir, '.agents', 'skills');
  const projectAgentsDirs = collectAncestorAgentsSkillDirs(cwd, userAgentsSkillsDir);
  const projectSkills = path.join(cwd, '.pi', 'skills');
  const userSkills = path.join(input.agentDir, 'skills');
  const aliasPaths = ALIAS_DIRS
    .map((relative) => path.join(cwd, relative))
    .filter((candidate) => fs.existsSync(candidate));
  const skillPaths = [
    projectSkills,
    ...projectAgentsDirs,
    userSkills,
    userAgentsSkillsDir,
    ...aliasPaths,
    ...builtInDirs,
  ].filter((candidate) => fs.existsSync(candidate));
  const loaded = skillPaths.flatMap((directory) => loadSkillsFromDir({ dir: directory, source: 'path' }).skills);
  const admitted = filterAdmittedSkills(cwd, loaded, input.trust, input.agentDir, builtInDirs, homeDir);
  const winners = new Map<string, LoadedSkill>();
  for (const skill of admitted) {
    const scope = scopeOf(skill, cwd, builtInDirs, projectAgentsDirs);
    const existing = winners.get(skill.name);
    if (!existing || ADMISSION_ORDER[scope] < ADMISSION_ORDER[existing.scope]) {
      winners.set(skill.name, { skill, scope });
    }
  }
  return [...winners.values()];
}

export function wireSkillsOf(skills: readonly LoadedSkill[]): WireSkillEntry[] {
  return skills.map(({ skill, scope }) => ({
    name: skill.name,
    description: skill.description,
    path: skill.filePath,
    scope,
    disableModelInvocation: skill.disableModelInvocation,
  }));
}

export interface SkillResourceMetadata {
  source: string;
  scope: 'user' | 'project' | 'temporary';
  origin: 'package' | 'top-level';
  baseDir?: string;
  packageRoot?: string;
}

export interface SkillResourceInput {
  path: string;
  enabled: boolean;
  metadata: SkillResourceMetadata;
}

export interface SkillCandidate {
  id: string;
  skill: Skill;
  scope: SkillScope;
  readOnly: boolean;
  enabledBySettings: boolean;
  rank: number;
  packageSource?: string;
}

const ALIAS_RANK = 6;

function toPosixPath(value: string): string {
  return value.split(path.sep).join('/');
}

function relativePathOf(root: string, filePath: string): string {
  return toPosixPath(path.relative(path.resolve(root), path.resolve(filePath)));
}

function isUnder(root: string, filePath: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(filePath));
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

interface SkillIdentity {
  id: string;
  scope: SkillScope;
  readOnly: boolean;
  packageSource?: string;
}

function candidateIdentity(
  skill: Skill,
  cwd: string,
  agentDir: string,
  metadata?: SkillResourceMetadata,
  builtInDirs: readonly string[] = resolveBuiltInSkillDirs(),
  homeDir: string = os.homedir(),
): SkillIdentity {
  const filePath = path.resolve(skill.filePath);
  const sourceInfo = skill.sourceInfo;
  const userAgentsSkillsDir = path.join(normalizeDirectory(homeDir), '.agents', 'skills');
  const projectAgentsDirs = collectAncestorAgentsSkillDirs(cwd, userAgentsSkillsDir);
  if (isBuiltIn(skill, builtInDirs) || sourceInfo.source === 'builtin') {
    return { id: `builtin:${skill.name}`, scope: 'builtin', readOnly: true };
  }
  if (metadata?.origin === 'package' || sourceInfo.origin === 'package') {
    const source = metadata?.source ?? sourceInfo.source;
    const root = metadata?.packageRoot ?? metadata?.baseDir ?? sourceInfo.baseDir ?? path.dirname(filePath);
    return {
      id: `package:${source}:${relativePathOf(root, filePath)}`,
      scope: sourceInfo.scope === 'project' ? 'project' : 'user',
      readOnly: true,
      packageSource: source,
    };
  }
  if (isUnder(path.join(cwd, '.pi'), filePath)) {
    return { id: `project:${relativePathOf(cwd, filePath)}`, scope: 'project', readOnly: false };
  }
  if (ALIAS_DIRS.some((relative) => isUnder(path.join(cwd, relative), filePath)) || isUnder(path.join(cwd, '.claude'), filePath)) {
    return { id: `alias:${relativePathOf(cwd, filePath)}`, scope: 'alias', readOnly: true };
  }
  if (isUnder(path.join(cwd, '.agents'), filePath) || projectAgentsDirs.some((directory) => isUnder(directory, filePath))) {
    return { id: `project-agents:${relativePathOf(cwd, filePath)}`, scope: 'project', readOnly: true };
  }
  if (isUnder(path.join(agentDir, 'skills'), filePath)) {
    return { id: `user:${relativePathOf(agentDir, filePath)}`, scope: 'user', readOnly: false };
  }
  if (isUnder(userAgentsSkillsDir, filePath)) {
    return { id: `user-agents:${relativePathOf(path.dirname(userAgentsSkillsDir), filePath)}`, scope: 'user', readOnly: true };
  }
  if (sourceInfo.scope === 'project') {
    return { id: `project-agents:${relativePathOf(cwd, filePath)}`, scope: 'project', readOnly: true };
  }
  const base = sourceInfo.baseDir ?? path.dirname(filePath);
  return { id: `user-agents:${relativePathOf(base, filePath)}`, scope: 'user', readOnly: true };
}

function candidateRank(metadata: SkillResourceMetadata | undefined, scope: SkillScope): number {
  if (scope === 'alias') return ALIAS_RANK;
  if (scope === 'builtin') return 5;
  if (metadata?.origin === 'package') return 4;
  const base = metadata?.scope === 'project' || scope === 'project' ? 0 : 2;
  return base + (metadata?.source === 'local' ? 0 : 1);
}

export interface DiscoverSkillCandidatesInput {
  cwd: string;
  agentDir: string;
  resources?: readonly SkillResourceInput[];
  aliasDirectories?: readonly string[];
  skills?: readonly Skill[];
  builtInSkillDirs?: readonly string[] | undefined;
}

export function discoverSkillCandidates(input: DiscoverSkillCandidatesInput): SkillCandidate[] {
  const builtInDirs = input.builtInSkillDirs ?? resolveBuiltInSkillDirs();
  const candidates: SkillCandidate[] = [];
  const seen = new Set<string>();
  const push = (candidate: SkillCandidate): void => {
    if (candidate.id === VISUALIZE_SKILL_ID) return;
    if (seen.has(candidate.id)) return;
    seen.add(candidate.id);
    candidates.push(candidate);
  };

  for (const resource of input.resources ?? []) {
    const loaded = loadSkills({
      cwd: input.cwd,
      agentDir: input.agentDir,
      skillPaths: [resource.path],
      includeDefaults: false,
    });
    for (const skill of loaded.skills) {
      const identity = candidateIdentity(skill, input.cwd, input.agentDir, resource.metadata, builtInDirs);
      push({
        ...identity,
        skill,
        enabledBySettings: resource.enabled,
        rank: candidateRank(resource.metadata, identity.scope),
      });
    }
  }
  for (const directory of builtInDirs) {
    for (const skill of loadSkillsFromDir({ dir: directory, source: 'builtin' }).skills) {
      const identity = candidateIdentity(skill, input.cwd, input.agentDir, undefined, builtInDirs);
      push({ ...identity, skill, enabledBySettings: true, rank: candidateRank(undefined, identity.scope) });
    }
  }
  for (const directory of input.aliasDirectories ?? []) {
    for (const skill of loadSkillsFromDir({ dir: directory, source: 'path' }).skills) {
      const identity = candidateIdentity(skill, input.cwd, input.agentDir, undefined, builtInDirs);
      push({ ...identity, skill, enabledBySettings: true, rank: ALIAS_RANK });
    }
  }
  for (const skill of input.skills ?? []) {
    const identity = candidateIdentity(skill, input.cwd, input.agentDir, undefined, builtInDirs);
    push({
      ...identity,
      skill,
      enabledBySettings: true,
      rank: candidateRank(undefined, identity.scope),
    });
  }
  return candidates;
}

interface SkillSwitchInput {
  id: string;
  scope: SkillScope;
  packageSource?: string | undefined;
  enabledBySettings?: boolean;
  override: boolean | null;
  globalDisabled: ReadonlySet<string>;
}

interface SkillSwitchState {
  globalEnabled: boolean;
  enabled: boolean;
}

export function skillSwitchState(input: SkillSwitchInput): SkillSwitchState {
  if (input.packageSource !== undefined) {
    const enabled = input.enabledBySettings ?? true;
    return { globalEnabled: enabled, enabled };
  }
  if (input.scope === 'project' || input.scope === 'alias') {
    return { globalEnabled: true, enabled: input.override ?? true };
  }
  const globalEnabled = !input.globalDisabled.has(input.id);
  return { globalEnabled, enabled: globalEnabled && (input.override ?? true) };
}

export interface ManagedSkillsInput {
  cwd: string;
  candidates: readonly SkillCandidate[];
  trust: ProjectTrustRuntime;
}

export function managedSkills(input: ManagedSkillsInput): ManagedSkillView[] {
  const switches = input.trust.skillSwitches(input.cwd);
  const disabled = new Set(switches.globalDisabledSkills);
  const overrides = switches.skillOverrides;
  const acknowledged = new Set(input.trust.acknowledgedSkills(input.cwd));
  const piTrusted = input.trust.isPiResourceTrusted(input.cwd);
  const aliasTrusted = input.trust.isAliasTrusted(input.cwd);

  const ordered = [...input.candidates].sort((left, right) => left.rank - right.rank);
  const views = ordered.map((candidate): ManagedSkillView => {
    const override = overrides[candidate.id] ?? null;
    const { globalEnabled, enabled } = skillSwitchState({
      id: candidate.id,
      scope: candidate.scope,
      packageSource: candidate.packageSource,
      enabledBySettings: candidate.enabledBySettings,
      override,
      globalDisabled: disabled,
    });
    const admitted = candidate.scope === 'project'
      ? piTrusted
      : candidate.scope === 'alias'
        ? aliasTrusted && acknowledged.has(candidate.skill.name)
        : true;
    const view: ManagedSkillView = {
      id: candidate.id,
      name: candidate.skill.name,
      description: candidate.skill.description,
      path: candidate.skill.filePath,
      scope: candidate.scope,
      enabled,
      readOnly: candidate.readOnly,
      shadowed: false,
      effective: false,
      admitted,
      globalEnabled,
      projectOverride: override,
      disableModelInvocation: candidate.skill.disableModelInvocation,
    };
    if (candidate.packageSource !== undefined) view.packageSource = candidate.packageSource;
    return view;
  });

  const byName = new Map<string, ManagedSkillView[]>();
  for (const view of views) {
    const group = byName.get(view.name);
    if (group) group.push(view);
    else byName.set(view.name, [view]);
  }
  for (const group of byName.values()) {
    const winner = group.find((view) => view.admitted && view.enabled);
    for (const view of group) {
      view.effective = view === winner;
      view.shadowed = winner !== undefined && view !== winner && view.admitted && view.enabled;
    }
  }
  return views;
}

function tokensOf(value: string): string[] {
  const tokens = new Set<string>();
  for (const part of value.toLowerCase().split(/[^\p{L}\p{N}_-]+/u)) {
    if (!part) continue;
    if (/\p{Script=Han}/u.test(part)) {
      tokens.add(part);
      for (const run of part.match(/\p{Script=Han}{2,}/gu) ?? []) {
        for (let index = 0; index <= run.length - 2; index += 1) {
          tokens.add(run.slice(index, index + 2));
        }
      }
      continue;
    }
    if (part.length >= 2 && !STOP_WORDS.has(part)) {
      tokens.add(part);
    }
  }
  return [...tokens];
}

function scoreSkill(query: readonly string[], entry: LoadedSkill): number {
  const name = entry.skill.name.toLowerCase();
  const description = entry.skill.description.toLowerCase();
  let score = 0;
  for (const term of query) {
    if (name.includes(term)) score += 3;
    if (description.includes(term)) score += 1;
  }
  return score;
}

const parameters = {
  type: 'object',
  properties: {
    query: { type: 'string' },
  },
  required: ['query'],
  additionalProperties: false,
};
// SAFETY: Pi validates the arguments against this JSON Schema through TypeBox.
const toolParameters = parameters as ToolDefinition['parameters'];

export interface SkillCatalogInput {
  cwd: string;
  skills: () => LoadedSkill[];
  admit?: (skills: readonly Skill[]) => readonly Skill[];
}

export interface SkillCatalogHooks {
  registerTool(tool: ToolDefinition): void;
  onTurnStart(handler: CatalogTurnStart): void;
  onCompacted(handler: () => void): void;
}

export interface CatalogTurnStartEvent {
  messageType: BeforeAgentStartEvent['messageType'];
  prompt: string;
  systemPromptOptions: { skills: Skill[]; sections?: Record<string, string> };
}

export interface CatalogTurnContext {
  model?: { contextWindow?: number };
}

export type CatalogTurnStart = (event: CatalogTurnStartEvent, ctx: CatalogTurnContext) => BeforeAgentStartEventResult | void;

export function createSkillCatalogExtension(input: SkillCatalogInput): (pi: ExtensionAPI) => void {
  return (pi: ExtensionAPI): void => bindSkillCatalog(input, {
    registerTool: (tool) => pi.registerTool(tool),
    onTurnStart: (handler) => {
      // SAFETY: the catalog reads three fields of the turn start, and every BeforeAgentStartEvent carries them; the handler's narrower parameter is a subset of what Pi passes.
      pi.on('before_agent_start', handler as ExtensionHandler<BeforeAgentStartEvent, BeforeAgentStartEventResult>);
    },
    onCompacted: (handler) => { pi.on('session_compact', handler); },
  });
}

function mergePromptSkills(
  configured: readonly LoadedSkill[],
  promptSkills: readonly Skill[],
  cwd: string,
  admit?: (skills: readonly Skill[]) => readonly Skill[],
) {
  const seen = new Set(configured.map((entry) => entry.skill.name));
  const extras: LoadedSkill[] = [];
  for (const skill of admit ? admit(promptSkills) : promptSkills) {
    if (seen.has(skill.name)) continue;
    seen.add(skill.name);
    const scope = skill.sourceInfo?.origin === 'package' && skill.sourceInfo.scope === 'project'
      ? 'project'
      : scopeOf(skill, cwd);
    extras.push({ skill, scope });
  }
  return { merged: [...configured, ...extras], extras };
}

export function bindSkillCatalog(input: SkillCatalogInput, hooks: SkillCatalogHooks): void {
  const hinted = new Set<string>();
  let extraSkills: LoadedSkill[] = [];
  const allCatalogSkills = (): LoadedSkill[] => {
    const configured = input.skills();
    if (extraSkills.length === 0) return configured;
    const seen = new Set(configured.map((entry) => entry.skill.name));
    return [...configured, ...extraSkills.filter((entry) => !seen.has(entry.skill.name))];
  };
  hooks.registerTool({
    name: SKILL_SEARCH_TOOL,
    label: 'Search skills',
    description: 'Find installed skills by name or description. Load a skill before following its instructions.',
    parameters: toolParameters,
    async execute(_toolCallId, rawArguments) {
      const query = isRecord(rawArguments) && isString(rawArguments.query) ? rawArguments.query : '';
      const terms = tokensOf(query);
      const ranked = allCatalogSkills()
        .filter((entry) => !entry.skill.disableModelInvocation)
        .map((entry) => ({ entry, score: scoreSkill(terms, entry) }))
        .filter((candidate) => candidate.score > 0)
        .sort((left, right) => right.score - left.score)
        .slice(0, 8);
      if (ranked.length === 0) {
        return {
          content: [{ type: 'text', text: 'No matching skills were found.' }],
          details: { skills: [] },
        };
      }
      const lines = ranked.map(({ entry }) => `- ${entry.skill.name}: ${entry.skill.description} (${entry.skill.filePath})`);
      return {
        content: [{ type: 'text', text: `Matching skills:\n${lines.join('\n')}` }],
        details: { skills: ranked.map(({ entry }) => entry.skill.name) },
      };
    },
  });

  const onTurnStart: CatalogTurnStart = (event, ctx): BeforeAgentStartEventResult | void => {
    const contextWindow = ctx.model?.contextWindow ?? 128_000;
    const budgetChars = Math.min(
      Math.max(4_000, Math.floor(contextWindow * 0.02)),
      Math.min(8_000, Math.floor(contextWindow * 0.1)),
    ) * 4;
    const { merged, extras } = mergePromptSkills(input.skills(), event.systemPromptOptions.skills, input.cwd, input.admit);
    extraSkills = extras;
    const visible = merged.filter((entry) => !entry.skill.disableModelInvocation);
    const priority = { project: 0, builtin: 1, user: 2, alias: 3 } satisfies Record<SkillScope, number>;
    const sorted = [...visible].sort((left, right) => priority[left.scope] - priority[right.scope]);
    const kept: Skill[] = [];
    const shown = new Set<string>();
    let used = 0;
    for (const entry of sorted) {
      const cost = entry.skill.name.length + entry.skill.description.length + entry.skill.filePath.length + 64;
      if (used + cost > budgetChars) continue;
      used += cost;
      kept.push(entry.skill);
      shown.add(entry.skill.name);
    }
    event.systemPromptOptions.skills = kept;
    const omitted = sorted.length - kept.length;
    if (omitted > 0) {
      event.systemPromptOptions.sections = {
        ...event.systemPromptOptions.sections,
        skill_search: `${omitted} more skills are available. Use the ${SKILL_SEARCH_TOOL} tool to find them.`,
      };
    } else if (event.systemPromptOptions.sections?.skill_search !== undefined) {
      const { skill_search: _removed, ...rest } = event.systemPromptOptions.sections;
      event.systemPromptOptions.sections = rest;
    }
    if (event.messageType !== 'user') return;
    const terms = tokensOf(event.prompt);
    if (terms.length === 0) return;
    const candidates = visible
      .filter((entry) => !shown.has(entry.skill.name) && !hinted.has(entry.skill.name))
      .map((entry) => ({ entry, score: scoreSkill(terms, entry) }))
      .filter((candidate) => candidate.score > 0)
      .sort((left, right) => right.score - left.score)
      .slice(0, MAX_HINTED_SKILLS);
    if (candidates.length === 0) return;
    for (const { entry } of candidates) hinted.add(entry.skill.name);
    const lines = candidates.map(({ entry }) => `- ${entry.skill.name}: ${entry.skill.description}`);
    return {
      message: {
        customType: 'skill-hint',
        content: `Possibly relevant skills (use ${SKILL_SEARCH_TOOL} or read the SKILL.md before relying on them):\n${lines.join('\n')}`,
        display: false,
      },
    };
  };
  hooks.onTurnStart(onTurnStart);
  hooks.onCompacted(() => {
    hinted.clear();
  });
}

function resolveReadTarget(target: string, cwd: string): string {
  const trimmed = target.trim();
  const stripped = trimmed.startsWith('@') ? trimmed.slice(1) : trimmed;
  if (stripped === '~') return os.homedir();
  if (stripped.startsWith('~/') || (process.platform === 'win32' && stripped.startsWith('~\\'))) {
    return path.join(os.homedir(), stripped.slice(2));
  }
  return path.resolve(cwd, stripped);
}

function skillPathsFromReads(entries: readonly unknown[], skills: readonly LoadedSkill[], cwd: string): string[] {
  const byPath = new Map(skills.map((entry) => [path.resolve(entry.skill.filePath), entry.skill.name]));
  const names: string[] = [];
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    if (entry.type === 'message' && isRecord(entry.message) && entry.message.role === 'assistant' && Array.isArray(entry.message.content)) {
      for (const block of entry.message.content) {
        if (!isRecord(block) || block.type !== 'toolCall' || block.name !== 'read' || !isRecord(block.arguments)) continue;
        const target = block.arguments.path;
        if (!isString(target)) continue;
        const name = byPath.get(resolveReadTarget(target, cwd));
        if (name) names.push(name);
      }
    }
    if (entry.type === 'message' && isRecord(entry.message) && entry.message.role === 'user') {
      const content = entry.message.content;
      const text = isString(content)
        ? content
        : Array.isArray(content)
          ? content.filter((block) => isRecord(block) && block.type === 'text').map((block) => (isRecord(block) ? String(block.text) : '')).join('\n')
          : '';
      for (const match of text.matchAll(/\/skill:([A-Za-z0-9_.-]+)/g)) {
        if (match[1]) names.push(match[1]);
      }
      for (const match of text.matchAll(/<skill\s+name="([^"]+)"/g)) {
        if (match[1]) names.push(match[1]);
      }
    }
  }
  return names;
}

export function createSkillCarryoverExtension(input: SkillCatalogInput): (pi: ExtensionAPI) => void {
  return (pi: ExtensionAPI): void => {
    let extraSkills: LoadedSkill[] = [];
    pi.on('before_agent_start', (event) => {
      extraSkills = mergePromptSkills(input.skills(), event.systemPromptOptions.skills, input.cwd, input.admit).extras;
    });
    pi.on('context', (event: ContextEvent, ctx: ExtensionContext): ContextEventResult | void => {
      const entries = ctx.sessionManager.getBranch();
      const compaction: CompactionEntry | null = getLatestCompactionEntry(entries);
      if (!compaction) return;
      const compactionIndex = entries.findIndex((entry) => entry.id === compaction.id);
      if (compactionIndex < 0) return;
      const configured = input.skills();
      const seen = new Set(configured.map((entry) => entry.skill.name));
      const skills = [...configured, ...extraSkills.filter((entry) => !seen.has(entry.skill.name))];
      const before = entries.slice(0, compactionIndex);
      const after = entries.slice(compactionIndex + 1);
      const readBefore = skillPathsFromReads(before, skills, input.cwd);
      const readAfter = new Set(skillPathsFromReads(after, skills, input.cwd));
      const names = [...new Set(readBefore.filter((name) => !readAfter.has(name)))];
      if (names.length === 0) return;
      const contextWindow = ctx.model?.contextWindow ?? 128_000;
      const totalBudget = Math.min(MAX_CARRYOVER_TOKENS, Math.floor(contextWindow * 0.1));
      let budget = totalBudget;
      const blocks: string[] = [];
      for (const name of [...names].reverse()) {
        const entry = skills.find((candidate) => candidate.skill.name === name);
        if (!entry) continue;
        let source: string;
        try {
          source = stripFrontmatter(fs.readFileSync(entry.skill.filePath, 'utf8'));
        } catch {
          continue;
        }
        const tokens = Math.ceil(source.length / 4);
        if (tokens > MAX_CARRYOVER_SKILL_TOKENS || budget - tokens < 0) continue;
        budget -= tokens;
        blocks.push(`## ${name}\n\n${source}`);
      }
      if (blocks.length === 0) return;
      const index = event.messages.findIndex((message) => isRecord(message) && message.role === 'compactionSummary');
      if (index < 0) return;
      const following = event.messages.slice(index + 1);
      if (following.some((message) => isRecord(message) && message.role === 'custom' && message.customType === 'skill-carryover')) return;
      const carryover = {
        role: 'custom' as const,
        customType: 'skill-carryover',
        content: blocks.join('\n\n'),
        display: false,
        timestamp: Date.now(),
      };
      // SAFETY: the carryover message is a Pi CustomMessage, which is part of AgentMessage.
      const injected = carryover as (typeof event.messages)[number];
      return { messages: [...event.messages.slice(0, index + 1), injected, ...following] };
    });
  };
}

export function filterAdmittedSkills(
  cwdInput: string,
  skills: readonly Skill[],
  trust: ProjectTrustRuntime,
  agentDir: string,
  builtInSkillDirs: readonly string[] = resolveBuiltInSkillDirs(),
  homeDir: string = os.homedir(),
): Skill[] {
  const cwd = normalizeDirectory(cwdInput);
  const normalizedHome = normalizeDirectory(homeDir);
  const userAgentsSkillsDir = path.join(normalizedHome, '.agents', 'skills');
  const projectAgentsDirs = collectAncestorAgentsSkillDirs(cwd, userAgentsSkillsDir);
  const acknowledged = new Set(trust.acknowledgedSkills(cwd));
  const piTrusted = trust.isPiResourceTrusted(cwd);
  const aliasTrusted = trust.isAliasTrusted(cwd);
  const switches = trust.skillSwitches(cwd);
  const disabled = new Set(switches.globalDisabledSkills);
  const overrides = switches.skillOverrides;
  return skills.filter((skill) => {
    const scope = scopeOf(skill, cwd, builtInSkillDirs, projectAgentsDirs);
    if (scope === 'project' && !piTrusted) return false;
    if (scope === 'alias' && (!aliasTrusted || !acknowledged.has(skill.name))) return false;
    if (skill.sourceInfo?.origin === 'package') return true;
    const id = candidateIdentity(skill, cwd, agentDir, undefined, builtInSkillDirs, normalizedHome).id;
    if (id === VISUALIZE_SKILL_ID && !isAgentVisualizeEnabled()) return false;
    return skillSwitchState({
      id,
      scope,
      override: overrides[id] ?? null,
      globalDisabled: disabled,
    }).enabled;
  });
}
