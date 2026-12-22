import type nodeFsPromises from 'node:fs/promises';
import type nodePath from 'node:path';

import { isRecord, isString } from '../shared/object-guards.js';
import type { Application, Request, Response } from '../shared/http-contracts.js';
import {
  EncodingChangedError,
  isTextEncoding,
  UnencodableCharacterError,
  UnknownEncodingError,
} from './text-encoding.js';
import { createTextWriteRuntime, createTextWriteScheduler, FileExistsError } from './text-write.js';
import { containedEntryPath, containedWritePath } from './workspace-target.js';

type WorkspaceTarget = { ok: true; base: string; resolved: string } | { ok: false; error: string };

interface TextFileRouteDependencies {
  fsPromises: typeof nodeFsPromises;
  path: typeof nodePath;
  os: { homedir: () => string };
  platform: NodeJS.Platform;
  resolveWorkspaceTarget: (req: Request, targetPath: string) => Promise<WorkspaceTarget>;
  isOsPermissionError: <Cause>(error: Cause) => boolean;
  sendOsPermissionDenied: (res: Response, message: string) => Response;
}

const bodyString = (req: Request, name: 'path' | 'content') => (
  isRecord(req.body) && isString(req.body[name]) ? req.body[name] : undefined
);

const bodyEncoding = (req: Request) => (
  isRecord(req.body) && isTextEncoding(req.body.encoding) ? req.body.encoding : undefined
);

const errorCodeOf = <Cause>(error: Cause): string | undefined => (
  isRecord(error) && isString(error.code) ? error.code : undefined
);

const errorMessageOf = <Cause>(error: Cause): string | undefined => (
  error instanceof Error ? error.message : isRecord(error) && isString(error.message) ? error.message : undefined
);

export const registerTextFileRoutes = (app: Application, {
  fsPromises,
  path,
  os,
  platform,
  resolveWorkspaceTarget,
  isOsPermissionError,
  sendOsPermissionDenied,
}: TextFileRouteDependencies) => {
  const textWrite = createTextWriteRuntime({ fsPromises, path });
  const enqueueWrite = createTextWriteScheduler();

  const keyFor = (targetPath: string) => (platform === 'win32' ? targetPath.toLowerCase() : targetPath);

  app.post('/api/fs/write', async (req, res) => {
    const filePath = bodyString(req, 'path');
    const content = bodyString(req, 'content');
    if (!filePath) {
      return res.status(400).json({ error: 'Path is required' });
    }
    if (content === undefined) {
      return res.status(400).json({ error: 'Content is required' });
    }
    const expectedEncoding = bodyEncoding(req);

    try {
      let writeTask: Promise<Response> | undefined;
      const preflight = await enqueueWrite.schedule('fs-write-preflight', async () => {
        const resolved = await resolveWorkspaceTarget(req, filePath);
        if (!resolved.ok) {
          return res.status(400).json({ error: resolved.error });
        }

        const preCheck = await containedWritePath(resolved.resolved, resolved.base, { path, fsPromises, os });
        if (!preCheck.ok) {
          return res.status(403).json({ error: 'Access denied' });
        }

        writeTask = textWrite.run(keyFor(preCheck.resolved), async () => {
          const containment = await containedWritePath(resolved.resolved, resolved.base, { path, fsPromises, os });
          if (!containment.ok) {
            return res.status(403).json({ error: 'Access denied' });
          }
          const writePath = containment.resolved;

          const written = await textWrite.write(writePath, content, expectedEncoding);
          return res.json({ success: true, path: resolved.resolved, sha256: written.sha256 });
        });
        return undefined;
      });
      if (writeTask) {
        return await writeTask;
      }
      return preflight;
    } catch (error) {
      if (error instanceof UnencodableCharacterError) {
        return res.status(422).json({
          error: error.message,
          reason: 'unencodable',
          encoding: error.encoding,
          character: error.character,
        });
      }
      if (error instanceof UnknownEncodingError) {
        return res.status(422).json({ error: error.message, reason: 'unknown-encoding' });
      }
      if (error instanceof EncodingChangedError) {
        return res.status(409).json({ error: error.message, reason: 'encoding-changed' });
      }
      if (errorCodeOf(error) === 'EEXIST') {
        return res.status(409).json({ error: 'File already exists' });
      }
      if (isOsPermissionError(error)) {
        return sendOsPermissionDenied(res, 'Access denied');
      }
      console.error('Failed to write file:', error);
      return res.status(500).json({ error: errorMessageOf(error) || 'Failed to write file' });
    }
  });

  app.post('/api/fs/create', async (req, res) => {
    const filePath = bodyString(req, 'path');
    if (!filePath) {
      return res.status(400).json({ error: 'Path is required' });
    }

    try {
      let createTask: Promise<Response> | undefined;
      const preflight = await enqueueWrite.schedule('fs-write-preflight', async () => {
        const resolved = await resolveWorkspaceTarget(req, filePath);
        if (!resolved.ok) {
          return res.status(400).json({ error: resolved.error });
        }

        const preCheck = await containedEntryPath(resolved.resolved, resolved.base, { path, fsPromises, os });
        if (!preCheck.ok) {
          return res.status(403).json({ error: 'Access denied' });
        }

        createTask = textWrite.run(keyFor(preCheck.resolved), async () => {
          const containment = await containedEntryPath(resolved.resolved, resolved.base, { path, fsPromises, os });
          if (!containment.ok) {
            return res.status(403).json({ error: 'Access denied' });
          }
          const createPath = containment.resolved;

          await fsPromises.mkdir(path.dirname(createPath), { recursive: true });
          await textWrite.create(createPath);
          return res.json({ success: true, path: resolved.resolved });
        });
        return undefined;
      });
      if (createTask) {
        return await createTask;
      }
      return preflight;
    } catch (error) {
      if (error instanceof FileExistsError) {
        return res.status(409).json({ error: 'File already exists', reason: 'already-exists' });
      }
      if (isOsPermissionError(error)) {
        return sendOsPermissionDenied(res, 'Access denied');
      }
      console.error('Failed to create file:', error);
      return res.status(500).json({ error: errorMessageOf(error) || 'Failed to create file' });
    }
  });
};
