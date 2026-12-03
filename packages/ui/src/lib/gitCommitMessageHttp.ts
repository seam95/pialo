import { z } from 'zod';

import { runtimeFetch } from './runtime-fetch';
import { getRuntimeUrlResolver } from './runtime-url';

const API_BASE = '/api/git';
const responseSchema = z.object({ message: z.string().min(1) });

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
    const error = await response.json().catch(() => ({ error: response.statusText }));
    throw new Error(error.error || 'Failed to generate a commit message');
  }
  const parsed = responseSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error('The server returned no commit message');
  }
  return { message: parsed.data.message };
}
