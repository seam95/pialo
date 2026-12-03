import { z } from 'zod';

import { runtimeFetch } from './runtime-fetch';
import { getRuntimeUrlResolver } from './runtime-url';

const API_BASE = '/api/git';
const responseSchema = z.object({ message: z.string().min(1) });
const errorSchema = z.object({ error: z.string().optional(), code: z.string().optional() });

export class GitCommitMessageRequestError extends Error {
  readonly code: string | null;

  constructor(message: string, code: string | null) {
    super(message);
    this.name = 'GitCommitMessageRequestError';
    this.code = code;
  }
}

export interface GenerateCommitMessageRequest {
  model?: { provider: string; id: string };
}

export interface GenerateCommitMessageResult {
  message: string;
}

const buildUrl = (path: string, directory: string): string => (
  getRuntimeUrlResolver().api(`${API_BASE}${path}`, { directory })
);

export async function generateCommitMessage(
  directory: string,
  request: GenerateCommitMessageRequest = {},
): Promise<GenerateCommitMessageResult> {
  const response = await runtimeFetch(buildUrl('/commit-message', directory), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: request.model }),
  });
  if (!response.ok) {
    const parsed = errorSchema.safeParse(await response.json().catch(() => null));
    const code = parsed.success ? parsed.data.code ?? null : null;
    const message = parsed.success && parsed.data.error ? parsed.data.error : response.statusText;
    throw new GitCommitMessageRequestError(message || 'Failed to generate a commit message', code);
  }
  const parsed = responseSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error('The server returned no commit message');
  }
  return { message: parsed.data.message };
}
