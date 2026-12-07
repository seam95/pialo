import express from 'express';

import { asNonEmptyString, isRecord } from '../shared/guards.js';
import { isNumber } from '../shared/object-guards.js';
import { VISUALIZATION_SAFE_ID, VisualizationStoreError, type VisualizationResolveInput, type VisualizationStore } from './store.js';
import type { DirectoryValidation } from '../projects/contracts.js';
import type { Application } from '../shared/http-contracts.js';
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

export const registerVisualizationRoutes = (app: Application, dependencies: VisualizationRouteDependencies): void => {
  app.post(
    '/api/pialo/sessions/:sessionId/visualizations/resolve',
    express.json({ limit: '64kb' }),
    async (req, res) => {
      const sessionId = asNonEmptyString(req.params.sessionId);
      if (sessionId === null || !VISUALIZATION_SAFE_ID.test(sessionId)) {
        return res.status(400).json({ error: 'Invalid sessionId' });
      }
      const body = isJsonRecord(req.body) ? req.body : undefined;
      const entryId = asNonEmptyString(body?.entryId);
      const requestedPath = asNonEmptyString(body?.path);
      const directoryInput = asNonEmptyString(body?.directory);
      const refIndex = refIndexOf(body?.refIndex);
      if (entryId === null || requestedPath === null || directoryInput === null || refIndex === null) {
        return res.status(400).json({ error: 'directory, entryId, refIndex and path are required' });
      }
      if (!VISUALIZATION_SAFE_ID.test(entryId)) {
        return res.status(403).json({ error: 'Unknown message' });
      }
      const title = asNonEmptyString(body?.title);
      const mode = modeOf(body?.mode);
      if (mode === null) return res.status(400).json({ error: 'Invalid mode' });
      const directory = await dependencies.validateDirectoryPath(directoryInput);
      if (!directory.ok) {
        return res.status(400).json({ error: directory.error || 'Invalid directory' });
      }
      const store = dependencies.store();
      if (store === null) {
        return res.status(503).json({ error: 'The Pi host is not ready' });
      }

      const input: VisualizationResolveInput = {
        sessionId,
        directory: directory.directory,
        entryId,
        refIndex,
        path: requestedPath,
      };
      if (title !== null) input.title = title;
      if (mode !== undefined) input.mode = mode;

      try {
        const result = await store.resolveForMessage(input);
        if (result.status === 'forbidden') {
          return res.status(403).json({ error: result.reason });
        }
        return res.json(result);
      } catch (error) {
        if (error instanceof VisualizationStoreError) {
          return res.status(403).json({ error: error.message });
        }
        console.warn('[visualize] resolve failed:', error instanceof Error ? error.message : error);
        return res.status(503).json({ error: 'Failed to resolve the visualization' });
      }
    },
  );
};
