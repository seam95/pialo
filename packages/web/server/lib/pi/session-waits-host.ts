import type { InlineExtension } from '@earendil-works/pi-coding-agent';

import type { SessionSummary, SessionWaitsSnapshot, WireJson } from '@pialo/contracts';

import { createSessionManagementOps, type SessionManagementOpsDependencies } from './session-management-ops.js';
import { createSessionWaitsRoutes } from './session-waits-routes.js';
import { createSessionWaitsRuntime, type SessionWaitsRuntime } from './session-waits-runtime.js';
import type { SessionWakeBudget } from './session-wake-budget.js';
import { createSessionWaitsStore } from './session-waits-store.js';
import { formatSessionReadFrame, SESSION_READ_DEFAULT_LIMIT } from './subsession-handback.js';
import { createSessionWaitsExtension, type SessionWaitsRuntimePort } from './extensions/waits.js';
import { integrateGit } from '../git/integrate-git-port.js';

export interface SessionWaitsHostDependencies {
  dataDir: string;
  budget: SessionWakeBudget;
  ensureAttached: (sessionId: string, directory: string) => Promise<void>;
  sendHostMessage: (sessionId: string, content: string, options: { customType: string; details?: WireJson; deliverAs?: 'followUp' | 'steer' | undefined; wakeIfIdle?: boolean | undefined }) => Promise<void>;
  getSessionEntry: SessionManagementOpsDependencies['getSessionEntry'];
  listSessions: () => Promise<SessionSummary[]>;
  readMessages: SessionManagementOpsDependencies['readMessages'];
  isLeadSession?: ((sessionId: string) => boolean) | undefined;
  isSessionRemoved: (sessionId: string) => boolean;
  isArchived: (sessionId: string) => Promise<boolean>;
  branchHasDelivery: (sessionId: string, waitMessageId: string) => Promise<boolean>;
  buildFamilySnapshot: (callerSessionId: string) => Promise<import('./subsession-roster.js').LinkedRosterSnapshot | null>;
  backgroundSnapshot?: ((sessionId: string) => readonly import('@pialo/contracts').WireBackgroundCommand[]) | undefined;
  subagentList?: ((sessionId: string) => Promise<readonly import('@pialo/contracts').WireSubagentSummary[]>) | undefined;
  ownershipOf?: ((sessionId: string) => 'managed' | 'collaborative' | undefined) | undefined;
  readSessionMetadata?: ((sessionId: string) => Promise<Record<string, WireJson>>) | undefined;
  isEnabled: () => Promise<boolean>;
  publish?: ((snapshot: SessionWaitsSnapshot) => void) | undefined;
  now?: (() => number) | undefined;
}

export interface SessionWaitsHost {
  runtime: SessionWaitsRuntime;
  routes: ReturnType<typeof createSessionWaitsRoutes>;
  extension: (sessionId: string, directory: string) => InlineExtension;
  activeWaitCount: (sessionId: string) => number;
  cancelForSession: (sessionId: string) => Promise<void>;
  onSessionDeleted: (sessionId: string) => Promise<void>;
  onArchivedSessions: (ids: readonly string[]) => Promise<void>;
  onSettingChanged: (enabled: boolean) => Promise<void>;
  isEnabled: () => Promise<boolean>;
  toolPort: SessionWaitsRuntimePort;
  delegationExtras: {
    sessionWakeBudget: SessionWakeBudget;
    cancelSessionWaits: (sessionId: string) => Promise<void>;
    onArchivedSessions: (ids: readonly string[]) => Promise<void>;
    activeWaits: (sessionId: string) => number;
  };
  start: () => Promise<void>;
  stop: () => void;
}

export function createSessionWaitsHost(dependencies: SessionWaitsHostDependencies): SessionWaitsHost {
  const store = createSessionWaitsStore({ dataDir: dependencies.dataDir, now: dependencies.now });
  const waitOps = createSessionManagementOps({
    listSessions: dependencies.listSessions,
    getSessionEntry: dependencies.getSessionEntry,
    isDeletionFrozen: () => false,
    isSessionRemoved: dependencies.isSessionRemoved,
    ensureAttached: dependencies.ensureAttached,
    readMessages: dependencies.readMessages,
    sendToSession: async () => undefined,
    buildFamilySnapshot: dependencies.buildFamilySnapshot,
    isAutomatedTurn: () => false,
    parentSentTurns: new Map(),
    backgroundSnapshot: dependencies.backgroundSnapshot,
    subagentList: dependencies.subagentList,
    ownershipOf: dependencies.ownershipOf,
    readSessionMetadata: dependencies.readSessionMetadata,
  });

  const runtime = createSessionWaitsRuntime({
    store,
    budget: dependencies.budget,
    ensureAttached: dependencies.ensureAttached,
    sendHostMessage: dependencies.sendHostMessage,
    scriptBridge: {
      sessionList: async (callerSessionId, options) => waitOps.listSessionsText(callerSessionId, options),
      sessionInfo: async (callerSessionId, target) => waitOps.inspectSessionText(callerSessionId, target),
      sessionRead: async (callerSessionId, target, options) => {
        const resolved = await waitOps.resolveTarget(callerSessionId, target);
        const pageInput: Parameters<SessionManagementOpsDependencies['readMessages']>[0] = {
          directory: resolved.directory,
          sessionId: resolved.sessionId,
          limit: Math.max(1, Math.min(200, options?.limit ?? SESSION_READ_DEFAULT_LIMIT)),
        };
        if (options?.beforeEntryId !== undefined) pageInput.beforeEntryId = options.beforeEntryId;
        const page = await dependencies.readMessages(pageInput);
        return formatSessionReadFrame(resolved, page.messages, page);
      },
      gitStatus: async (directory) => {
        const git = integrateGit();
        const withTimeout = async (args: string[]): Promise<ReturnType<typeof git.run>> => {
          let timer: NodeJS.Timeout | undefined;
          try {
            return await Promise.race([
              git.run(directory, args),
              new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error('git status timed out')), 5_000);
                timer.unref?.();
              }),
            ]);
          } finally {
            if (timer !== undefined) clearTimeout(timer);
          }
        };
        const branchOut = await withTimeout(['rev-parse', '--abbrev-ref', 'HEAD']);
        const headOut = await withTimeout(['rev-parse', 'HEAD']);
        const statusOut = await withTimeout(['--no-optional-locks', 'status', '--porcelain']);
        return {
          branch: git.ok(branchOut) ? git.stdout(branchOut).trim() || null : null,
          head: git.ok(headOut) ? git.stdout(headOut).trim() || null : null,
          dirty: git.ok(statusOut) && git.stdout(statusOut).trim().length > 0,
        };
      },
    },
    isLeadSession: dependencies.isLeadSession,
    isSessionRemoved: dependencies.isSessionRemoved,
    isArchived: dependencies.isArchived,
    branchHasDelivery: dependencies.branchHasDelivery,
    isBusy: (sessionId) => {
      const entry = dependencies.getSessionEntry(sessionId);
      if (!entry || entry.disposed) return false;
      return entry.webUi.pending() !== null
        || entry.toolResponses.hasPending()
        || entry.manualCompactionInProgress === true
        || entry.piCompactionInProgress === true
        || entry.treeNavigationInProgress === true
        || entry.delegationTransition !== undefined;
    },
    isEnabled: dependencies.isEnabled,
    publish: dependencies.publish,
    now: dependencies.now,
  });

  const toolPort: SessionWaitsRuntimePort = {
    startWait: (input) => runtime.startWait(input),
    listWaits: async (sessionId) => runtime.listWaits(sessionId),
    stopWait: (sessionId, waitId) => runtime.stopWait(sessionId, waitId),
  };

  return {
    runtime,
    toolPort,
    routes: createSessionWaitsRoutes({
      listWaits: async (sessionId) => runtime.listWaits(sessionId),
      stopWait: async (sessionId, waitId) => runtime.stopWait(sessionId, waitId),
      publish: dependencies.publish,
    }),
    extension: (sessionId, directory) => (
      // SAFETY: the inline extension shape is the host's registration contract for Pi.
      createSessionWaitsExtension({
        sessionId,
        directory,
        isEnabled: dependencies.isEnabled,
        runtime: toolPort,
      }) as InlineExtension
    ),
    activeWaitCount: (sessionId) => runtime.listWaits(sessionId).waits.filter((wait) => wait.status !== 'paused').length,
    cancelForSession: async (sessionId) => runtime.cancelForSession(sessionId),
    onSessionDeleted: async (sessionId) => runtime.cancelForSession(sessionId),
    onArchivedSessions: async (ids) => {
      for (const sessionId of ids) await runtime.cancelForSession(sessionId);
    },
    onSettingChanged: async (enabled) => runtime.onSettingChanged(enabled),
    isEnabled: dependencies.isEnabled,
    delegationExtras: {
      sessionWakeBudget: dependencies.budget,
      cancelSessionWaits: (sessionId) => runtime.cancelForSession(sessionId),
      onArchivedSessions: (ids) => runtime.cancelForSession(ids.join(' ')),
      activeWaits: (sessionId) => runtime.listWaits(sessionId).waits.filter((wait) => wait.status !== 'paused').length,
    },
    start: async () => runtime.start(),
    stop: () => runtime.stop(),
  };
}

export interface PiSessionWaitsAttachDependencies {
  dataDir: string;
  budget: SessionWakeBudget;
  sessionManager: () => import('./session-manager.js').PiSessionManager;
  isSessionRemoved: (sessionId: string) => boolean;
  isEnabled: () => Promise<boolean>;
  branchHasDelivery: (sessionId: string, waitMessageId: string) => Promise<boolean>;
  buildFamilySnapshot: (callerSessionId: string) => Promise<import('./subsession-roster.js').LinkedRosterSnapshot | null>;
  backgroundSnapshot: (sessionId: string) => readonly import('@pialo/contracts').WireBackgroundCommand[];
  subagentList: (sessionId: string) => Promise<readonly import('@pialo/contracts').WireSubagentSummary[]>;
  ownershipOf: (sessionId: string) => 'managed' | 'collaborative' | undefined;
  readSessionMetadata: (sessionId: string) => Promise<Record<string, WireJson>>;
  publish?: ((snapshot: SessionWaitsSnapshot) => void) | undefined;
}

export function attachSessionWaitsHost(dependencies: PiSessionWaitsAttachDependencies): SessionWaitsHost {
  const host = createSessionWaitsHost({
    dataDir: dependencies.dataDir,
    budget: dependencies.budget,
    ensureAttached: (sessionId, directory) => dependencies.sessionManager().ensureAttached(sessionId, directory),
    sendHostMessage: async (sessionId, content, options) => {
      const manager = dependencies.sessionManager();
      const message: Parameters<import('./session-manager.js').PiSessionManager['sendHostMessage']>[1] = {
        customType: options.customType,
        content,
        display: false,
      };
      if (options.details !== undefined) message.details = options.details;
      if (options.deliverAs !== undefined) message.deliverAs = options.deliverAs;
      if (options.wakeIfIdle === true) message.wakeIfIdle = true;
      await manager.sendHostMessage(sessionId, message);
    },
    getSessionEntry: (sessionId) => dependencies.sessionManager().sessionEntry(sessionId),
    listSessions: async () => (await dependencies.sessionManager().list({})).sessions,
    // SAFETY: Pi's transcript page reader returns the wire message list the bridge renders verbatim.
    readMessages: (input) => dependencies.sessionManager().readTranscriptPage(transcriptPageInput(input)) as never,
    isSessionRemoved: dependencies.isSessionRemoved,
    isArchived: async (sessionId) => (await dependencies.sessionManager().list({})).sessions.some((session) => session.sessionId === sessionId && session.archivedAt !== undefined),
    branchHasDelivery: dependencies.branchHasDelivery,
    buildFamilySnapshot: dependencies.buildFamilySnapshot,
    backgroundSnapshot: dependencies.backgroundSnapshot,
    subagentList: dependencies.subagentList,
    ownershipOf: dependencies.ownershipOf,
    readSessionMetadata: dependencies.readSessionMetadata,
    isEnabled: dependencies.isEnabled,
    publish: dependencies.publish,
  });
  return host;
}

export interface TranscriptPageInput {
  directory: string;
  sessionId: string;
  beforeEntryId?: string;
  limit?: number;
  maxBytes?: number;
  strictCursor?: boolean;
}

export const transcriptPageInput = (input: {
  directory: string;
  sessionId: string;
  beforeEntryId?: string | undefined;
  limit?: number | undefined;
  maxBytes?: number | undefined;
  strictCursor?: boolean | undefined;
}): TranscriptPageInput => {
  const next: TranscriptPageInput = { directory: input.directory, sessionId: input.sessionId };
  if (input.beforeEntryId !== undefined) next.beforeEntryId = input.beforeEntryId;
  if (input.limit !== undefined) next.limit = input.limit;
  if (input.maxBytes !== undefined) next.maxBytes = input.maxBytes;
  if (input.strictCursor === true) next.strictCursor = true;
  return next;
};
