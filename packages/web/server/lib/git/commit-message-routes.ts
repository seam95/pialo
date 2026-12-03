import { z } from 'zod';

import type { Application, Request, Response } from '../shared/http-contracts.js';
import { CommitMessageError, type CommitMessageRequest } from './commit-message.js';

const modelSchema = z.object({ provider: z.string().trim().min(1), id: z.string().trim().min(1) });
const bodySchema = z.object({ model: modelSchema.optional() }).strict();
const directorySchema = z.string().trim().min(1);

const statusOfCommitMessageError = (code: CommitMessageError['code']): number => {
  if (code === 'no_staged_changes') return 409;
  if (code === 'host_unavailable') return 503;
  if (code === 'timeout') return 504;
  if (code === 'model_error' || code === 'empty_message') return 502;
  return 400;
};

export const registerCommitMessageRoute = (
  app: Application,
  generateCommitMessage: ((request: CommitMessageRequest) => Promise<string>) | null,
): void => {
  if (!generateCommitMessage) return;
  app.post('/api/git/commit-message', async (req: Request, res: Response) => {
    const directory = directorySchema.safeParse(req.query.directory);
    if (!directory.success) {
      return res.status(400).json({ error: 'directory parameter is required' });
    }
    const body = bodySchema.safeParse(req.body ?? {});
    if (!body.success) {
      return res.status(400).json({ error: 'model must name a provider and a model' });
    }
    try {
      const message = await generateCommitMessage({ directory: directory.data, model: body.data.model });
      return res.json({ message });
    } catch (error) {
      if (error instanceof CommitMessageError) {
        return res.status(statusOfCommitMessageError(error.code)).json({ error: error.message, code: error.code });
      }
      if (error instanceof Error && error.message.includes('not a git repository')) {
        return res.status(409).json({ error: 'This directory is not a Git repository.', code: 'not_repository' });
      }
      console.error('Failed to generate a commit message:', error);
      return res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to generate a commit message',
      });
    }
  });
};
