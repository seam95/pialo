import { directoryReachability, type DirectoryReachabilityRuntime } from './index.js';

export const createDirectoryGate = (runtime: DirectoryReachabilityRuntime = directoryReachability) => ({
  check: (directory: string) => runtime.check(directory),
  assert: async (directory: string) => {
    const result = await runtime.check(directory);
    if (result.state === 'unreachable') {
      throw Object.assign(new Error(result.detail || 'Directory is unreachable'), {
        code: 'DIRECTORY_UNREACHABLE',
        reason: 'unreachable',
      });
    }
    return result;
  },
  withReachable: async <Result>(directory: string, task: () => Promise<Result>): Promise<Result> => {
    const result = await runtime.check(directory);
    if (result.state === 'unreachable') {
      throw Object.assign(new Error(result.detail || 'Directory is unreachable'), {
        code: 'DIRECTORY_UNREACHABLE',
        reason: 'unreachable',
      });
    }
    return task();
  },
});
