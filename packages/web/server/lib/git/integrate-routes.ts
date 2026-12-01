import { runAsUserAction } from '../environment/refresh-scope.js';
import type { Application, Request, Response } from '../shared/http-contracts.js';
import type { IntegrateSessionManager } from './integrate-sessions.js';
import type * as GitService from './service.js';

type IntegrateBody = {
  plan?: unknown;
  state?: unknown;
  repoRoot?: unknown;
  tempWorktreePath?: unknown;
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
}

const isIntegrateBody = (value: unknown): value is IntegrateBody => (
  value !== null && typeof value === 'object'
);

const bodyOf = (req: Request): IntegrateBody => (isIntegrateBody(req.body) ? req.body : {});

const isErrorWithMessage = (value: unknown): value is { message: string } => (
  value !== null && typeof value === 'object' && 'message' in value && typeof value.message === 'string'
);

export const registerGitIntegrateRoutes = (app: Application, { loadLibraries, integrateSessions = null }: IntegrateRoutesDependencies) => {
  const post = (action: string, run: (libraries: IntegrateLibraries, body: IntegrateBody) => Promise<object | null>, userAction = false) => {
    app.post(`/api/git/integrate/${action}`, async (req: Request, res: Response) => {
      try {
        const libraries = await loadLibraries();
        const result = userAction
          ? await runAsUserAction(() => run(libraries, bodyOf(req)))
          : await run(libraries, bodyOf(req));
        res.json(result);
      } catch (error) {
        console.error(`Failed to run git integrate ${action}:`, error);
        res.status(400).json({ error: isErrorWithMessage(error) ? error.message : `Failed to run git integrate ${action}` });
      }
    });
  };

  post('plan', (libraries, body) => libraries.computeIntegratePlan(body));
  post('conflict-details', (libraries, body) => libraries.getIntegrateConflictDetails(body.tempWorktreePath));
  post('cherry-pick-status', (libraries, body) => libraries.isCherryPickInProgress(body.tempWorktreePath));
  post('run', (libraries, body) => libraries.integrateWorktreeCommits(body.plan ?? {}, { sessionManager: integrateSessions }), true);
  post('states', (libraries, body) => libraries.listIntegrateStates({ repoRoot: body.repoRoot }));
  post('abort', (libraries, body) => libraries.abortIntegrate(body.state ?? {}, { sessionManager: integrateSessions }));
  post('continue', (libraries, body) => libraries.continueIntegrate(body.state ?? {}, { sessionManager: integrateSessions }), true);
};
