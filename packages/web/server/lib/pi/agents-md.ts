import fs from 'node:fs';
import path from 'node:path';

import { getAgentDir } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';

import type { Application, Request } from '../shared/http-contracts.js';
import { writeFileAtomicSync } from '../shared/atomic-write.js';
import type { ProjectDirectoryRequest, ProjectDirectoryResolution } from '../projects/project-directory-runtime.js';

export interface AgentsMdRouteOptions {
  resolveOptionalProjectDirectory?: (req: ProjectDirectoryRequest) => Promise<ProjectDirectoryResolution>;
}

const CONTEXT_FILE_NAMES = [
  'AGENTS.override.md',
  'AGENTS.md',
  'AGENTS.MD',
  'CLAUDE.md',
  'CLAUDE.MD',
] as const;
const DEFAULT_CONTEXT_FILE_NAME = 'AGENTS.md';
const MAX_CONTENT_BYTES = 1024 * 1024;

interface AgentsMdDocument {
  content: string;
  exists: boolean;
  path: string;
}

interface AgentsMdWriteInput {
  content: string;
  expectedContent: string | null;
}

interface AgentsMdFile {
  path: string;
  content: string;
}

const writeRequest = z.object({
  content: z.string(),
  expectedContent: z.string().nullable(),
});

const stripBom = (content: string): string => (
  content.charCodeAt(0) === 0xfeff ? content.slice(1) : content
);

type ContextFileLookup =
  | { kind: 'found'; file: AgentsMdFile }
  | { kind: 'missing' }
  | { kind: 'escaped' };

const isWithinDirectory = (rootDir: string, targetPath: string): boolean => {
  const relative = path.relative(rootDir, targetPath);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
};

function findContextFile(targetDir: string, scope: 'global' | 'project'): ContextFileLookup {
  const realTargetDir = scope === 'project' ? fs.realpathSync(targetDir) : null;
  for (const name of CONTEXT_FILE_NAMES) {
    const candidate = path.join(targetDir, name);
    let entryStat: fs.Stats;
    try {
      entryStat = fs.lstatSync(candidate);
    } catch {
      continue;
    }
    if (realTargetDir !== null) {
      let realCandidate: string;
      try {
        realCandidate = fs.realpathSync(candidate);
      } catch {
        return { kind: 'escaped' };
      }
      if (!isWithinDirectory(realTargetDir, realCandidate)) {
        return { kind: 'escaped' };
      }
    }
    try {
      const targetStat = entryStat.isSymbolicLink() ? fs.statSync(candidate) : entryStat;
      if (!targetStat.isFile()) continue;
      return { kind: 'found', file: { path: candidate, content: stripBom(fs.readFileSync(candidate, 'utf8')) } };
    } catch {
      continue;
    }
  }
  return { kind: 'missing' };
}

type ReadAgentsMdResult =
  | { kind: 'ok'; document: AgentsMdDocument }
  | { kind: 'escaped' };

function readAgentsMd(targetDir: string, scope: 'global' | 'project'): ReadAgentsMdResult {
  const lookup = findContextFile(targetDir, scope);
  if (lookup.kind === 'escaped') return { kind: 'escaped' };
  if (lookup.kind === 'found') {
    return { kind: 'ok', document: { content: lookup.file.content, exists: true, path: lookup.file.path } };
  }
  return {
    kind: 'ok',
    document: { content: '', exists: false, path: path.join(targetDir, DEFAULT_CONTEXT_FILE_NAME) },
  };
}

function writeAgentsMd(
  targetDir: string,
  scope: 'global' | 'project',
  input: AgentsMdWriteInput,
): { kind: 'written' } | { kind: 'conflict' } | { kind: 'escaped' } {
  const lookup = findContextFile(targetDir, scope);
  if (lookup.kind === 'escaped') return { kind: 'escaped' };
  const found = lookup.kind === 'found' ? lookup.file : null;
  const current = found?.content ?? null;
  if (current !== input.expectedContent) return { kind: 'conflict' };
  writeFileAtomicSync(found?.path ?? path.join(targetDir, DEFAULT_CONTEXT_FILE_NAME), input.content);
  return { kind: 'written' };
}

type ResolvedAgentsMdTarget =
  | { ok: true; directory: string; scope: 'global' | 'project' }
  | { ok: false; error: string };

const nonEmptyString = z.string().trim().min(1);

const hasExplicitDirectoryParameter = (req: Request): boolean => {
  if (req.get?.('x-pialo-directory') !== undefined && req.get?.('x-pialo-directory') !== null) return true;
  return req.query !== undefined && Object.hasOwn(req.query, 'directory');
};

const hasNonEmptyDirectoryParameter = (req: Request): boolean => {
  if (nonEmptyString.safeParse(req.get?.('x-pialo-directory')).success) return true;
  const query = Array.isArray(req.query?.directory) ? req.query.directory[0] : req.query?.directory;
  return nonEmptyString.safeParse(query).success;
};

async function resolveTargetDirectory(
  req: Request,
  options?: AgentsMdRouteOptions,
): Promise<ResolvedAgentsMdTarget> {
  const explicitDirectory = hasExplicitDirectoryParameter(req);
  if (explicitDirectory && !hasNonEmptyDirectoryParameter(req)) {
    return { ok: false, error: 'Directory parameter is required' };
  }
  if (options?.resolveOptionalProjectDirectory) {
    const resolved = await options.resolveOptionalProjectDirectory(req);
    if (resolved.error) return { ok: false, error: resolved.error };
    if (resolved.directory) return { ok: true, directory: resolved.directory, scope: 'project' };
    if (explicitDirectory) return { ok: false, error: 'Directory parameter is required' };
    return { ok: true, directory: getAgentDir(), scope: 'global' };
  }
  if (explicitDirectory) {
    return { ok: false, error: 'Project directory resolution is unavailable' };
  }
  return { ok: true, directory: getAgentDir(), scope: 'global' };
}

const invalidBodyMessage = 'content must be a string and expectedContent a string or null';
const escapedContextFileMessage = 'Refusing to access a context file outside the project directory';

export function registerAgentsMdRoutes(app: Application, options?: AgentsMdRouteOptions): void {
  app.get('/api/behavior/agents-md', async (req, res) => {
    const target = await resolveTargetDirectory(req, options);
    if (!target.ok) {
      res.status(400).json({ error: target.error });
      return;
    }
    try {
      const result = readAgentsMd(target.directory, target.scope);
      if (result.kind === 'escaped') {
        res.status(403).json({ error: escapedContextFileMessage });
        return;
      }
      res.json(result.document);
    } catch (cause) {
      console.error(`[API:GET /api/behavior/agents-md] Failed to read the ${target.scope} AGENTS.md file:`, cause);
      res.status(500).json({ error: `Failed to read the ${target.scope} AGENTS.md file` });
    }
  });

  app.put<unknown>('/api/behavior/agents-md', async (req, res) => {
    const target = await resolveTargetDirectory(req, options);
    if (!target.ok) {
      res.status(400).json({ error: target.error });
      return;
    }
    const parsed = writeRequest.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: invalidBodyMessage });
      return;
    }
    if (Buffer.byteLength(parsed.data.content, 'utf8') > MAX_CONTENT_BYTES) {
      res.status(413).json({ error: 'Content exceeds the 1 MiB limit' });
      return;
    }
    try {
      const result = writeAgentsMd(target.directory, target.scope, parsed.data);
      if (result.kind === 'escaped') {
        res.status(403).json({ error: escapedContextFileMessage });
        return;
      }
      if (result.kind === 'conflict') {
        res.status(409).json({ error: `The ${target.scope} AGENTS.md changed on disk` });
        return;
      }
      res.json({ success: true });
    } catch (cause) {
      console.error(`[API:PUT /api/behavior/agents-md] Failed to write the ${target.scope} AGENTS.md file:`, cause);
      res.status(500).json({ error: `Failed to write the ${target.scope} AGENTS.md file` });
    }
  });
}
