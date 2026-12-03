import {
  buildCommitMessageInput,
  type CommitMessageFile,
} from '../pi/commit-message.js';
import { getDiff, getLog, getStatus } from './service.js';

const MAX_DIFF_FILES = 40;
const MAX_DIFF_CONCURRENCY = 8;
const RECENT_COMMIT_COUNT = 8;

export interface CommitMessageModelRequest {
  provider: string;
  id: string;
}

export interface CommitMessageRequest {
  directory: string;
  model?: CommitMessageModelRequest | undefined;
}

export type CommitMessageErrorCode = 'no_staged_changes' | 'no_model' | 'host_unavailable' | 'timeout' | 'model_error' | 'empty_message';

export class CommitMessageError extends Error {
  readonly code: CommitMessageErrorCode;

  constructor(code: CommitMessageErrorCode, message: string) {
    super(message);
    this.name = 'CommitMessageError';
    this.code = code;
  }
}

export interface CommitMessageReader {
  stagedFiles: (directory: string) => Promise<CommitMessageFile[]>;
  diffs: (directory: string, files: readonly CommitMessageFile[]) => Promise<Map<string, string>>;
  recentMessages: (directory: string) => Promise<string[]>;
}

export interface CommitMessageGeneratorDependencies {
  complete: (
    input: string,
    model: CommitMessageModelRequest | undefined,
  ) => Promise<string | null>;
  reader?: CommitMessageReader;
}

const filesOf = async (directory: string): Promise<CommitMessageFile[]> => {
  const status = await getStatus(directory, { mode: 'light' });
  return status.files.map((file) => ({
    path: file.path,
    index: file.index,
    previousPath: file.previousPath,
  }));
};

const isStaged = (file: CommitMessageFile): boolean => {
  const index = file.index.trim();
  return index !== '' && index !== '?';
};

const diffMapOf = async (directory: string, files: readonly CommitMessageFile[]): Promise<Map<string, string>> => {
  const diffs = new Map<string, string>();
  let cursor = 0;
  const worker = async () => {
    while (cursor < files.length) {
      const file = files[cursor];
      cursor += 1;
      if (!file) break;
      try {
        const diff = await getDiff(directory, {
          path: file.path,
          staged: true,
          previousPath: file.previousPath,
        });
        if (diff.length > 0) diffs.set(file.path, diff);
      } catch {
        continue;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_DIFF_CONCURRENCY, files.length) }, worker));
  return diffs;
};

const recentMessagesOf = async (directory: string): Promise<string[]> => {
  const log = await getLog(directory, { maxCount: RECENT_COMMIT_COUNT });
  return log.all.map((entry) => entry.message).filter((message) => message.trim().length > 0);
};

const defaultReader: CommitMessageReader = {
  stagedFiles: filesOf,
  diffs: diffMapOf,
  recentMessages: (directory) => recentMessagesOf(directory).catch(() => []),
};

export const createCommitMessageGenerator = ({ complete, reader = defaultReader }: CommitMessageGeneratorDependencies) =>
  async ({ directory, model }: CommitMessageRequest): Promise<string> => {
    const files = (await reader.stagedFiles(directory)).filter(isStaged);
    if (files.length === 0) {
      throw new CommitMessageError('no_staged_changes', 'Stage files before generating a commit message');
    }
    const diffFiles = files.slice(0, MAX_DIFF_FILES);
    const [diffByPath, recentMessages] = await Promise.all([
      reader.diffs(directory, diffFiles),
      reader.recentMessages(directory),
    ]);
    const input = buildCommitMessageInput({
      files,
      diffByPath,
      recentMessages,
      diffTruncated: files.length > diffFiles.length,
    });
    const message = await complete(input, model);
    if (!message) {
      throw new CommitMessageError('empty_message', 'The model returned an empty commit message');
    }
    return message;
  };
