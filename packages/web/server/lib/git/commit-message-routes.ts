import { z } from 'zod';

import { runAsUserAction } from '../environment/refresh-scope.js';
import type { Application, Request, Response } from '../shared/http-contracts.js';
import { CommitMessageError, type CommitMessageRequest } from './commit-message.js';

const modelSchema = z.object({ provider: z.string().min(1), id: z.string().min(1) });
const bodySchema = z.object({ model: modelSchema.optional() }).strict();
const directorySchema = z.string().min(1);

const statusOfCommitMessageError = (code: CommitMessageError['code']): number => {
  if (code === 'no_staged_changes') return 409;
  if (code === 'empty_message') return 502;
  return 400;
};

export const registerCommitMessageRoute = (
  app: Application,
  generateCommitMessage: ((request: CommitMessageRequest) => Promise<string>) | null,
): void => {
  if (!generateCommitMessage) return;
  app.post('/api/git/commit-message', (req: Request, res: Response) => runAsUserAction(async () => {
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
      console.error('Failed to generate a commit message:', error);
      return res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to generate a commit message',
      });
    }
  }));
};
