import express from 'express';

import { asNonEmptyString, isRecord } from '../shared/guards.js';
import { isNumber } from '../shared/object-guards.js';
import { VISUALIZATION_SAFE_ID, VisualizationStoreError, type VisualizationPreviewInput, type VisualizationResolveInput, type VisualizationResolveResult, type VisualizationStore } from './store.js';
import type { DirectoryValidation } from '../projects/contracts.js';
import type { Application, Request, Response } from '../shared/http-contracts.js';
import type { JsonObject, JsonValue } from '../shared/json-values.js';
import type { VisualizationMode } from '@pialo/contracts';

export interface VisualizationRouteDependencies {
  store: () => VisualizationStore | null;
  validateDirectoryPath: (directory: string) => Promise<DirectoryValidation>;
}

const isJsonRecord = (value: unknown): value is JsonObject => isRecord(value);

const modeOf = (value: JsonValue | undefined): VisualizationMode | null | undefined => {
  if (value === undefined || value === null) return undefined;
  if (value === 'regular' || value === 'wide') return value;
  return null;
};

const refIndexOf = (value: JsonValue | undefined): number | null => (
  isNumber(value) && Number.isInteger(value) && value >= 0 ? value : null
);

interface CommonVisualizationRequest {
  sessionId: string;
  directory: string;
  path: string;
  refIndex: number;
  title: string | null;
  mode: VisualizationMode | undefined;
}

type ParsedRequest = { ok: true; value: CommonVisualizationRequest } | { ok: false; status: number; error: string };

const parseRequest = (req: Request): ParsedRequest => {
  const sessionId = asNonEmptyString(req.params.sessionId);
  if (sessionId === null || !VISUALIZATION_SAFE_ID.test(sessionId)) {
    return { ok: false, status: 400, error: 'Invalid sessionId' };
  }
  const body = isJsonRecord(req.body) ? req.body : undefined;
  const requestedPath = asNonEmptyString(body?.path);
  const directoryInput = asNonEmptyString(body?.directory);
  const refIndex = refIndexOf(body?.refIndex);
  if (requestedPath === null || directoryInput === null || refIndex === null) {
    return { ok: false, status: 400, error: 'directory, refIndex and path are required' };
  }
  const mode = modeOf(body?.mode);
  if (mode === null) return { ok: false, status: 400, error: 'Invalid mode' };
  const title = asNonEmptyString(body?.title);
  return {
    ok: true,
    value: { sessionId, directory: directoryInput, path: requestedPath, refIndex, title, mode },
  };
};

const sendResult = (res: Response, result: VisualizationResolveResult): void => {
  if (result.status === 'forbidden') {
    res.status(403).json({ error: result.reason });
    return;
  }
  res.json(result);
};

const resolveWith = async (
  dependencies: VisualizationRouteDependencies,
  res: Response,
  directoryInput: string,
  run: (store: VisualizationStore, directory: string) => Promise<VisualizationResolveResult>,
): Promise<void> => {
  const directory = await dependencies.validateDirectoryPath(directoryInput);
  if (!directory.ok) {
    res.status(400).json({ error: directory.error || 'Invalid directory' });
    return;
  }
  const store = dependencies.store();
  if (store === null) {
    res.status(503).json({ error: 'The Pi host is not ready' });
    return;
  }
  try {
    sendResult(res, await run(store, directory.directory));
  } catch (error) {
    if (error instanceof VisualizationStoreError) {
      res.status(403).json({ error: error.message });
      return;
    }
    console.warn('[visualize] resolve failed:', error instanceof Error ? error.message : error);
    res.status(503).json({ error: 'Failed to resolve the visualization' });
  }
};

export const registerVisualizationRoutes = (app: Application, dependencies: VisualizationRouteDependencies): void => {
  app.post(
    '/api/pialo/sessions/:sessionId/visualizations/resolve',
    express.json({ limit: '64kb' }),
    async (req, res) => {
      const parsed = parseRequest(req);
      if (!parsed.ok) return res.status(parsed.status).json({ error: parsed.error });
      const body = isJsonRecord(req.body) ? req.body : undefined;
      const entryId = asNonEmptyString(body?.entryId);
      if (entryId === null) return res.status(400).json({ error: 'entryId is required' });
      if (!VISUALIZATION_SAFE_ID.test(entryId)) return res.status(403).json({ error: 'Unknown message' });
      const { sessionId, directory: directoryInput, path, refIndex, title, mode } = parsed.value;
      return resolveWith(dependencies, res, directoryInput, async (store, directory) => {
        const input: VisualizationResolveInput = { sessionId, directory, entryId, refIndex, path };
        if (title !== null) input.title = title;
        if (mode !== undefined) input.mode = mode;
        return store.resolveForMessage(input);
      });
    },
  );

  app.post(
    '/api/pialo/sessions/:sessionId/visualizations/preview',
    express.json({ limit: '64kb' }),
    async (req, res) => {
      const parsed = parseRequest(req);
      if (!parsed.ok) return res.status(parsed.status).json({ error: parsed.error });
      const { sessionId, directory: directoryInput, path, title, mode } = parsed.value;
      return resolveWith(dependencies, res, directoryInput, async (store, directory) => {
        const input: VisualizationPreviewInput = { sessionId, directory, path };
        if (title !== null) input.title = title;
        if (mode !== undefined) input.mode = mode;
        return store.previewSource(input);
      });
    },
  );
};
