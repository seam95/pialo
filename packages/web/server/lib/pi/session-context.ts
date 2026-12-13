import {
  createCodingTools,
  formatSkillsForPrompt,
  type ResourceLoader,
  type ToolInfo,
} from '@earendil-works/pi-coding-agent';
import { getCurrentSystemMessage } from '@earendil-works/pi-ai';
import type {
  SessionContextBreakdown,
  SessionContextBreakdownScope,
  SessionContextRequestScope,
  SessionContextRequestSnapshot,
} from '@pialo/contracts';

import { computeSessionContextBreakdown, type ContextBreakdownSessionInput } from './context-breakdown.js';
import type { ModelPriceSource } from './context-cache-stats.js';
import { buildSessionContextRequest, type ContextRequestSessionInput } from './context-request.js';
import { PiHostError } from './errors.js';
import type { ImageStore } from './image-store.js';
import type { SessionDisk } from './session-disk.js';
import type { PiSessionEntry } from './session-lifecycle.js';
import { computeContextUsageOfManager } from './session-usage.js';

export type StaticContextToolInfo = Pick<ToolInfo, 'name' | 'description' | 'parameters' | 'exposure' | 'namespace'>;

export interface SessionContextReaderDependencies {
  ensureAttached: (sessionId: string, directory: string) => Promise<void>;
  entryOf: (sessionId: string) => PiSessionEntry;
  liveEntryOf: (sessionId: string) => PiSessionEntry | undefined;
  isTearingDown: (sessionId: string) => boolean;
  attaching: ReadonlyMap<string, Promise<void>>;
  openColdSession: SessionDisk['openColdSession'];
  buildStaticResourceLoader: (directory: string) => Promise<Pick<ResourceLoader, 'getAgentsFiles' | 'getSkills'>>;
  readStaticMcpTools?: (directory: string) => StaticContextToolInfo[];
  getModelRuntime: () => Promise<ModelPriceSource>;
  normalizeDirectory: (directory: string) => Promise<string>;
  images: ImageStore;
  touch?: (entry: PiSessionEntry) => void;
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
      if (dependencies.isTearingDown(input.sessionId)) {
        throw new PiHostError('SESSION_BUSY', 'Session teardown is still in progress');
      }
      const normalized = await dependencies.normalizeDirectory(input.directory);
      const liveBreakdownOf = (entry: PiSessionEntry) => {
        if (entry.directory !== normalized) {
          throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${input.sessionId}`);
        }
        dependencies.touch?.(entry);
        return computeSessionContextBreakdown(breakdownInputOf(entry), entry.directory);
      };
      const live = dependencies.liveEntryOf(input.sessionId);
      if (live) return liveBreakdownOf(live);
      const opened = await dependencies.openColdSession(input.sessionId, normalized);
      if (!opened) {
        const pendingAttach = dependencies.attaching.get(input.sessionId);
        if (pendingAttach) {
          await pendingAttach.catch(() => undefined);
          const attached = dependencies.liveEntryOf(input.sessionId);
          if (attached) return liveBreakdownOf(attached);
        }
        throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${input.sessionId}`);
      }
      const [resourceLoader, modelRuntime] = await Promise.all([
        dependencies.buildStaticResourceLoader(normalized),
        dependencies.getModelRuntime(),
      ]);
      const messages = opened.manager.buildSessionContext().messages;
      const systemTools: StaticContextToolInfo[] = createCodingTools(normalized).map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
        exposure: 'direct',
      }));
      const mcpTools = dependencies.readStaticMcpTools?.(normalized) ?? [];
      const allTools = [...systemTools, ...mcpTools];
      const activeToolNames = allTools
        .filter((tool) => tool.exposure !== 'deferred' && tool.exposure !== 'hidden')
        .map((tool) => tool.name);
      const hasSystemMessage = getCurrentSystemMessage(messages) !== undefined;
      const fallbackSystemPrompt = hasSystemMessage
        ? ''
        : formatSkillsForPrompt(resourceLoader.getSkills().skills);
      const coldInput: ContextBreakdownSessionInput = {
        model: opened.model,
        routedModel: undefined,
        systemPrompt: fallbackSystemPrompt,
        messages,
        resourceLoader,
        sessionManager: opened.manager,
        getAllTools: () => allTools,
        getActiveToolNames: () => activeToolNames,
        getContextUsage: () => computeContextUsageOfManager(opened.manager, opened.model),
        modelRuntime,
      };
      return computeSessionContextBreakdown(coldInput, normalized);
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
