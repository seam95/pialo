import {
  buildCommitMessageInput,
  type CommitMessageFile,
} from '../pi/commit-message.js';
import { getLog, getPathDiffs, getStatus } from './service.js';

const MAX_DIFF_FILES = 40;
const RECENT_COMMIT_COUNT = 8;

export interface CommitMessageModelRequest {
  provider: string;
  id: string;
}

export interface CommitMessageRequest {
  directory: string;
  model?: CommitMessageModelRequest | undefined;
}

export type CommitMessageErrorCode = 'no_staged_changes' | 'no_model' | 'empty_message';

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
  diffs: (directory: string, paths: readonly string[]) => Promise<Map<string, string>>;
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
  return status.files.map((file) => ({ path: file.path, index: file.index }));
};

const isStaged = (file: CommitMessageFile): boolean => {
  const index = file.index.trim();
  return index !== '' && index !== '?';
};

const diffMapOf = async (directory: string, paths: readonly string[]): Promise<Map<string, string>> => {
  const results = await getPathDiffs(directory, { paths: [...paths], staged: true });
  const diffs = new Map<string, string>();
  for (const result of results) {
    if (!result.path || 'error' in result) continue;
    if (result.diff.length > 0) {
      diffs.set(result.path, result.diff);
    }
  }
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
    const paths = files.slice(0, MAX_DIFF_FILES).map((file) => file.path);
    const [diffByPath, recentMessages] = await Promise.all([
      reader.diffs(directory, paths),
      reader.recentMessages(directory),
    ]);
    const input = buildCommitMessageInput({ files, diffByPath, recentMessages });
    const message = await complete(input, model);
    if (!message) {
      throw new CommitMessageError('empty_message', 'The model returned an empty commit message');
    }
    return message;
  };
