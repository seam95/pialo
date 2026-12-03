import type { Api, AssistantMessage, Model } from '@earendil-works/pi-ai';
import type { ModelRuntime } from '@earendil-works/pi-coding-agent';

import {
  COMMIT_MESSAGE_SYSTEM_PROMPT,
  COMMIT_MESSAGE_TIMEOUT_MS,
  parseGeneratedCommitMessage,
} from '../pi/commit-message.js';
import { readDefaultModelSetting } from '../pi/settings-view.js';
import {
  CommitMessageError,
  createCommitMessageGenerator,
  type CommitMessageModelRequest,
} from './commit-message.js';

export interface CommitMessageHost {
  generation: {
    getGeneration: () => Promise<{ runtime: ModelRuntime }>;
  };
}

const assistantTextOf = (message: AssistantMessage): string => message.content
  .flatMap((part) => (part.type === 'text' ? [part.text] : []))
  .join('\n');

const resolveCommitMessageModel = (
  runtime: ModelRuntime,
  requested: CommitMessageModelRequest | undefined,
): Model<Api> | undefined => {
  if (requested) {
    const model = runtime.getModel(requested.provider, requested.id);
    if (model) return model;
  }
  const fallback = readDefaultModelSetting().model;
  return fallback ? runtime.getModel(fallback.provider, fallback.id) : undefined;
};

export const createHostCommitMessageGenerator = (getHost: () => CommitMessageHost | null) =>
  createCommitMessageGenerator({
    complete: async (input, requested) => {
      const host = getHost();
      if (!host) throw new CommitMessageError('host_unavailable', 'The Pi host is not ready yet');
      const runtime = (await host.generation.getGeneration()).runtime;
      const resolved = resolveCommitMessageModel(runtime, requested);
      if (!resolved) {
        throw new CommitMessageError('no_model', 'Choose a model in Settings before generating a commit message');
      }
      const completion = await runtime.completeSimple(
        resolved,
        {
          systemPrompt: COMMIT_MESSAGE_SYSTEM_PROMPT,
          messages: [{ role: 'user', content: input, timestamp: Date.now() }],
        },
        {
          signal: AbortSignal.timeout(COMMIT_MESSAGE_TIMEOUT_MS),
          maxTokens: resolved.maxTokens && resolved.maxTokens > 0 ? Math.min(4_000, resolved.maxTokens) : 4_000,
          reasoning: 'off',
        },
      );
      if (completion.stopReason === 'aborted') {
        throw new CommitMessageError('timeout', 'The model did not answer in time');
      }
      if (completion.stopReason === 'error') {
        throw new CommitMessageError('model_error', completion.errorMessage || 'The model request failed');
      }
      return parseGeneratedCommitMessage(assistantTextOf(completion));
    },
  });
