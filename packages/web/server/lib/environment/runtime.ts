import { overlayEnvironment } from './variables.js';
import type { ProcessEnvironment } from './variables.js';
import type { EnvironmentStore } from './store.js';

interface EnvironmentRuntimeOptions {
  store: Pick<EnvironmentStore, 'userVariables'>;
  logger?: Pick<Console, 'warn'>;
}

export type EnvironmentRuntime = ReturnType<typeof createEnvironmentRuntime>;

const hasReadableMessage = (value: unknown): value is { message?: unknown } => value !== null && value !== undefined;

export const createEnvironmentRuntime = ({
  store,
  logger = console,
}: EnvironmentRuntimeOptions) => {
  const reported = new Set<string>();
  const warnOnce = (message: string) => {
    if (reported.has(message)) return;
    reported.add(message);
    logger.warn(message);
  };

  const readUserVariables = () => {
    try {
      return store.userVariables();
    } catch (error) {
      if (!hasReadableMessage(error)) throw new TypeError(`Cannot read properties of ${error} (reading 'message')`);
      warnOnce(`[environment] user variables not applied: ${error.message}`);
      return {};
    }
  };

  const forDirectory = async (_directory?: string) => {
    const variables = readUserVariables();
    return Object.keys(variables).length > 0 ? variables : null;
  };

  const applyToDirectory = async (directory: string, env: ProcessEnvironment) => {
    const variables = await forDirectory(directory);
    return variables ? overlayEnvironment(env, variables) : env;
  };

  return { forDirectory, applyToDirectory };
};
