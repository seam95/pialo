import fs from 'node:fs';
import path from 'node:path';

import type { SearchCoverage, SessionSummary, WireJson } from '@pialo/contracts';

import type { createSessionSearchIndex } from '../session-search/index.js';
import { isNumber, isString } from '../shared/object-guards.js';
import { PiHostError } from './errors.js';
import { lineageOfManager } from './session-lineage.js';
import {
  formatCrossSessionSendFrame,
  formatSessionInfo,
  formatSessionList,
  formatSessionSearchFrame,
  formatSessionSendFrame,
  formatSessionSiblingFrame,
  SESSION_LIST_DEFAULT_LIMIT,
  SESSION_LIST_MAX_LIMIT,
  SESSION_READ_DEFAULT_LIMIT,
  SESSION_READ_MAX_LIMIT,
  SESSION_SEARCH_DEFAULT_LIMIT,
  SESSION_SEARCH_MAX_LIMIT,
  type SessionInfoSnapshot,
  type SessionListItem,
  type SessionSearchMatch,
  type SessionSearchOptions,
  type SessionSearchResult,
} from './subsession-handback.js';
import {
  formatFamilyRoster,
  isBtwKind,
  readLiveContextUsage,
  sessionStatusOf,
  type LinkedRosterSnapshot,
} from './subsession-roster.js';
import type { SubsessionsSessionEntry } from './subsessions-host.js';
import type {
  SessionListOptions,
  SubsessionFamilyTarget,
  SubsessionFamilyTranscriptPage,
  SubsessionReadOptions,
} from './subsessions-tools.js';

export type SessionSearchIndexLike = Pick<ReturnType<typeof createSessionSearchIndex>, 'searchConversations'>;

const coverageNoticeOf = (coverages: readonly SearchCoverage[]): string | undefined => {
  if (coverages.some((coverage) => coverage.state === 'building')) {
    return 'The search index is still building; results may be incomplete. Retry shortly.';
  }
  if (coverages.some((coverage) => coverage.state === 'partial')) {
    return 'Some sessions could not be searched (partial coverage); results may be incomplete.';
  }
  return undefined;
};

export function createSessionSearchAdapter(
  index: SessionSearchIndexLike | null | undefined,
): (input: SessionSearchOptions) => Promise<SessionSearchResult> {
  return async (input: SessionSearchOptions): Promise<SessionSearchResult> => {
    if (!index) throw new PiHostError('INVALID_PARAMS', 'Session search is unavailable.');
    const limit = Math.max(1, Math.min(Math.floor(input.limit ?? SESSION_SEARCH_DEFAULT_LIMIT), SESSION_SEARCH_MAX_LIMIT));
    const fetchLimit = Math.min(limit * 2 + 5, 100);
    const coverages: SearchCoverage[] = [];
    const byId = new Map<string, SessionSearchMatch>();

    const record = (match: SessionSearchMatch): void => {
      const existing = byId.get(match.sessionId);
      if (!existing || (match.updatedAt ?? 0) > (existing.updatedAt ?? 0)) {
        byId.set(match.sessionId, match);
      }
    };

    const collectLifecycle = async (lifecycle: 'active' | 'archived'): Promise<void> => {
      const page = await index.searchConversations({
        mode: 'roots',
        query: input.query,
        scope: { kind: 'all' },
        lifecycle,
        role: 'any',
        limit: fetchLimit,
      });
      coverages.push(page.coverage);
      for (const hit of page.items) {
        if (!('root' in hit)) continue;
        if (hit.bestParentMatch !== null) {
          const match: SessionSearchMatch = {
            sessionId: hit.root.sessionId,
            title: hit.root.title ?? 'Session',
            archived: hit.archived,
            snippet: hit.bestParentMatch.snippet,
            role: hit.bestParentMatch.role,
          };
          if (hit.root.directory !== null) match.directory = hit.root.directory;
          if (hit.updatedAt !== null) match.updatedAt = hit.updatedAt;
          record(match);
        }
        if (hit.hasChildMatches) {
          const childPage = await index.searchConversations({
            mode: 'group-messages',
            query: input.query,
            scope: { kind: 'all' },
            lifecycle,
            role: 'any',
            rootSessionId: hit.root.sessionId,
            group: 'children',
            limit: 10,
          });
          coverages.push(childPage.coverage);
          for (const item of childPage.items) {
            if ('root' in item || item.target.kind !== 'session') continue;
            const childMatch: SessionSearchMatch = {
              sessionId: item.target.sessionId,
              title: item.source.title ?? 'Session',
              directory: item.target.directory,
              archived: hit.archived,
              snippet: item.snippet,
              role: item.role,
            };
            if (item.timestamp !== null) childMatch.updatedAt = item.timestamp;
            else if (hit.updatedAt !== null) childMatch.updatedAt = hit.updatedAt;
            record(childMatch);
          }
        }
      }
    };

    await collectLifecycle('active');
    if (input.includeArchived === true) await collectLifecycle('archived');
    const matches = [...byId.values()].sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0));
    const notice = coverageNoticeOf(coverages);
    return notice === undefined ? { matches } : { matches, coverageNotice: notice };
  };
}

export interface SessionManagementOpsDependencies {
  listSessions: () => Promise<SessionSummary[]>;
  getSessionEntry: (sessionId: string) => SubsessionsSessionEntry | undefined;
  isDeletionFrozen: (sessionId: string) => boolean;
  isSessionRemoved: (sessionId: string) => boolean;
  isDisabled?: (() => boolean) | undefined;
  ensureAttached: (sessionId: string, directory: string) => Promise<void>;
  readMessages: (input: {
    directory: string;
    sessionId: string;
    beforeEntryId?: string | undefined;
    limit?: number | undefined;
    maxBytes?: number | undefined;
    strictCursor?: boolean | undefined;
  }) => Promise<SubsessionFamilyTranscriptPage>;
  sendToSession: (sessionId: string, text: string, turnOrigin: 'user' | 'agent') => Promise<void>;
  searchSessions?: ((input: SessionSearchOptions) => Promise<SessionSearchResult>) | undefined;
  readSessionMetadata?: ((sessionId: string) => Promise<Record<string, WireJson>>) | undefined;
  buildFamilySnapshot: (callerSessionId: string) => Promise<LinkedRosterSnapshot | null>;
  isAutomatedTurn: (callerSessionId: string, isUserTurn?: boolean | null) => boolean;
  parentSentTurns: Map<string, string>;
}

export type ConfirmCrossSessionResult = 'approved' | 'declined' | 'unavailable';
export type ConfirmCrossSessionSend = (target: SubsessionFamilyTarget, message: string) => Promise<ConfirmCrossSessionResult>;

const normalizeDirFilter = (value: string): string => {
  const resolved = path.resolve(value.trim());
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
};

export function createSessionManagementOps(dependencies: SessionManagementOpsDependencies) {
  const isBtw = async (sessionId: string, summary?: SessionSummary): Promise<boolean> => {
    if (summary && isBtwKind(summary.metadata)) return true;
    if (dependencies.readSessionMetadata === undefined) return false;
    try {
      return isBtwKind(await dependencies.readSessionMetadata(sessionId));
    } catch {
      return false;
    }
  };

  const familyTargetOf = (
    member: LinkedRosterSnapshot['sessions'][number],
  ): SubsessionFamilyTarget => {
    const target: SubsessionFamilyTarget = {
      sessionId: member.sessionId,
      directory: member.directory,
      title: member.title,
      name: member.name,
      status: member.status,
      inFamily: true,
    };
    if (member.archived === true) target.archived = true;
    return target;
  };

  const summaryTargetOf = (summary: SessionSummary): SubsessionFamilyTarget => {
    const entry = dependencies.getSessionEntry(summary.sessionId);
    const target: SubsessionFamilyTarget = {
      sessionId: summary.sessionId,
      directory: summary.directory,
      title: entry?.session.sessionName?.trim() || summary.title || 'Session',
      name: summary.lineage?.name ?? summary.sessionId,
      status: sessionStatusOf(summary, entry),
      inFamily: false,
    };
    if (summary.archivedAt !== undefined) target.archived = true;
    return target;
  };

  const resolveTarget = async (
    callerSessionId: string,
    rawTarget: string,
  ): Promise<SubsessionFamilyTarget> => {
    const targetText = rawTarget.trim();
    if (targetText === 'self' || targetText === callerSessionId) {
      throw new PiHostError('INVALID_PARAMS', 'A session cannot target itself.');
    }
    const snapshot = await dependencies.buildFamilySnapshot(callerSessionId);
    if (targetText === 'parent') {
      const caller = dependencies.getSessionEntry(callerSessionId);
      const lineage = caller ? lineageOfManager(caller.session.sessionManager) : null;
      if (!lineage) throw new PiHostError('INVALID_PARAMS', 'This session has no parent session.');
      const member = snapshot?.sessions.find((candidate) => candidate.sessionId === lineage.parentSessionId);
      if (!member) throw new PiHostError('INVALID_PARAMS', 'The parent session is not in this family.');
      return familyTargetOf(member);
    }
    const familyMember = snapshot?.sessions.find((candidate) => candidate.sessionId === targetText)
      ?? snapshot?.sessions.find((candidate) => candidate.name === targetText)
      ?? snapshot?.sessions.find((candidate) => candidate.name === targetText.toLowerCase())
      ?? snapshot?.sessions.find((candidate) => candidate.title === targetText);
    if (familyMember) {
      if (familyMember.sessionId === callerSessionId) {
        throw new PiHostError('INVALID_PARAMS', 'A session cannot target itself.');
      }
      if (dependencies.isSessionRemoved(familyMember.sessionId)) {
        throw new PiHostError('SESSION_NOT_FOUND', `Session not found: ${targetText}`);
      }
      return familyTargetOf(familyMember);
    }
    const summaries = await dependencies.listSessions();
    const candidate = summaries.find((summary) => summary.sessionId === targetText);
    if (!candidate || dependencies.isSessionRemoved(candidate.sessionId) || await isBtw(candidate.sessionId, candidate)) {
      throw new PiHostError('SESSION_NOT_FOUND', `Session not found: ${targetText}`);
    }
    return summaryTargetOf(candidate);
  };

  const listSessionsText = async (
    callerSessionId: string,
    options?: SessionListOptions,
  ): Promise<string> => {
    const snapshot = await dependencies.buildFamilySnapshot(callerSessionId);
    if (options?.linked === true) {
      if (!snapshot) return 'No other linked sessions in this family.';
      const text = formatFamilyRoster(snapshot);
      return text.length > 0 ? text : 'No other linked sessions in this family.';
    }
    const summaries = await dependencies.listSessions();
    const familyById = new Map((snapshot?.sessions ?? []).map((member) => [member.sessionId, member]));
    const includeArchived = options?.includeArchived === true;
    const directoryFilter = isString(options?.directory) && options.directory.trim().length > 0
      ? normalizeDirFilter(options.directory)
      : undefined;
    const rawLimit = options?.limit;
    const limit = isNumber(rawLimit) && Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.max(1, Math.min(Math.floor(rawLimit), SESSION_LIST_MAX_LIMIT))
      : SESSION_LIST_DEFAULT_LIMIT;

    const sorted = [...summaries].sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0));
    const items: SessionListItem[] = [];
    for (const summary of sorted) {
      if (items.length >= limit) break;
      if (summary.sessionId === callerSessionId) continue;
      if (dependencies.isSessionRemoved(summary.sessionId)) continue;
      if (!includeArchived && summary.archivedAt !== undefined) continue;
      if (directoryFilter !== undefined && normalizeDirFilter(summary.directory) !== directoryFilter) continue;
      if (await isBtw(summary.sessionId, summary)) continue;
      const entry = dependencies.getSessionEntry(summary.sessionId);
      const familyMember = familyById.get(summary.sessionId);
      const item: SessionListItem = {
        sessionId: summary.sessionId,
        title: entry?.session.sessionName?.trim() || summary.title || 'Session',
        directory: summary.directory,
        status: familyMember?.status ?? sessionStatusOf(summary, entry),
        archived: summary.archivedAt !== undefined,
        inFamily: familyMember !== undefined,
      };
      if (familyMember?.name !== undefined) item.name = familyMember.name;
      if (summary.lineage?.parentSessionId !== undefined) item.parentSessionId = summary.lineage.parentSessionId;
      const branch = familyMember?.worktreeBranch ?? summary.lineage?.worktreeBranch;
      if (branch !== undefined) item.worktreeBranch = branch;
      if (isNumber(summary.updatedAt)) item.updatedAt = summary.updatedAt;
      items.push(item);
    }
    return formatSessionList(items);
  };

  const inspectSessionText = async (
    callerSessionId: string,
    rawTarget: string,
  ): Promise<string> => {
    const targetText = rawTarget.trim();
    const snapshot = await dependencies.buildFamilySnapshot(callerSessionId);
    const summaries = await dependencies.listSessions();
    let targetId: string | undefined;
    if (targetText === 'self' || targetText === callerSessionId) {
      targetId = callerSessionId;
    } else if (targetText === 'parent') {
      const caller = dependencies.getSessionEntry(callerSessionId);
      const lineage = caller ? lineageOfManager(caller.session.sessionManager) : null;
      if (!lineage) throw new PiHostError('INVALID_PARAMS', 'This session has no parent session.');
      targetId = lineage.parentSessionId;
    } else {
      const familyMember = snapshot?.sessions.find((candidate) => candidate.sessionId === targetText)
        ?? snapshot?.sessions.find((candidate) => candidate.name === targetText)
        ?? snapshot?.sessions.find((candidate) => candidate.name === targetText.toLowerCase())
        ?? snapshot?.sessions.find((candidate) => candidate.title === targetText);
      targetId = familyMember?.sessionId ?? targetText;
    }
    const summary = summaries.find((candidate) => candidate.sessionId === targetId);
    const entry = targetId ? dependencies.getSessionEntry(targetId) : undefined;
    if (!summary && !entry) {
      throw new PiHostError('SESSION_NOT_FOUND', `Session not found: ${targetText}`);
    }
    const resolvedId = summary?.sessionId ?? entry?.session.sessionId ?? targetText;
    const isSelf = resolvedId === callerSessionId;
    if (dependencies.isSessionRemoved(resolvedId) || (!isSelf && await isBtw(resolvedId, summary))) {
      throw new PiHostError('SESSION_NOT_FOUND', `Session not found: ${targetText}`);
    }
    const familyMember = snapshot?.sessions.find((candidate) => candidate.sessionId === resolvedId);
    const status = familyMember?.status ?? (summary ? sessionStatusOf(summary, entry) : entry?.session.isStreaming ? 'working' : 'idle');
    const lineage = entry ? lineageOfManager(entry.session.sessionManager) : summary?.lineage ?? null;
    const info: SessionInfoSnapshot = {
      sessionId: resolvedId,
      title: entry?.session.sessionName?.trim() || summary?.title || 'Session',
      directory: entry?.directory ?? summary?.directory ?? '',
      status,
      isSelf,
      inFamily: familyMember !== undefined,
      archived: summary?.archivedAt !== undefined,
      live: entry !== undefined && !entry.disposed,
      waitingOnUser: status === 'needs the user',
    };
    const name = familyMember?.name ?? lineage?.name;
    if (name !== undefined) info.name = name;
    if (lineage?.parentSessionId !== undefined) info.parentSessionId = lineage.parentSessionId;
    const branch = familyMember?.worktreeBranch ?? lineage?.worktreeBranch;
    if (branch !== undefined) info.worktreeBranch = branch;
    const model = entry?.session.model
      ? `${entry.session.model.provider}/${entry.session.model.id}`
      : summary?.model
        ? `${summary.model.provider}/${summary.model.id}`
        : undefined;
    if (model !== undefined) info.model = model;
    const thinking = entry?.session.thinkingLevel ?? summary?.thinkingLevel;
    if (thinking !== undefined) info.thinkingLevel = thinking;
    const messageCount = Array.isArray(entry?.session.messages) ? entry.session.messages.length : summary?.messageCount;
    if (isNumber(messageCount)) info.messageCount = messageCount;
    if (isNumber(summary?.updatedAt)) info.updatedAt = summary.updatedAt;
    const usage = familyMember?.contextUsage ?? readLiveContextUsage(entry, summary?.model?.contextWindow);
    if (usage !== undefined) info.contextUsage = usage;
    return formatSessionInfo(info);
  };

  const readTranscript = async (
    target: SubsessionFamilyTarget,
    options?: SubsessionReadOptions,
  ): Promise<SubsessionFamilyTranscriptPage> => {
    const rawLimit = options?.limit;
    const limit = isNumber(rawLimit) && Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.max(1, Math.min(Math.floor(rawLimit), SESSION_READ_MAX_LIMIT))
      : SESSION_READ_DEFAULT_LIMIT;
    const input: Parameters<SessionManagementOpsDependencies['readMessages']>[0] = {
      directory: target.directory,
      sessionId: target.sessionId,
      limit,
      strictCursor: true,
    };
    if (options?.beforeEntryId !== undefined) input.beforeEntryId = options.beforeEntryId;
    const result = await dependencies.readMessages(input);
    return {
      messages: result.messages,
      hasMore: result.hasMore,
      oldestEntryId: result.oldestEntryId,
    };
  };

  const searchSessionsText = async (
    callerSessionId: string,
    options: SessionSearchOptions,
  ): Promise<string> => {
    if (!dependencies.searchSessions) {
      throw new PiHostError('INVALID_PARAMS', 'Session search is unavailable.');
    }
    const query = options.query.trim();
    if (query.length < 2) {
      throw new PiHostError('INVALID_PARAMS', 'query must be at least 2 characters.');
    }
    const rawLimit = options.limit;
    const limit = isNumber(rawLimit) && Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.max(1, Math.min(Math.floor(rawLimit), SESSION_SEARCH_MAX_LIMIT))
      : SESSION_SEARCH_DEFAULT_LIMIT;
    const searchInput: SessionSearchOptions = {
      query,
      limit,
    };
    if (options.includeArchived === true) searchInput.includeArchived = true;
    const searchResult = await dependencies.searchSessions(searchInput);
    const filtered: SessionSearchMatch[] = [];
    for (const match of searchResult.matches) {
      if (filtered.length >= limit) break;
      if (match.sessionId === callerSessionId) continue;
      if (dependencies.isSessionRemoved(match.sessionId)) continue;
      if (await isBtw(match.sessionId)) continue;
      filtered.push(match);
    }
    return formatSessionSearchFrame(query, filtered, searchResult.coverageNotice);
  };

  const reverifyCrossSessionTarget = async (target: SubsessionFamilyTarget): Promise<void> => {
    if (dependencies.isDisabled?.() === true) {
      throw new PiHostError('INVALID_PARAMS', 'Session management tools are unavailable for this turn.');
    }
    if (dependencies.isDeletionFrozen(target.sessionId) || dependencies.isSessionRemoved(target.sessionId)) {
      throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${target.sessionId}`);
    }
    const summaries = await dependencies.listSessions();
    const latestSummary = summaries.find((candidate) => candidate.sessionId === target.sessionId);
    const latestEntry = dependencies.getSessionEntry(target.sessionId);
    if (!latestSummary && !latestEntry) {
      throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${target.sessionId}`);
    }
    if (latestSummary?.archivedAt !== undefined) {
      throw new PiHostError('SESSION_BUSY', `${target.name} is archived; restore it before messaging it.`);
    }
    const latestStatus = latestSummary
      ? sessionStatusOf(latestSummary, latestEntry)
      : latestEntry && (latestEntry.webUi.pending() !== null || latestEntry.toolResponses.hasPending())
        ? 'needs the user'
        : 'idle';
    if (latestStatus === 'needs the user') {
      throw new PiHostError('SESSION_BUSY', `${target.name} is waiting on the user; only the user can answer it.`);
    }
  };

  const sendMessage = async (
    callerSessionId: string,
    target: SubsessionFamilyTarget,
    message: string,
    turnKey?: string | null,
    confirmCrossSession?: ConfirmCrossSessionSend,
    isUserTurn?: boolean | null,
  ): Promise<void> => {
    if (target.status === 'needs the user') {
      throw new PiHostError('SESSION_BUSY', `${target.name} is waiting on the user; only the user can answer it.`);
    }
    if (target.archived === true) {
      throw new PiHostError('SESSION_BUSY', `${target.name} is archived; restore it before messaging it.`);
    }
    if (dependencies.isDeletionFrozen(target.sessionId) || dependencies.isSessionRemoved(target.sessionId)) {
      throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${target.sessionId}`);
    }
    const inFamily = target.inFamily !== false;
    if (!inFamily) {
      if (dependencies.isAutomatedTurn(callerSessionId, isUserTurn)) {
        throw new PiHostError('INVALID_PARAMS', 'Cannot message a session outside this family during an automated turn.');
      }
      if (!confirmCrossSession) {
        throw new PiHostError('INVALID_PARAMS', 'Messaging a session outside this family requires user confirmation.');
      }
      const decision = await confirmCrossSession(target, message);
      if (decision === 'unavailable') {
        throw new PiHostError(
          'INVALID_PARAMS',
          'Messaging a session outside this family requires user confirmation, which is unavailable in this context.',
        );
      }
      if (decision !== 'approved') {
        throw new PiHostError('INVALID_PARAMS', 'Message not sent: the user declined sending a message to that session.');
      }
      await reverifyCrossSessionTarget(target);
    }
    const caller = dependencies.getSessionEntry(callerSessionId);
    const lineage = caller ? lineageOfManager(caller.session.sessionManager) : null;
    const toParent = inFamily && lineage !== null && lineage.parentSessionId === target.sessionId;
    const runId = turnKey ?? caller?.runId ?? 'session-start';
    if (toParent && dependencies.parentSentTurns.get(callerSessionId) === runId) {
      throw new PiHostError('INVALID_PARAMS', 'This turn already sent one message to the parent session.');
    }
    await dependencies.ensureAttached(target.sessionId, target.directory);
    const callerRef = {
      title: caller?.session.sessionName?.trim() || 'Session',
      sessionId: callerSessionId,
      name: lineage?.name ?? 'session',
    };
    if (!inFamily) {
      await dependencies.sendToSession(target.sessionId, formatCrossSessionSendFrame(callerRef, message), 'agent');
      return;
    }
    if (toParent) {
      await dependencies.sendToSession(target.sessionId, formatSessionSendFrame(callerRef, message), 'agent');
      dependencies.parentSentTurns.set(callerSessionId, runId);
      return;
    }
    if (lineage !== null) {
      await dependencies.sendToSession(target.sessionId, formatSessionSiblingFrame(callerRef, message), 'agent');
      return;
    }
    await dependencies.sendToSession(target.sessionId, message, 'agent');
  };

  return {
    resolveTarget,
    listSessionsText,
    inspectSessionText,
    readTranscript,
    searchSessionsText,
    sendMessage,
  };
}
