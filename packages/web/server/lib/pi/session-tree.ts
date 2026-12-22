import path from 'node:path';

import { z } from 'zod';

import { SessionManager, type SessionEntry, type SessionBeforeTreeEvent } from '@earendil-works/pi-coding-agent';
import {
  resolveForkTitle,
  type SessionSummary,
  type WireJson,
  type WireSessionTreeNode,
  type WireSlashCommand,
} from '@pialo/contracts';

import { isRecord, isString } from '../shared/object-guards.js';
import { PiHostError } from './errors.js';
import { appendDetachedSessionLineage, lineageOfManager } from './session-lineage.js';
import { PLAN_FORK_RESET_ENTRY_TYPE, derivePlanBranchState } from './plan-mode/state.js';
import { appendSubsessionForkBoundary, cloneForkVisualizations } from './session-fork-snapshot.js';
import type { VisualizationForkPort } from '../visualize/store.js';
import { invalidateSessionDiscoveryCache } from './session-scan.js';
import type { PiSessionManager } from './session-manager.js';
import type { ProjectTrustRuntime } from './project-trust.js';
import { danglingToolCallsInTail } from './session-repair.js';
import { admittedSkills } from './skills-governance.js';
import { loadStaticPrompts } from './static-prompts.js';

interface MessageView {
  role?: string;
  content?: WireJson;
  summary?: string;
  timestamp?: number;
}

function viewOf(entry: SessionEntry): MessageView | null {
  if (entry.type !== 'message') return null;
  // SAFETY: AgentMessage variants are JSON objects; the view reads the fields it guards.
  return entry.message as MessageView;
}

function previewOf(entry: SessionEntry): string | undefined {
  const view = viewOf(entry);
  if (!view) return undefined;
  if (Array.isArray(view.content)) {
    const text = view.content
      .filter((block) => isRecord(block) && block.type === 'text' && isString(block.text))
      .map((block) => (isRecord(block) ? String(block.text) : ''))
      .join(' ')
      .trim();
    if (text.length > 0) return text.slice(0, 180);
  }
  if (isString(view.summary)) return view.summary.slice(0, 180);
  return undefined;
}

function roleOf(entry: SessionEntry): string | undefined {
  return viewOf(entry)?.role;
}

function timestampOf(entry: SessionEntry): number | undefined {
  const messageStamp = z.number().safeParse(viewOf(entry)?.timestamp);
  if (messageStamp.success) return messageStamp.data;
  if (!isRecord(entry)) return undefined;
  const entryStamp = z.number().safeParse(entry.timestamp);
  return entryStamp.success ? entryStamp.data : undefined;
}

export interface SessionTreeDependencies {
  clearInheritedLeadMetadata?: ((sessionId: string, directory: string) => Promise<void>) | undefined;
  sessionManager: PiSessionManager;
  trust: ProjectTrustRuntime;
  agentDir: string;
  validateDirectory: (candidate: string) => Promise<string>;
  publishCreated: (summary: SessionSummary) => void;
  visualizations: VisualizationForkPort;
}

export interface SessionForkOptions {
  directory?: string;
  title?: string;
}

export interface SessionTreeRuntime {
  getTree: (sessionId: string, directory?: string) => Promise<{ tree: WireSessionTreeNode[]; leafId: string | null; safeForkEntryId: string | null }>;
  navigateTree: (
    sessionId: string,
    targetId: string,
    options?: { summarize?: boolean; customInstructions?: string; expectedLeafId?: string | null },
  ) => Promise<{ cancelled: boolean; editorText?: string }>;
  fork: (
    sessionId: string,
    entryId: string,
    options?: SessionForkOptions,
  ) => Promise<{ session: SessionSummary; cancelled?: false } | { session: null; cancelled: true }>;
  getCommands: (directory: string, sessionId?: string) => Promise<{ commands: WireSlashCommand[] }>;
}

export function createSessionTreeRuntime(dependencies: SessionTreeDependencies): SessionTreeRuntime {
  const entryOf = async (sessionId: string, directory?: string) => {
    const live = dependencies.sessionManager.sessionEntry(sessionId);
    if (live) return live;
    if (directory === undefined) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
    await dependencies.sessionManager.ensureAttached(sessionId, await dependencies.validateDirectory(directory));
    return dependencies.sessionManager.sessionEntry(sessionId)
      ?? (() => {
        throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
      })();
  };

  return {
    getTree: async (sessionId, directory) => {
      const entry = await entryOf(sessionId, directory);
      const manager = entry.session.sessionManager;
      const leafId = manager.getLeafId();
      let safeForkEntryId = leafId;
      while (safeForkEntryId !== null) {
        const branch = manager.getBranch(safeForkEntryId);
        const messages = branch.flatMap((item) => item.type === 'message' ? [item.message] : []);
        if (danglingToolCallsInTail(messages).length === 0) break;
        const assistant = branch.findLast((item) => item.type === 'message' && item.message.role === 'assistant');
        safeForkEntryId = assistant?.parentId ?? null;
      }
      const tree: WireSessionTreeNode[] = [];
      const walk = (node: ReturnType<typeof manager.getTree>[number], parentId: string | null): void => {
        const projected: WireSessionTreeNode = {
          id: node.entry.id,
          parentId,
          entryType: node.entry.type,
          isLeaf: node.children.length === 0,
        };
        const role = roleOf(node.entry);
        if (role !== undefined) projected.role = role;
        const preview = previewOf(node.entry);
        if (preview !== undefined) projected.preview = preview;
        const timestamp = timestampOf(node.entry);
        if (timestamp !== undefined) projected.timestamp = timestamp;
        if (node.label !== undefined) projected.label = node.label;
        tree.push(projected);
        for (const child of node.children) walk(child, node.entry.id);
      };
      for (const root of manager.getTree()) walk(root, null);
      return { tree, leafId, safeForkEntryId };
    },
    navigateTree: async (sessionId, targetId, navigateOptions = {}) => {
      const entry = dependencies.sessionManager.sessionEntry(sessionId) ?? await dependencies.sessionManager.ensureAttachedById(sessionId);
      if (entry.session.isStreaming || entry.session.pendingMessageCount > 0 || entry.manualCompactionInProgress || entry.piCompactionInProgress || entry.treeNavigationInProgress || (entry.inputAdmissions ?? 0) > 0) {
        throw new PiHostError('SESSION_BUSY', 'A running or compacting session cannot navigate the tree');
      }
      const options: NonNullable<Parameters<typeof entry.session.navigateTree>[1]> = {
        summarize: navigateOptions.summarize === true,
      };
      if (navigateOptions.customInstructions !== undefined) {
        options.customInstructions = navigateOptions.customInstructions;
      }
      const manager = entry.session.sessionManager;
      if (navigateOptions.expectedLeafId !== undefined && manager.getLeafId() !== navigateOptions.expectedLeafId) {
        throw new PiHostError('SESSION_CONFLICT', 'The session branch changed before navigation');
      }
      const target = manager.getEntry(targetId);
      const currentUser = manager.getLeafId() === targetId && target?.type === 'message' && target.message.role === 'user';
      entry.treeNavigationInProgress = true;
      let result: Awaited<ReturnType<typeof entry.session.navigateTree>>;
      try {
        if (currentUser) {
          const preparation: SessionBeforeTreeEvent['preparation'] = {
            targetId, oldLeafId: targetId, commonAncestorId: targetId,
            entriesToSummarize: [], userWantsSummary: options.summarize ?? false,
          };
          if (options.customInstructions !== undefined) preparation.customInstructions = options.customInstructions;
          const before = await entry.session.extensionRunner.emit({
            type: 'session_before_tree',
            preparation,
            signal: new AbortController().signal,
          });
          if (before?.cancel) return { cancelled: true };
          if (target.parentId === null) manager.resetLeaf();
          else manager.branch(target.parentId);
          entry.session.refreshContext();
          await entry.session.extensionRunner.emit({ type: 'session_tree', newLeafId: target.parentId, oldLeafId: targetId });
          const content = viewOf(target)?.content;
          const editorText = isString(content) ? content : Array.isArray(content)
            ? content.flatMap((part) => isRecord(part) && part.type === 'text' && isString(part.text) ? [part.text] : []).join('')
            : '';
          result = { cancelled: false, editorText };
        } else {
          result = await entry.session.navigateTree(targetId, options);
        }
      } finally {
        entry.treeNavigationInProgress = false;
      }
      dependencies.sessionManager.refreshState(sessionId);
      if (result.editorText !== undefined) {
        return { cancelled: result.cancelled, editorText: result.editorText };
      }
      return { cancelled: result.cancelled };
    },
    fork: async (sessionId, entryId, forkOptions = {}) => {
      const entry = await entryOf(sessionId, forkOptions.directory);
      const sourceFile = entry.session.sessionManager.getSessionFile();
      if (sourceFile === undefined) throw new PiHostError('INVALID_PARAMS', 'The session is not persisted');
      const source = SessionManager.open(sourceFile);
      if (!source.getEntry(entryId)) throw new PiHostError('INVALID_PARAMS', 'The session entry cannot be forked');
      const branch = source.getBranch(entryId);
      const branchMessages = branch
        .flatMap((branchEntry) => (branchEntry.type === 'message' ? [branchEntry.message] : []));
      if (danglingToolCallsInTail(branchMessages).length > 0) {
        throw new PiHostError('INVALID_PARAMS', 'The fork point ends in an unanswered tool call');
      }
      const beforeFork = await entry.session.extensionRunner.emit({ type: 'session_before_fork', entryId, position: 'at' });
      if (beforeFork?.cancel) return { session: null, cancelled: true };
      const resolvedTitle = resolveForkTitle(forkOptions.title, source.getSessionName());
      const filePath = source.createBranchedSession(entryId);
      if (filePath === undefined) throw new PiHostError('INVALID_PARAMS', 'The session entry cannot be forked');
      const baseName = path.basename(filePath, '.jsonl');
      const newSessionId = baseName.includes('_') ? baseName.slice(baseName.lastIndexOf('_') + 1) : baseName;
      await cloneForkVisualizations(
        dependencies.visualizations,
        sessionId,
        newSessionId,
        new Map(branch.map((branchEntry) => [branchEntry.id, branchEntry.id])),
      );
      const forkedManager = SessionManager.open(filePath);
      appendSubsessionForkBoundary(forkedManager);
      const inheritedPlan = derivePlanBranchState(forkedManager.getBranch());
      if (inheritedPlan.status !== 'off' || inheritedPlan.branchEntryId !== null || inheritedPlan.suppressedTools.length > 0) {
        forkedManager.appendCustomEntry(PLAN_FORK_RESET_ENTRY_TYPE, { reset: true });
      }
      const inherited = lineageOfManager(forkedManager);
      if (inherited) {
        appendDetachedSessionLineage(forkedManager, {
          reason: 'user_fork',
          parentSessionId: inherited.parentSessionId,
        });
      }
      invalidateSessionDiscoveryCache();
      await dependencies.clearInheritedLeadMetadata?.(newSessionId, entry.directory);
      await dependencies.sessionManager.ensureAttached(newSessionId, entry.directory);
      const forkedEntry = dependencies.sessionManager.sessionEntry(newSessionId);
      if (resolvedTitle !== undefined) {
        if (!forkedEntry) throw new PiHostError('SESSION_NOT_FOUND', `The forked session could not be opened: ${newSessionId}`);
        forkedEntry.session.sessionManager.appendSessionInfo(resolvedTitle);
      }
      const listed = await dependencies.sessionManager.list({ directory: entry.directory });
      const summary = listed.sessions.find((candidate) => candidate.sessionId === newSessionId);
      if (!summary) throw new PiHostError('SESSION_NOT_FOUND', `The forked session could not be opened: ${newSessionId}`);
      dependencies.publishCreated(summary);
      return { session: summary };
    },
    getCommands: async (directory, sessionId) => {
      const live = sessionId === undefined ? undefined : dependencies.sessionManager.sessionEntry(sessionId);
      const commands: WireSlashCommand[] = [];
      const seen = new Set<string>();
      const add = (command: WireSlashCommand): void => {
        if (seen.has(command.name)) return;
        seen.add(command.name);
        commands.push(command);
      };
      add({ name: 'compact', description: 'Compact the conversation', source: 'builtin' });
      add({ name: 'tree', description: 'Switch to another point in the session tree', source: 'builtin' });
      if (live) {
        for (const command of live.session.extensionRunner.getRegisteredCommands()) {
          const entry: WireSlashCommand = { name: command.name, source: 'extension' };
          if (command.description !== undefined) entry.description = command.description;
          add(entry);
        }
        for (const template of live.session.promptTemplates) {
          const entry: WireSlashCommand = {
            name: template.name,
            description: template.description,
            source: 'prompt',
          };
          if (template.argumentHint !== undefined) entry.argumentHint = template.argumentHint;
          add(entry);
        }
      } else {
        const templates = await loadStaticPrompts(
          directory,
          dependencies.agentDir,
          dependencies.trust.isPiResourceTrusted(directory),
        );
        for (const template of templates) {
          const entry: WireSlashCommand = {
            name: template.name,
            description: template.description,
            source: 'prompt',
          };
          if (template.argumentHint !== undefined) entry.argumentHint = template.argumentHint;
          add(entry);
        }
      }
      for (const entry of admittedSkills({ cwd: directory, agentDir: dependencies.agentDir, trust: dependencies.trust })) {
        add({
          name: `skill:${entry.skill.name}`,
          description: entry.skill.description,
          source: 'skill',
        });
      }
      commands.sort((left, right) => left.name.localeCompare(right.name));
      return { commands };
    },
  };
}
