import fsp from 'node:fs/promises';
import path from 'node:path';

export const INTEGRATE_MARKER_FILE = 'pialo-integrate.json';

export interface IntegrateCheckoutMarker {
  status: 'running' | 'conflict';
  repoRoot: string;
  targetBranch: string;
  sourceBranch: string;
  createdAt: number;
  updatedAt: number;
  cleanupSourceWorktree?: boolean | undefined;
  sourceWorktreePath?: string | undefined;
  state?: {
    repoRoot?: string;
    sourceBranch?: string;
    targetBranch?: string;
    tempWorktreePath: string;
    cleanTargetWorktrees: string[];
    remainingCommits: string[];
    currentCommit: string;
    targetBaseSha?: string | undefined;
    conflictBaseSha?: string | undefined;
    cleanupSourceWorktree?: boolean | undefined;
    sourceWorktreePath?: string | undefined;
  };
  details?: {
    statusPorcelain: string;
    unmergedFiles: string[];
    diff: string;
    currentPatchMeta: string;
    currentPatch: string;
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object';

export const resolveWorktreeAdminDir = async (worktreePath: string): Promise<string | null> => {
  const dotGit = path.join(worktreePath, '.git');
  let stats;
  try {
    stats = await fsp.stat(dotGit);
  } catch {
    return null;
  }
  if (stats.isDirectory()) return dotGit;
  try {
    const content = await fsp.readFile(dotGit, 'utf8');
    const match = content.match(/^gitdir:\s*(.+)$/m);
    if (!match?.[1]) return null;
    return path.resolve(worktreePath, match[1].trim());
  } catch {
    return null;
  }
};

export const writeIntegrateCheckoutMarker = async (worktreePath: string, marker: IntegrateCheckoutMarker) => {
  const adminDir = await resolveWorktreeAdminDir(worktreePath);
  if (!adminDir) throw new Error('Integrate checkout is missing its git admin directory');
  await fsp.mkdir(adminDir, { recursive: true });
  const temporary = path.join(adminDir, `${INTEGRATE_MARKER_FILE}.tmp`);
  await fsp.writeFile(temporary, JSON.stringify(marker, null, 2), { encoding: 'utf8', mode: 0o600 });
  await fsp.rename(temporary, path.join(adminDir, INTEGRATE_MARKER_FILE));
};

const isIntegrateMarker = (value: unknown): value is IntegrateCheckoutMarker => (
  isRecord(value)
  && (value.status === 'running' || value.status === 'conflict')
  && typeof value.repoRoot === 'string'
  && typeof value.targetBranch === 'string'
  && typeof value.sourceBranch === 'string'
  && typeof value.createdAt === 'number'
  && typeof value.updatedAt === 'number'
);

export const readIntegrateCheckoutMarker = async (worktreePath: string): Promise<IntegrateCheckoutMarker | null> => {
  const adminDir = await resolveWorktreeAdminDir(worktreePath);
  if (!adminDir) return null;
  try {
    const raw = await fsp.readFile(path.join(adminDir, INTEGRATE_MARKER_FILE), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    return isIntegrateMarker(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

export const clearIntegrateCheckoutMarker = async (worktreePath: string) => {
  const adminDir = await resolveWorktreeAdminDir(worktreePath);
  if (!adminDir) return;
  await fsp.rm(path.join(adminDir, INTEGRATE_MARKER_FILE), { force: true }).catch(() => undefined);
};
