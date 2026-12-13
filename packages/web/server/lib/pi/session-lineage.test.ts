import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { SessionManager } from '@earendil-works/pi-coding-agent';
import type { SessionLineageChangedPush } from '@pialo/contracts';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import {
  appendDetachedSessionLineage,
  appendSessionLineage,
  hasAnySessionLineageHistory,
  parseSessionLineageRecordLine,
  readSessionLineage,
} from './session-lineage.js';
import { discoverSessions, discoverSessionsThrottled } from './session-scan.js';
import { createSubsessionDetacher, formatParentDeletedNote } from './subsessions-host.js';

let root = '';
const originalAgentDir = process.env.PI_CODING_AGENT_DIR;

const createManager = (id: string, directory: string): SessionManager => {
  const manager = SessionManager.create(directory, undefined, { id });
  manager.appendMessage({ role: 'user', content: 'Start the task', timestamp: Date.now() });
  appendSessionLineage(manager, { kind: 'subsession', parentSessionId: 'parent-1' });
  return manager;
};

const newDirectory = (name: string): string => {
  const directory = path.join(root, name);
  fs.mkdirSync(directory, { recursive: true });
  return fs.realpathSync(directory);
};

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tr-lineage-')));
  process.env.PI_CODING_AGENT_DIR = path.join(root, 'agent');
  fs.mkdirSync(process.env.PI_CODING_AGENT_DIR, { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
});

const lineageLine = (data: { sourceSubagentId?: string; parentSessionId?: string }): string => JSON.stringify({
  type: 'custom',
  customType: 'pialo:session-lineage',
  data: { version: 1, kind: 'subsession', parentSessionId: 'parent-1', ...data },
});

describe('session lineage records', () => {
  test('keeps the parent of a subsession whose tool call id carries provider separators', () => {
    const record = parseSessionLineageRecordLine(lineageLine({
      sourceSubagentId: 'call_f1ce0f94d60544daa2d11cf0|fc_cd60b579fce24da1a16f64cb03f00842',
    }));

    expect(record?.kind).toBe('subsession');
    expect(record?.kind === 'subsession' ? record.lineage.parentSessionId : null).toBe('parent-1');
  });

  test('drops a record whose parent id is not a plain session id', () => {
    expect(parseSessionLineageRecordLine(lineageLine({ parentSessionId: '../../escape' }))).toBeNull();
  });
});

describe('session lineage detachment', () => {
  test('appendSessionDetached clears readSessionLineage and cold session-scan lineage while preserving hasAnySessionLineageHistory', async () => {
    const manager = createManager('ses_lineage', newDirectory('repo'));

    expect(readSessionLineage(manager.getEntries())?.parentSessionId).toBe('parent-1');
    expect((await discoverSessions()).find((session) => session.id === 'ses_lineage')?.lineage?.parentSessionId).toBe('parent-1');

    appendDetachedSessionLineage(manager, { reason: 'parent_deleted', parentSessionId: 'parent-1' });

    expect(readSessionLineage(manager.getEntries())).toBeNull();
    expect(hasAnySessionLineageHistory(manager)).toBe(true);
    const scanned = (await discoverSessions()).find((session) => session.id === 'ses_lineage');
    expect(scanned?.lineage).toBeUndefined();
    const reopened = SessionManager.open(scanned?.path ?? '');
    expect(readSessionLineage(reopened.getEntries())).toBeNull();
    expect(hasAnySessionLineageHistory(reopened)).toBe(true);
  });

  test('detachSubsession handles both live and cold subsessions across directories, sends parent-deleted notice, and publishes session.lineageChanged', async () => {
    const liveDirectory = newDirectory('live');
    const coldDirectory = newDirectory('cold');
    const archivedDirectory = newDirectory('archived');
    const live = createManager('ses_live', liveDirectory);
    createManager('ses_cold', coldDirectory);
    createManager('ses_archived', archivedDirectory);

    const published: SessionLineageChangedPush[] = [];
    const notices: Array<{
      sessionId: string;
      content: string;
      options?: { customType?: string; persistWhenIdle?: boolean } | undefined;
    }> = [];
    const detachedIds: string[] = [];
    const detach = createSubsessionDetacher({
      // SAFETY: the detacher only reads the session manager of a live entry.
      getSessionEntry: (sessionId) => (sessionId === 'ses_live'
        ? { session: { sessionManager: live }, disposed: false } as never
        : undefined),
      isArchived: async (sessionId) => sessionId === 'ses_archived',
      sendHostNote: async (sessionId, content, options) => { notices.push({ sessionId, content, options }); },
      publishLineageChanged: (payload) => { published.push(payload); },
      onDetached: (sessionId) => { detachedIds.push(sessionId); },
    });

    // Warm the throttled discovery cache before detaching the cold session.
    expect((await discoverSessionsThrottled()).find((session) => session.id === 'ses_cold')?.lineage?.parentSessionId).toBe('parent-1');

    await detach({ sessionId: 'ses_live', directory: liveDirectory, reason: 'parent_deleted', parentTitle: 'Parent one' });
    await detach({ sessionId: 'ses_cold', directory: coldDirectory, reason: 'parent_deleted', parentTitle: 'Parent two' });
    await detach({ sessionId: 'ses_archived', directory: archivedDirectory, reason: 'parent_deleted', parentTitle: 'Parent three' });

    expect(readSessionLineage(live.getEntries())).toBeNull();
    expect(hasAnySessionLineageHistory(live)).toBe(true);
    const cold = (await discoverSessionsThrottled()).find((session) => session.id === 'ses_cold');
    expect(cold?.lineage).toBeUndefined();
    const coldReopened = SessionManager.open(cold?.path ?? '');
    expect(readSessionLineage(coldReopened.getEntries())).toBeNull();
    expect(published.map((payload) => payload.sessionId)).toEqual(['ses_live', 'ses_cold', 'ses_archived']);
    expect(published.every((payload) => payload.lineage === null)).toBe(true);
    expect(published[1]?.directory).toBe(coldDirectory);
    expect(notices.map((notice) => notice.sessionId)).toEqual(['ses_live']);
    expect(notices[0]?.content).toContain(formatParentDeletedNote('Parent one'));
    expect(notices[0]?.options).toEqual({ customType: 'subsession-parent-deleted', persistWhenIdle: true });
    const coldNotice = coldReopened.getEntries()
      .flatMap((entry) => (entry.type === 'custom_message' ? [entry] : []))
      .some((entry) => String(entry.content).includes(formatParentDeletedNote('Parent two')));
    expect(coldNotice).toBe(true);
    expect(detachedIds).toEqual(['ses_live', 'ses_cold', 'ses_archived']);
  });

  test('detachSubsession is a no-op for a session that is already detached', async () => {
    const directory = newDirectory('repo');
    const manager = createManager('ses_detached', directory);
    appendDetachedSessionLineage(manager, { reason: 'parent_deleted', parentSessionId: 'parent-1' });

    const published: SessionLineageChangedPush[] = [];
    const detach = createSubsessionDetacher({
      // SAFETY: the detacher only reads the session manager of a live entry.
      getSessionEntry: (sessionId) => (sessionId === 'ses_detached'
        ? { session: { sessionManager: manager }, disposed: false } as never
        : undefined),
      isArchived: async () => false,
      sendHostNote: async () => {},
      publishLineageChanged: (payload) => { published.push(payload); },
    });

    await detach({ sessionId: 'ses_detached', directory, reason: 'parent_deleted', parentTitle: 'Parent' });

    expect(published).toHaveLength(0);
  });

  test('hasAnySessionLineageHistory ignores unrelated custom entries and rolled-back handovers, while keeping real subsession history', () => {
    const directory = newDirectory('lead-history');
    const topLevel = SessionManager.create(directory, undefined, { id: 'ses_top_custom' });
    topLevel.appendMessage({ role: 'user', content: 'Hello', timestamp: Date.now() });
    topLevel.appendCustomEntry('pialo:assistant-timing', { timestamp: Date.now(), firstTokenMs: 120 });
    topLevel.appendCustomEntry('pialo-lead-tools', { suppressed: ['lead_brief', 'lead_digest'] });
    expect(hasAnySessionLineageHistory(topLevel)).toBe(false);

    appendSessionLineage(topLevel, { kind: 'subsession', parentSessionId: 'lead-1', ownership: 'managed', depth: 1 });
    expect(hasAnySessionLineageHistory(topLevel)).toBe(true);
    appendDetachedSessionLineage(topLevel, { reason: 'handover_rollback' });
    expect(readSessionLineage(topLevel.getEntries())).toBeNull();
    expect(hasAnySessionLineageHistory(topLevel)).toBe(false);

    appendSessionLineage(topLevel, { kind: 'subsession', parentSessionId: 'lead-1', ownership: 'managed', depth: 1 });
    expect(hasAnySessionLineageHistory(topLevel)).toBe(true);

    const takenOver = createManager('ses_taken_over', directory);
    appendDetachedSessionLineage(takenOver, { reason: 'user_takeover', parentSessionId: 'parent-1' });
    appendDetachedSessionLineage(takenOver, { reason: 'handover_rollback' });
    expect(hasAnySessionLineageHistory(takenOver)).toBe(true);
  });
});
