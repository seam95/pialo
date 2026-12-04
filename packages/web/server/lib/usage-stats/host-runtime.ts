import path from 'node:path';

import { getAgentDir } from '@earendil-works/pi-coding-agent';

import { createUsageStatsService, type UsageStatsService } from './index.js';

export interface UsageStatsRuntimeDependencies {
  dataDir: string;
  listProjects: () => Promise<Array<{ id: string; path: string }>>;
  resolvePrimaryWorktreeRoot: (directory: string) => Promise<string | null>;
}

export function createUsageStatsRuntime(dependencies: UsageStatsRuntimeDependencies): UsageStatsService {
  return createUsageStatsService({
    sessionsRoot: path.join(getAgentDir(), 'sessions'),
    subagentsRoot: path.join(dependencies.dataDir, 'subagents'),
    listProjects: dependencies.listProjects,
    resolvePrimaryWorktreeRoot: dependencies.resolvePrimaryWorktreeRoot,
  });
}
