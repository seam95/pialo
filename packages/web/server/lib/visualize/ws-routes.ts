import { z } from 'zod';

import { WS_METHODS, type VisualizationStateRecord, type WireJson, type WsMethodName } from '@pialo/contracts';

import { VISUALIZATION_SAFE_ID } from './store.js';
import { VisualizationStateError, type VisualizationStateStore } from './state-store.js';
import { PiHostError } from '../pi/errors.js';

const listParams = z.object({
  sessionId: z.string().min(1),
});

const setParams = z.object({
  sessionId: z.string().min(1),
  entryId: z.string().min(1),
  refIndex: z.number().int().nonnegative(),
  state: z.object({ modelContent: z.json(), privateContent: z.json() }),
});

export interface VisualizationWsRouteDependencies {
  stateStore: () => VisualizationStateStore | null;
}

export interface VisualizationWsRoutes {
  handles: (method: WsMethodName) => boolean;
  handleRequest: (method: WsMethodName, params: WireJson) => Promise<WireJson>;
}

const parseParams = <Schema extends z.ZodType>(schema: Schema, params: WireJson): z.infer<Schema> => {
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    throw new PiHostError('INVALID_PARAMS', parsed.error.issues.map((issue) => issue.message).join('; '));
  }
  return parsed.data;
};

const toWireRecord = (record: VisualizationStateRecord): WireJson => ({
  sessionId: record.sessionId,
  entryId: record.entryId,
  refIndex: record.refIndex,
  revision: record.revision,
  updatedAt: record.updatedAt,
  state: { modelContent: record.state.modelContent, privateContent: record.state.privateContent },
});

const hostErrorOf = (error: VisualizationStateError): PiHostError => {
  if (error.code === 'forbidden') return new PiHostError('SESSION_NOT_FOUND', error.message);
  if (error.code === 'io') return new PiHostError('INTERNAL_ERROR', error.message);
  return new PiHostError('INVALID_PARAMS', error.message);
};

const safeStore = (dependencies: VisualizationWsRouteDependencies): VisualizationStateStore => {
  const store = dependencies.stateStore();
  if (store === null) throw new PiHostError('SERVER_NOT_READY', 'The Pi host is not ready');
  return store;
};

export const createVisualizationWsRoutes = (dependencies: VisualizationWsRouteDependencies): VisualizationWsRoutes => {
  const handles = (method: WsMethodName): boolean => (
    method === WS_METHODS.visualizeListStates || method === WS_METHODS.visualizeSetState
  );

  const handleRequest = async (method: WsMethodName, params: WireJson): Promise<WireJson> => {
    if (method === WS_METHODS.visualizeListStates) {
      const input = parseParams(listParams, params);
      if (!VISUALIZATION_SAFE_ID.test(input.sessionId)) {
        throw new PiHostError('INVALID_PARAMS', 'The session id is not a safe visualization id');
      }
      try {
        const states = await safeStore(dependencies).listStates(input.sessionId);
        return { states: states.map((record) => toWireRecord(record)) };
      } catch (error) {
        if (error instanceof VisualizationStateError) throw hostErrorOf(error);
        throw error;
      }
    }
    if (method === WS_METHODS.visualizeSetState) {
      const input = parseParams(setParams, params);
      if (!VISUALIZATION_SAFE_ID.test(input.sessionId)) {
        throw new PiHostError('INVALID_PARAMS', 'The session id is not a safe visualization id');
      }
      try {
        return { state: toWireRecord(await safeStore(dependencies).setState(input)) };
      } catch (error) {
        if (error instanceof VisualizationStateError) throw hostErrorOf(error);
        throw error;
      }
    }
    throw new PiHostError('UNKNOWN_METHOD', `Unknown visualize method: ${String(method)}`);
  };

  return { handles, handleRequest };
};
