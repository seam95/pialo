import { EnvironmentPatchError, parseUserPatch } from './store.js';
import type { EnvironmentStore } from './store.js';
import type { Response } from '../shared/http-contracts.js';

type EnvironmentResponseBody = ReturnType<EnvironmentStore['describeUser']> | { error: string };
type EnvironmentResponse = Response<EnvironmentResponseBody>;
type EnvironmentRequest = { body: unknown };
type EnvironmentHandler = (req: EnvironmentRequest, res: EnvironmentResponse) =>
  EnvironmentResponse | undefined | Promise<EnvironmentResponse | undefined>;
export interface EnvironmentRouteApp {
  get: (path: string, handler: EnvironmentHandler) => void;
  put: (path: string, handler: EnvironmentHandler) => void;
}

export const registerEnvironmentRoutes = (app: EnvironmentRouteApp, { store }: {
  store: EnvironmentStore;
}) => {
  const respondWithError = (res: EnvironmentResponse, cause: unknown, fallback: string) => {
    if (cause instanceof EnvironmentPatchError) return res.status(400).json({ error: cause.message });
    return res.status(500).json({ error: cause instanceof Error ? cause.message : fallback });
  };

  app.get('/api/environment', (_req, res) => {
    try {
      return res.json(store.describeUser());
    } catch (error) {
      return respondWithError(res, error, 'Failed to read environment variables');
    }
  });

  app.put('/api/environment', async (req, res) => {
    try {
      return res.json(await store.updateUser(parseUserPatch(req.body)));
    } catch (error) {
      return respondWithError(res, error, 'Failed to save environment variables');
    }
  });
};
