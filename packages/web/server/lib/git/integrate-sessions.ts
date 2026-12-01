import path from 'node:path';

export interface IntegrateSessionSummary {
  sessionId: string;
  directory: string;
}

export interface IntegrateSessionManager {
  listSessionsUnderRoots: (roots: string[]) => Promise<IntegrateSessionSummary[]>;
  relocateSessionDirectory: (input: {
    sessionId: string;
    sourceDirectory: string;
    destinationDirectory: string;
  }) => Promise<{ sessionId: string; from: string; to: string }>;
}

export interface IntegrateSessionDependencies {
  sessionManager: IntegrateSessionManager;
  projectRoot: string;
}

export const relocateSessionsOutOfCheckout = async (
  checkoutPath: string,
  { sessionManager, projectRoot }: IntegrateSessionDependencies,
): Promise<{ moved: Array<{ sessionId: string; from: string; to: string }> }> => {
  const destination = path.resolve(projectRoot);
  const sessions = await sessionManager.listSessionsUnderRoots([checkoutPath]);
  const moved: Array<{ sessionId: string; from: string; to: string }> = [];
  for (const session of sessions) {
    const result = await sessionManager.relocateSessionDirectory({
      sessionId: session.sessionId,
      sourceDirectory: session.directory,
      destinationDirectory: destination,
    });
    moved.push({ sessionId: result.sessionId, from: result.from, to: result.to });
  }
  return { moved };
};

export const checkoutIsEmptyOfSessions = async (
  checkoutPath: string,
  sessionManager: IntegrateSessionManager,
) => (await sessionManager.listSessionsUnderRoots([checkoutPath])).length === 0;
