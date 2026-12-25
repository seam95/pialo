
import { getProjectSetup, updateProjectSetup, type ProjectRef, type ProjectSetup } from './pialoConfig';

export type SharedTrustChoice = 'trust' | 'skip' | 'cancel';

type SharedTrustDismissChoice = Exclude<SharedTrustChoice, 'trust'>;

type SharedTrustRunsIn = 'machine' | 'space';

type PendingSharedTrustRequest = {
  project: ProjectRef;
  sharedPath: string;
  runsIn: SharedTrustRunsIn;
  dismissChoice: SharedTrustDismissChoice;
  setupCommands: string[];
  actions: Array<{ id: string; name: string; command: string }>;
  resolve: (choice: SharedTrustChoice) => void;
};

let pendingRequest: PendingSharedTrustRequest | null = null;
const listeners = new Set<() => void>();

const emitChange = (): void => {
  for (const listener of listeners) listener();
};

export const getSharedTrustConfirmationSnapshot = (): PendingSharedTrustRequest | null => pendingRequest;

export const subscribeSharedTrustConfirmation = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const settleSharedTrustConfirmation = (choice: SharedTrustChoice): void => {
  const request = pendingRequest;
  pendingRequest = null;
  emitChange();
  request?.resolve(choice);
};

const askForTrust = (
  project: ProjectRef,
  setup: ProjectSetup,
  runsIn: SharedTrustRunsIn,
  dismissChoice: SharedTrustDismissChoice,
): Promise<SharedTrustChoice> => {
  if (pendingRequest) {
    pendingRequest.resolve(pendingRequest.dismissChoice);
  }
  let resolve!: (choice: SharedTrustChoice) => void;
  const answer = new Promise<SharedTrustChoice>((settle) => { resolve = settle; });
  pendingRequest = {
    project,
    sharedPath: setup.shared.path,
    runsIn,
    dismissChoice,
    setupCommands: setup.shared.setupWorktree,
    actions: setup.shared.projectActions.map(({ id, name, command }) => ({ id, name, command })),
    resolve,
  };
  emitChange();
  return answer;
};

const answerSharedTrust = async (
  project: ProjectRef,
  setup: ProjectSetup,
  runsIn: SharedTrustRunsIn,
  dismissChoice: SharedTrustDismissChoice,
): Promise<SharedTrustChoice> => {
  if (setup.trust.trusted || setup.trust.hash === null) {
    return 'trust';
  }
  const choice = await askForTrust(project, setup, runsIn, dismissChoice);
  if (choice !== 'trust') {
    return choice;
  }
  const recorded = await updateProjectSetup(project, { sharedTrustHash: setup.trust.hash });
  if (!recorded) {
    console.warn('Failed to record the trust answer; the prompt will return next time.');
  }
  return choice;
};

export const ensureSharedSetupTrusted = async (project: ProjectRef, setup: ProjectSetup, runsIn: SharedTrustRunsIn = 'machine'): Promise<boolean> => {
  return (await answerSharedTrust(project, setup, runsIn, 'skip')) === 'trust';
};

const resolveWorktreeSetupCommandsForDismissal = async (
  project: ProjectRef,
  runsIn: SharedTrustRunsIn,
  dismissChoice: SharedTrustDismissChoice,
): Promise<string[] | null> => {
  const setup = await getProjectSetup(project);
  if (setup.shared.setupWorktree.length === 0 || setup.personal.setupWorktreeMode === 'replace') {
    return setup.setupWorktree;
  }
  const choice = await answerSharedTrust(project, setup, runsIn, dismissChoice);
  if (choice === 'cancel') {
    return null;
  }
  return choice === 'trust' ? setup.setupWorktree : setup.personal.setupWorktree;
};

export const resolveWorktreeSetupCommands = async (project: ProjectRef, runsIn: SharedTrustRunsIn = 'machine'): Promise<string[]> => {
  return (await resolveWorktreeSetupCommandsForDismissal(project, runsIn, 'skip')) ?? [];
};

export const resolveWorktreeSetupCommandsOrCancel = async (project: ProjectRef, runsIn: SharedTrustRunsIn = 'machine'): Promise<string[] | null> => {
  return resolveWorktreeSetupCommandsForDismissal(project, runsIn, 'cancel');
};

export const resetSharedSetupTrust = (project: ProjectRef): Promise<boolean> => (
  updateProjectSetup(project, { sharedTrustHash: null })
);
