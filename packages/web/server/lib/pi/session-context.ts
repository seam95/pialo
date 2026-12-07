import type {
  SessionContextBreakdown,
  SessionContextBreakdownScope,
  SessionContextRequestScope,
  SessionContextRequestSnapshot,
} from '@pialo/contracts';

import { computeSessionContextBreakdown, type ContextBreakdownSessionInput } from './context-breakdown.js';
import { buildSessionContextRequest, type ContextRequestSessionInput } from './context-request.js';
import type { ImageStore } from './image-store.js';
import type { PiSessionEntry } from './session-lifecycle.js';

export interface SessionContextReaderDependencies {
  ensureAttached: (sessionId: string, directory: string) => Promise<void>;
  entryOf: (sessionId: string) => PiSessionEntry;
  normalizeDirectory: (directory: string) => Promise<string>;
  images: ImageStore;
}

export interface SessionContextReader {
  getContextBreakdown: (input: SessionContextBreakdownScope) => Promise<SessionContextBreakdown>;
  getContextRequest: (input: SessionContextRequestScope) => Promise<SessionContextRequestSnapshot>;
}

function breakdownInputOf(entry: PiSessionEntry): ContextBreakdownSessionInput {
  const session = entry.session;
  return {
    model: session.model,
    routedModel: session.routedModel,
    systemPrompt: session.systemPrompt,
    messages: session.messages,
    resourceLoader: session.resourceLoader,
    sessionManager: session.sessionManager,
    getAllTools: () => session.getAllTools(),
    getActiveToolNames: () => session.getActiveToolNames(),
    getContextUsage: () => session.getContextUsage(),
    modelRuntime: session.modelRuntime,
  };
}

function requestInputOf(entry: PiSessionEntry): ContextRequestSessionInput {
  const session = entry.session;
  return {
    sessionId: session.sessionId,
    model: session.model,
    routedModel: session.routedModel,
    systemPrompt: session.systemPrompt,
    resourceLoader: session.resourceLoader,
    sessionManager: {
      getBranch: () => session.sessionManager.getBranch(),
      getLeafId: () => session.sessionManager.getLeafId(),
    },
    getAllTools: () => session.getAllTools(),
    getContextUsage: () => session.getContextUsage(),
  };
}

export function createSessionContextReader(dependencies: SessionContextReaderDependencies): SessionContextReader {
  const attach = async (sessionId: string, directory: string): Promise<PiSessionEntry> => {
    const normalized = await dependencies.normalizeDirectory(directory);
    await dependencies.ensureAttached(sessionId, normalized);
    return dependencies.entryOf(sessionId);
  };

  return {
    getContextBreakdown: async (input) => {
      const entry = await attach(input.sessionId, input.directory);
      return computeSessionContextBreakdown(breakdownInputOf(entry), entry.directory);
    },
    getContextRequest: async (input) => {
      const entry = await attach(input.sessionId, input.directory);
      return buildSessionContextRequest(
        requestInputOf(entry),
        entry.directory,
        dependencies.images,
        input.stepId,
      );
    },
  };
}
