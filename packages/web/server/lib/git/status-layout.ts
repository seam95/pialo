import { normalizeGitOutputPath } from './output-path.js';

export type RepositoryStatusLayout = {
  repoRoot: string;
  mergeHeadPath: string;
  mergeMsgPath: string;
  rebaseMergePath: string;
  rebaseApplyPath: string;
  hasHeadCommit: boolean;
};

type ProbeResult = { stdout: string; exitCode: number | null };

const LAYOUT_ARGS = [
  'rev-parse',
  '--path-format=absolute',
  '--show-toplevel',
  '--git-path', 'MERGE_HEAD',
  '--git-path', 'MERGE_MSG',
  '--git-path', 'rebase-merge',
  '--git-path', 'rebase-apply',
  '--verify', 'HEAD',
];

const isAbsolute = (value: string): boolean => value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value);

export const probeStatusLayout = async (
  run: (args: string[]) => Promise<ProbeResult>,
): Promise<RepositoryStatusLayout | null> => {
  let result: ProbeResult;
  try {
    result = await run(LAYOUT_ARGS);
  } catch {
    return null;
  }
  if (result.exitCode !== 0 && result.exitCode !== 1 && result.exitCode !== 128) return null;
  const lines = result.stdout.split(/\r?\n/).filter((line) => line.length > 0);
  if (lines.length !== 5 && lines.length !== 6) return null;
  const repoRoot = normalizeGitOutputPath(lines[0] ?? '');
  const mergeHeadPath = normalizeGitOutputPath(lines[1] ?? '');
  const mergeMsgPath = normalizeGitOutputPath(lines[2] ?? '');
  const rebaseMergePath = normalizeGitOutputPath(lines[3] ?? '');
  const rebaseApplyPath = normalizeGitOutputPath(lines[4] ?? '');
  const head = lines[5] ?? '';
  if (![repoRoot, mergeHeadPath, mergeMsgPath, rebaseMergePath, rebaseApplyPath].every(isAbsolute)) return null;
  const hasHeadCommit = lines.length === 6 && head.length > 0;
  if (hasHeadCommit !== (result.exitCode === 0)) return null;
  return { repoRoot, mergeHeadPath, mergeMsgPath, rebaseMergePath, rebaseApplyPath, hasHeadCommit };
};
