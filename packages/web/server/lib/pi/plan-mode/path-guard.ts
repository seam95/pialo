import { constants as fsConstants, lstatSync, mkdirSync, openSync, closeSync, fstatSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { normalizePlanModeDirectory } from '@pialo/contracts';

import { isRecord, isString } from '../../shared/object-guards.js';

export type PlanPathDecision =
  | { allowed: true; normalizedRelativePath: string; resolvedPath: string }
  | { allowed: false; reason: string };

export type ExtractTargetPathResult =
  | { ok: true; rawPath: string }
  | { ok: false; reason: string };

export interface CheckPlanWritePathInput {
  sessionDirectory: string;
  planDirectory: string;
  planPath: string | null;
  rawTargetPath: string;
  toolName?: 'write' | 'edit';
}

const WINDOWS_SHELL_PATH = /^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/i;
const UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;
const AM_PM_SPACE = / (AM|PM)\./gi;
const MARKDOWN_EXTENSION = /\.(md|markdown)$/i;
const NARROW_NO_BREAK_SPACE = '\u202F';

const pathAliasKeys = ['path', 'filePath', 'file_path'] as const;

const hasControlCharacter = (value: string): boolean => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
};

const isInsideRoot = (root: string, candidate: string): boolean => (
  candidate === root || candidate.startsWith(root.endsWith(path.sep) ? root : `${root}${path.sep}`)
);

const isErrWithCode = (cause: unknown, code: string): boolean => (
  isRecord(cause) && cause.code === code
);

const isWritableInputSchema = z.object({
  path: z.string().optional(),
  filePath: z.string().optional(),
  file_path: z.string().optional(),
}).passthrough();

export const extractWriteEditTargetPath = z.unknown().transform((input): ExtractTargetPathResult => {
  if (!isRecord(input)) {
    return { ok: false, reason: 'Tool input must be an object with a string path.' };
  }
  const present: string[] = [];
  for (const key of pathAliasKeys) {
    if (!(key in input) || input[key] === undefined) continue;
    const value = input[key];
    if (!isString(value)) {
      return { ok: false, reason: `Tool argument "${key}" must be a string.` };
    }
    present.push(value);
  }
  const parsed = isWritableInputSchema.safeParse(input);
  if (!parsed.success || present.length === 0) {
    return { ok: false, reason: 'Missing target file path.' };
  }
  const first = present[0];
  if (first === undefined || first.trim().length === 0) {
    return { ok: false, reason: 'Target file path cannot be empty.' };
  }
  for (let index = 1; index < present.length; index += 1) {
    if (present[index] !== first) {
      return { ok: false, reason: 'Conflicting path arguments are not allowed in Plan mode.' };
    }
  }
  if (hasControlCharacter(first)) {
    return { ok: false, reason: 'Target file path cannot contain control characters.' };
  }
  if (parsed.data.path === undefined) {
    return { ok: false, reason: 'Pi write and edit tools require the "path" argument.' };
  }
  return { ok: true, rawPath: parsed.data.path };
}).parse;

const normalizeWindowsShellPath = (filePath: string): string => {
  if (!filePath.startsWith('/') || filePath.startsWith('//') || filePath.includes('\\')) return filePath;
  const match = filePath.match(WINDOWS_SHELL_PATH);
  if (!match || !match[1]) return filePath;
  const suffix = match[2] ? match[2].replaceAll('/', '\\') : '';
  return `${match[1].toUpperCase()}:\\${suffix}`;
};

const piNormalizePath = (input: string): string => {
  let normalized = input;
  if (process.platform === 'win32') {
    normalized = normalizeWindowsShellPath(normalized);
  }
  const home = homedir();
  if (normalized === '~') return home;
  if (normalized.startsWith('~/') || (process.platform === 'win32' && normalized.startsWith('~\\'))) {
    return path.join(home, normalized.slice(2));
  }
  if (/^file:\/\//.test(normalized)) {
    return fileURLToPath(normalized);
  }
  return normalized;
};

const piResolveToCwd = (filePath: string, cwd: string): string => {
  const normalized = piNormalizePath(filePath);
  const normalizedBase = piNormalizePath(cwd);
  return path.isAbsolute(normalized) ? path.resolve(normalized) : path.resolve(normalizedBase, normalized);
};

const variants = (filePath: string): string[] => {
  const decomposed = filePath.normalize('NFD');
  return [
    filePath,
    filePath.replace(AM_PM_SPACE, `${NARROW_NO_BREAK_SPACE}$1.`),
    decomposed,
    filePath.replace(/'/g, '\u2019'),
    decomposed.replace(/'/g, '\u2019'),
  ];
};

const forms = (filePath: string): string[] => (
  [...variants(filePath), ...variants(filePath.replace(UNICODE_SPACES, ' '))]
);

const urlForms = (href: string): string[] => {
  let url: URL;
  let names: string[][];
  try {
    url = new URL(href);
    names = url.pathname.split('/').map((name) => forms(decodeURIComponent(name)));
  } catch {
    return [];
  }
  const firstNames = names[0];
  if (!firstNames) return [];
  const changed = new Set<string>();
  for (let form = 1; form < firstNames.length; form += 1) {
    if (names.every((name) => name[form] === name[0])) continue;
    const varied = new URL(url);
    varied.pathname = names.map((name) => encodeURIComponent(name[form] ?? name[0] ?? '').replace(/%3A/gi, ':')).join('/');
    changed.add(varied.href);
  }
  return [...changed];
};

const piReadCandidates = (filePath: string, cwd: string): { ok: true; paths: string[] } | { ok: false; reason: string } => {
  const spellings = filePath.startsWith('file://') ? [filePath, ...urlForms(filePath)] : forms(filePath);
  const unique = new Set<string>();
  try {
    for (const spelling of spellings) {
      unique.add(piResolveToCwd(spelling, cwd));
    }
  } catch (cause) {
    return { ok: false, reason: `Invalid target path: ${cause instanceof Error ? cause.message : String(cause)}` };
  }
  return { ok: true, paths: [...unique] };
};

export const isPlanMarkdownRelativePath = (relativePath: string): boolean => (
  MARKDOWN_EXTENSION.test(relativePath)
);

const samePlanPath = (left: string, right: string): boolean => (
  process.platform === 'darwin' || process.platform === 'win32'
    ? left.toLowerCase() === right.toLowerCase()
    : left === right
);

const inspectExistingSegments = (
  root: string,
  relativePath: string,
  expectLeafFile: boolean,
): { ok: true; deepestExistingDir: string } | { ok: false; reason: string } => {
  const segments = relativePath.split(path.sep).filter((segment) => segment.length > 0);
  let current = root;
  let deepestExistingDir = root;
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (!segment) continue;
    current = path.join(current, segment);
    const isLeaf = expectLeafFile && index === segments.length - 1;
    let stat;
    try {
      stat = lstatSync(current);
    } catch (cause) {
      if (isErrWithCode(cause, 'ENOENT')) {
        return { ok: true, deepestExistingDir };
      }
      return { ok: false, reason: `Unable to inspect path component "${segment}".` };
    }
    if (stat.isSymbolicLink()) {
      return { ok: false, reason: `Symbolic link "${segment}" is not allowed inside the plan directory.` };
    }
    if (isLeaf) {
      if (!stat.isFile()) {
        return { ok: false, reason: 'Plan target must be a regular Markdown file.' };
      }
      if (stat.nlink > 1) {
        return { ok: false, reason: 'Plan target cannot have multiple hard links.' };
      }
      return { ok: true, deepestExistingDir };
    }
    if (!stat.isDirectory()) {
      return { ok: false, reason: `Path component "${segment}" is not a directory.` };
    }
    deepestExistingDir = current;
  }
  return { ok: true, deepestExistingDir };
};

const verifyDirectoryChain = (realRoot: string, planRoot: string): { ok: true; planRootExists: boolean } | { ok: false; reason: string } => {
  const rel = path.relative(realRoot, planRoot);
  const inspected = inspectExistingSegments(realRoot, rel, false);
  if (!inspected.ok) return inspected;
  let realAncestor: string;
  try {
    realAncestor = realpathSync(inspected.deepestExistingDir);
  } catch {
    return { ok: false, reason: 'Unable to resolve the plan directory path.' };
  }
  if (!isInsideRoot(realRoot, realAncestor)) {
    return { ok: false, reason: 'Plan directory resolves outside the session workspace.' };
  }
  try {
    const planStat = lstatSync(planRoot);
    if (planStat.isSymbolicLink() || !planStat.isDirectory()) {
      return { ok: false, reason: 'Plan directory must be a real directory inside the workspace.' };
    }
    const realPlanRoot = realpathSync(planRoot);
    if (!isInsideRoot(realRoot, realPlanRoot)) {
      return { ok: false, reason: 'Plan directory resolves outside the session workspace.' };
    }
    return { ok: true, planRootExists: true };
  } catch (cause) {
    if (isErrWithCode(cause, 'ENOENT')) return { ok: true, planRootExists: false };
    return { ok: false, reason: 'Unable to verify plan directory.' };
  }
};

const validateSingleCandidate = (
  realRoot: string,
  planRoot: string,
  normalizedPlanDir: string,
  planRootExists: boolean,
  planPath: string | null,
  candidate: string,
): PlanPathDecision => {
  const denialTarget = planPath ?? `${normalizedPlanDir}/*.md`;
  const relFromPlanRoot = path.relative(planRoot, candidate);
  if (relFromPlanRoot.length === 0) {
    return { allowed: false, reason: `Plan mode only allows writing a Markdown file (${denialTarget}), not the directory itself.` };
  }
  if (path.isAbsolute(relFromPlanRoot)) {
    return { allowed: false, reason: `Plan mode only allows writing ${denialTarget}.` };
  }
  const relSegments = relFromPlanRoot.split(path.sep);
  for (const segment of relSegments) {
    if (segment === '.' || segment === '..' || segment.length === 0) {
      return { allowed: false, reason: `Plan mode only allows writing ${denialTarget}.` };
    }
    if (segment.toLowerCase() === '.git') {
      return { allowed: false, reason: 'Writing inside .git is not allowed.' };
    }
  }
  const normalizedRelativePath = path.relative(realRoot, candidate).split(path.sep).join('/');
  if (!isPlanMarkdownRelativePath(normalizedRelativePath)) {
    return { allowed: false, reason: `Plan mode only allows writing Markdown (.md or .markdown) files in ${normalizedPlanDir}.` };
  }
  if (planPath !== null && !samePlanPath(normalizedRelativePath, planPath)) {
    return { allowed: false, reason: `This planning session is bound to ${planPath}. Only that file may be modified.` };
  }
  if (planRootExists) {
    const targetCheck = inspectExistingSegments(planRoot, relFromPlanRoot, true);
    if (!targetCheck.ok) return { allowed: false, reason: targetCheck.reason };
    let realAncestor: string;
    try {
      realAncestor = realpathSync(targetCheck.deepestExistingDir);
    } catch {
      return { allowed: false, reason: 'Unable to resolve the plan file parent directory.' };
    }
    const realPlanRoot = realpathSync(planRoot);
    if (!isInsideRoot(realPlanRoot, realAncestor)) {
      return { allowed: false, reason: 'Plan target resolves outside the configured plan directory.' };
    }
  }
  return { allowed: true, normalizedRelativePath, resolvedPath: candidate };
};

export const checkPlanWritePath = (input: CheckPlanWritePathInput): PlanPathDecision => {
  if (hasControlCharacter(input.rawTargetPath)) {
    return { allowed: false, reason: 'Target path cannot contain control characters.' };
  }
  if (input.rawTargetPath.trim().length === 0) {
    return { allowed: false, reason: 'Target path cannot be empty.' };
  }
  const dirResult = normalizePlanModeDirectory(input.planDirectory);
  if (!dirResult.ok) {
    return { allowed: false, reason: dirResult.error };
  }
  let realRoot: string;
  try {
    realRoot = realpathSync(input.sessionDirectory);
  } catch {
    return { allowed: false, reason: 'Session workspace directory could not be resolved.' };
  }
  const planRoot = path.resolve(realRoot, dirResult.value);
  const planDirCheck = verifyDirectoryChain(realRoot, planRoot);
  if (!planDirCheck.ok) return { allowed: false, reason: planDirCheck.reason };

  const toolName = input.toolName ?? 'write';
  let candidates: string[];
  if (toolName === 'edit') {
    const resolved = piReadCandidates(input.rawTargetPath, realRoot);
    if (!resolved.ok) return { allowed: false, reason: resolved.reason };
    candidates = resolved.paths;
  } else {
    try {
      candidates = [piResolveToCwd(input.rawTargetPath, realRoot)];
    } catch (cause) {
      return { allowed: false, reason: `Invalid target path: ${cause instanceof Error ? cause.message : String(cause)}` };
    }
  }

  let matchedDecision: PlanPathDecision | null = null;
  const existingMatches: PlanPathDecision[] = [];
  for (const candidate of candidates) {
    const decision = validateSingleCandidate(
      realRoot,
      planRoot,
      dirResult.value,
      planDirCheck.planRootExists,
      input.planPath,
      candidate,
    );
    if (!decision.allowed) return decision;
    if (matchedDecision === null) matchedDecision = decision;
    try {
      lstatSync(candidate);
      existingMatches.push(decision);
    } catch (cause) {
      if (!isErrWithCode(cause, 'ENOENT')) {
        return { allowed: false, reason: 'Unable to verify target file uniqueness.' };
      }
    }
  }
  if (existingMatches.length > 1) {
    return { allowed: false, reason: 'Target path matches multiple existing files.' };
  }
  if (existingMatches.length === 1 && existingMatches[0]) {
    return existingMatches[0];
  }
  return matchedDecision ?? { allowed: false, reason: 'Target path could not be resolved.' };
};

export const ensureVerifiedPlanParentDir = (
  sessionDirectory: string,
  planDirectory: string,
  relativePath: string,
): { ok: true; resolvedPath: string } | { ok: false; reason: string } => {
  const precheck = checkPlanWritePath({
    sessionDirectory,
    planDirectory,
    planPath: null,
    rawTargetPath: relativePath,
    toolName: 'write',
  });
  if (!precheck.allowed) return { ok: false, reason: precheck.reason };
  const dirResult = normalizePlanModeDirectory(planDirectory);
  if (!dirResult.ok) return { ok: false, reason: dirResult.error };
  let realRoot: string;
  try {
    realRoot = realpathSync(sessionDirectory);
  } catch {
    return { ok: false, reason: 'Session workspace directory could not be resolved.' };
  }
  const parentDir = path.dirname(precheck.resolvedPath);
  try {
    mkdirSync(parentDir, { recursive: true });
  } catch (cause) {
    return { ok: false, reason: `Unable to create plan directory: ${cause instanceof Error ? cause.message : String(cause)}` };
  }
  const postcheck = checkPlanWritePath({
    sessionDirectory: realRoot,
    planDirectory: dirResult.value,
    planPath: null,
    rawTargetPath: precheck.resolvedPath,
    toolName: 'write',
  });
  if (!postcheck.allowed) return { ok: false, reason: postcheck.reason };
  const planRoot = path.resolve(realRoot, dirResult.value);
  try {
    const realPlanRoot = realpathSync(planRoot);
    const realParentDir = realpathSync(parentDir);
    if (!isInsideRoot(realRoot, realPlanRoot) || !isInsideRoot(realPlanRoot, realParentDir)) {
      return { ok: false, reason: 'Created plan directory escaped the workspace boundary.' };
    }
  } catch {
    return { ok: false, reason: 'Unable to verify created plan directory.' };
  }
  return { ok: true, resolvedPath: postcheck.resolvedPath };
};

export const openVerifiedPlanFileRead = (resolvedPath: string): { ok: true; fd: number; size: number } | { ok: false; reason: string } => {
  const noFollow = fsConstants.O_NOFOLLOW ?? 0;
  let fd: number;
  try {
    fd = openSync(resolvedPath, fsConstants.O_RDONLY | noFollow);
  } catch (cause) {
    if (isErrWithCode(cause, 'ELOOP')) {
      return { ok: false, reason: 'Symbolic link targets are not allowed for plan files.' };
    }
    if (isErrWithCode(cause, 'ENOENT')) {
      return { ok: false, reason: 'Plan file does not exist.' };
    }
    return { ok: false, reason: 'Unable to open plan file.' };
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) {
      closeSync(fd);
      return { ok: false, reason: 'Plan target must be a regular file.' };
    }
    if (stat.nlink > 1) {
      closeSync(fd);
      return { ok: false, reason: 'Plan target cannot have multiple hard links.' };
    }
    return { ok: true, fd, size: stat.size };
  } catch {
    closeSync(fd);
    return { ok: false, reason: 'Unable to inspect opened plan file.' };
  }
};
