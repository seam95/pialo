import { z } from 'zod';

import { runAsUserAction } from '../environment/refresh-scope.js';
import type { Application, Request, Response } from '../shared/http-contracts.js';
import { cleanupIntegratedWorktree, type IntegrateCleanupDependencies, type IntegrateCleanupInput } from './integrate-cleanup.js';
import type { IntegrateSessionManager } from './integrate-sessions.js';
import type { IntegrateRunOptions } from './integrate.js';
import type * as GitService from './service.js';

type IntegrateBody = {
  kind?: unknown;
  plan?: unknown;
  state?: unknown;
  repoRoot?: unknown;
  tempWorktreePath?: unknown;
  cleanupSourceWorktree?: unknown;
  sourceWorktreePath?: unknown;
};

type IntegrateLibraries = Pick<typeof GitService,
  | 'computeIntegratePlan'
  | 'getIntegrateConflictDetails'
  | 'isCherryPickInProgress'
  | 'integrateWorktreeCommits'
  | 'listIntegrateStates'
  | 'abortIntegrate'
  | 'continueIntegrate'
>;

export interface IntegrateRoutesDependencies {
  loadLibraries: () => Promise<IntegrateLibraries>;
  integrateSessions?: IntegrateSessionManager | null;
  cleanupDependencies?: Omit<IntegrateCleanupDependencies, 'sessionManager'> | null;
}

const isIntegrateBody = (value: unknown): value is IntegrateBody => (
  value !== null && typeof value === 'object'
);

const bodyOf = (req: Request): IntegrateBody => (isIntegrateBody(req.body) ? req.body : {});

const isErrorWithMessage = (value: unknown): value is { message: string } => (
  value !== null && typeof value === 'object' && 'message' in value && typeof value.message === 'string'
);

const planBranchesSchema = z.object({
  sourceBranch: z.string().min(1),
  targetBranch: z.string().min(1),
}).passthrough();

const resultFieldsSchema = z.object({
  cleanupSourceWorktree: z.literal(true).optional(),
  sourceWorktreePath: z.string().min(1).optional(),
}).passthrough();

const sourceWorktreePathSchema = z.string().min(1);

const planBranchesOf = (body: IntegrateBody) => (
  planBranchesSchema.safeParse(body.plan).data ?? planBranchesSchema.safeParse(body.state).data
);

const sourceWorktreePathOf = (body: IntegrateBody): string | undefined => (
  sourceWorktreePathSchema.safeParse(body.sourceWorktreePath).data
);

const runOptionsOf = (body: IntegrateBody, integrateSessions: IntegrateSessionManager | null): IntegrateRunOptions => {
  const options: IntegrateRunOptions = { sessionManager: integrateSessions };
  if (body.cleanupSourceWorktree === true) options.cleanupSourceWorktree = true;
  else if (body.cleanupSourceWorktree === false) options.cleanupSourceWorktree = false;
  const sourceWorktreePath = sourceWorktreePathOf(body);
  if (sourceWorktreePath !== undefined) options.sourceWorktreePath = sourceWorktreePath;
  return options;
};

interface IntegrateResultFields {
  cleanupSourceWorktree?: boolean | undefined;
  sourceWorktreePath?: string | undefined;
}

const cleanupInputOf = (body: IntegrateBody, fields: IntegrateResultFields | undefined): IntegrateCleanupInput | null => {
  const requested = body.cleanupSourceWorktree === true || fields?.cleanupSourceWorktree === true;
  if (!requested) return null;
  const sourceWorktreePath = sourceWorktreePathOf(body) ?? fields?.sourceWorktreePath;
  const branches = planBranchesOf(body);
  if (!sourceWorktreePath || !branches) return null;
  return { sourceWorktreePath, sourceBranch: branches.sourceBranch, targetBranch: branches.targetBranch };
};

export const registerGitIntegrateRoutes = (app: Application, {
  loadLibraries,
  integrateSessions = null,
  cleanupDependencies = null,
}: IntegrateRoutesDependencies) => {
  const withCleanup = async <Result>(body: IntegrateBody, result: Result) => {
    if (!integrateSessions || !cleanupDependencies || !isIntegrateBody(result) || result.kind !== 'success') {
      return result;
    }
    const input = cleanupInputOf(body, resultFieldsSchema.safeParse(result).data);
    if (!input) return result;
    try {
      const cleanup = await cleanupIntegratedWorktree(input, {
        ...cleanupDependencies,
        sessionManager: integrateSessions,
      });
      return { ...result, cleanup };
    } catch (error) {
      return {
        ...result,
        cleanup: {
          status: 'failed',
          directory: input.sourceWorktreePath,
          message: error instanceof Error ? error.message : String(error),
        },
      };
    }
  };

  const post = <Result>(action: string, run: (libraries: IntegrateLibraries, body: IntegrateBody) => Promise<Result>, userAction = false) => {
    app.post(`/api/git/integrate/${action}`, async (req: Request, res: Response) => {
      try {
        const libraries = await loadLibraries();
        const body = bodyOf(req);
        const result = userAction
          ? await runAsUserAction(() => run(libraries, body))
          : await run(libraries, body);
        res.json(action === 'run' || action === 'continue' ? await withCleanup(body, result) : result);
      } catch (error) {
        console.error(`Failed to run git integrate ${action}:`, error);
        res.status(400).json({ error: isErrorWithMessage(error) ? error.message : `Failed to run git integrate ${action}` });
      }
    });
  };

  post('plan', (libraries, body) => libraries.computeIntegratePlan(body));
  post('conflict-details', (libraries, body) => libraries.getIntegrateConflictDetails(body.tempWorktreePath));
  post('cherry-pick-status', (libraries, body) => libraries.isCherryPickInProgress(body.tempWorktreePath));
  post('run', (libraries, body) => libraries.integrateWorktreeCommits(
    body.plan ?? {},
    runOptionsOf(body, integrateSessions),
  ), true);
  post('states', (libraries, body) => libraries.listIntegrateStates({ repoRoot: body.repoRoot }));
  post('abort', (libraries, body) => libraries.abortIntegrate(body.state ?? {}, { sessionManager: integrateSessions }));
  post('continue', (libraries, body) => libraries.continueIntegrate(
    body.state ?? {},
    runOptionsOf(body, integrateSessions),
  ), true);
};
