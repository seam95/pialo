import { asNonEmptyString } from '../shared/guards.js';
import type { GitRouteDependencies } from './routes.js';
import type { WorktreeCreateInput, WorktreeServerOptions } from './service-contracts.js';

export interface WorktreeCreationInput extends WorktreeCreateInput {
  changeRequestSource?: unknown;
  contributorFork?: unknown;
  changeRequestTransfer?: unknown;
  contributorTransferComplete?: unknown;
  taskTitle?: unknown;
}

type GitLibraries = Pick<typeof import('./index.js'), 'createWorktree' | 'validateWorktreeCreate'
  | 'seedBranchTaskTitle' | 'getRemoteUrl'>;
type OptionalDependency<Key extends keyof GitRouteDependencies> = GitRouteDependencies[Key];
interface WorktreeCreationOptions {
  getGitLibraries(): Promise<GitLibraries>;
  networkOperations: OptionalDependency<'networkOperations'>;
  worktreeBootstrapStore: OptionalDependency<'worktreeBootstrapStore'>;
}

export class WorktreeCreationError extends Error {
  declare status: number;
  declare code: string | undefined;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'WorktreeCreationError';
    this.status = status;
    this.code = code;
  }
}

export const hasClientContributorAuthority = (body: WorktreeCreationInput | null | undefined) => body?.changeRequestSource !== undefined
  || body?.contributorFork !== undefined || body?.changeRequestTransfer !== undefined
  || body?.contributorTransferComplete !== undefined;

export const createWorktreeCreation = ({
  getGitLibraries,
  networkOperations,
  worktreeBootstrapStore,
}: WorktreeCreationOptions) => {
  const create = async (directory: string, requestInput: WorktreeCreationInput | null | undefined) => {
    const { createWorktree, getRemoteUrl, seedBranchTaskTitle, validateWorktreeCreate } = await getGitLibraries();
    if (!(createWorktree instanceof Function) || !(validateWorktreeCreate instanceof Function)) {
      throw new WorktreeCreationError('Worktree creation is not available', 501);
    }
    if (hasClientContributorAuthority(requestInput)) {
      throw new WorktreeCreationError('Invalid contributor worktree request', 400, 'INVALID_CONTRIBUTOR_WORKTREE');
    }
    if (!(networkOperations?.hydrateCheckout instanceof Function)
      || !(worktreeBootstrapStore?.read instanceof Function)
      || !(worktreeBootstrapStore?.write instanceof Function)) {
      throw new WorktreeCreationError('Worktree checkout bootstrap is not available', 501);
    }
    const input = requestInput || {};
    const hydrateCheckout: NonNullable<WorktreeServerOptions['hydrateCheckout']> = async ({ directory: checkoutDirectory, parentRemoteName }) =>
      networkOperations.hydrateCheckout({
        directory: checkoutDirectory,
        parentRemoteName,
        parentEndpoint: parentRemoteName ? (await getRemoteUrl(checkoutDirectory, parentRemoteName)) ?? undefined : undefined,
      });
    const result = await createWorktree(directory, input, {
      hydrateCheckout,
      bootstrapStore: worktreeBootstrapStore,
    });
    const taskTitle = asNonEmptyString(requestInput?.taskTitle);
    if (taskTitle && seedBranchTaskTitle instanceof Function) {
      await seedBranchTaskTitle(directory, result?.branch, taskTitle);
    }
    return result;
  };

  return { create };
};
