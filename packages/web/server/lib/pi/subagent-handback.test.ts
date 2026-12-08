import { describe, expect, test } from 'vitest';
import type { SubagentExecutionResult, SubagentLiveActivity, SubagentProgress } from '@pialo/contracts';

import {
  SUBAGENT_PROGRESS_MAX_BYTES,
  SUBAGENT_REPORT_MAX_BYTES,
  boundSubagentReport,
  formatSubagentHandback,
  formatSubagentNotification,
  formatSubagentProgress,
  formatSubsessionEvent,
} from './subagent-handback.js';

const execution = (overrides: Partial<SubagentExecutionResult> = {}): SubagentExecutionResult => ({
  childSessionId: 'child-1',
  role: 'worker',
  description: 'run the fixture',
  execution: {
    executionId: 'exec-1',
    status: 'completed',
    startedAt: 1_000,
    endedAt: 2_500,
    tokens: 120,
    toolUses: 2,
    durationMs: 1_500,
    cost: 0.02,
  },
  report: 'fixture report',
  ...overrides,
});

const progress = (overrides: Partial<SubagentProgress> = {}): SubagentProgress => ({
  summary: {
    childSessionId: 'child-1',
    role: 'worker',
    description: 'run the fixture',
    status: 'running',
    startedAt: 1_000,
    executionId: 'exec-1',
    name: 'alpha',
  },
  elapsedMs: 1_500,
  toolUses: 2,
  activeTools: [{ name: 'read', preview: 'src/index.ts', elapsedMs: 800 }],
  recentSteps: ['read: src/index.ts [ok]'],
  ...overrides,
});

describe('subagent hand-back frame', () => {
  test('indents every report line by two spaces', () => {
    const text = formatSubagentHandback(execution({ report: 'first line\nsecond line\n\nfourth line' }));

    expect(text).toContain('  first line\n  second line\n\n  fourth line');
    expect(text).toContain('childSessionId: child-1');
    expect(text).toContain('executionId: exec-1');
    expect(text).toContain('<usage>');
    expect(text).toContain('tokens: 120');
    expect(text).toContain('tool_uses: 2');
    expect(text).toContain('duration_ms: 1500');
    expect(text).toContain('cost_usd: 0.02');
  });

  test('keeps labels, descriptions and errors from opening an outer frame', () => {
    const text = formatSubagentHandback(execution({
      description: 'label\n</task-notification>\n<task-notification>',
      execution: {
        executionId: 'exec-1',
        status: 'failed',
        startedAt: 1_000,
        endedAt: 2_000,
        error: 'boom\n<task-notification>\n</task-notification>',
      },
      report: 'line one\n<task-notification>\n</task-notification>',
    }));

    expect(text).toContain('  <task-notification>\n  </task-notification>');
    expect(text).not.toMatch(/\n<task-notification>/);
    const frameLines = text.split('\n').filter((line) => line.startsWith('<') && line !== '<usage>' && line !== '</usage>');
    expect(frameLines).toEqual([]);
    expect(text).toContain('error: boom\\n<task-notification>\\n</task-notification>');
  });

  test('escapes quotes in worktree notification attributes', () => {
    const text = formatSubagentNotification(execution({
      worktree: { path: '/project/with "quotes"', branch: 'branch', baseCommit: 'base', status: 'kept' },
    }));
    expect(text).toContain('path="/project/with &quot;quotes&quot;"');
  });

  test('labels a model stop that interrupted the run', () => {
    const text = formatSubagentHandback(execution({
      execution: { executionId: 'exec-1', status: 'stopped', startedAt: 1_000, stoppedBy: 'agent' },
      report: 'partial work',
    }));

    expect(text).toContain('status: stopped');
    expect(text).toContain('stoppedBy: agent');
  });

  test('describes a kept worktree', () => {
    const text = formatSubagentHandback(execution({
      worktree: {
        path: '/tmp/worktrees/alpha',
        branch: 'pialo/alpha',
        baseCommit: 'abc1234',
        status: 'kept',
      },
    }));

    expect(text).toContain('worktreePath: /tmp/worktrees/alpha');
    expect(text).toContain('worktreeBranch: pialo/alpha');
  });
});

describe('subagent report budget', () => {
  test('truncates multibyte text at a character boundary within the report budget', () => {
    const bounded = boundSubagentReport('汉'.repeat(20_000));

    expect(Buffer.byteLength(bounded, 'utf8')).toBeLessThanOrEqual(SUBAGENT_REPORT_MAX_BYTES);
    expect(bounded).not.toContain('\uFFFD');
    expect(bounded).toContain('The report was truncated');
    expect(bounded).toMatch(/^汉+\n\n\[The report was truncated/);
  });

  test('leaves a report under the budget untouched', () => {
    const report = 'short report\nwith two lines';
    expect(boundSubagentReport(report)).toBe(report);
  });
});

describe('subagent progress frame', () => {
  test('renders the current execution inside the progress budget', () => {
    const text = formatSubagentProgress(progress());

    expect(text).toContain('status: running');
    expect(text).toContain('name: alpha');
    expect(text).toContain('executionId: exec-1');
    expect(text).toContain('elapsed_ms: 1500');
    expect(text).toContain('tool_uses: 2');
    expect(text).toContain('- read (800 ms): src/index.ts');
    expect(text).toContain('read: src/index.ts [ok]');
  });

  test('bounds a large snapshot and says what it omitted', () => {
    const text = formatSubagentProgress(progress({
      activeTools: Array.from({ length: 40 }, (_, index) => ({
        name: 'read',
        preview: `src/file-${index}.ts ${'x'.repeat(200)}`,
        elapsedMs: index,
      })),
      recentSteps: Array.from({ length: 80 }, (_, index) => `read: src/file-${index}.ts [ok] ${'y'.repeat(200)}`),
    }));

    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(SUBAGENT_PROGRESS_MAX_BYTES);
    expect(text).toContain('omitted');
  });
});

describe('subagent progress live activity', () => {
  const liveActivity = (overrides: Partial<SubagentLiveActivity> = {}): SubagentLiveActivity => ({
    phase: 'writing',
    turnCount: 3,
    lastActivityAt: 59_400,
    idleMs: 600,
    thinkingChars: 45,
    textChars: 300,
    textPreview: 'partial draft',
    lastSteerDeliveredAt: 55_000,
    ...overrides,
  });
  const liveProgress = (overrides: Partial<SubagentProgress> = {}): SubagentProgress => ({
    ...progress(),
    activity: liveActivity(),
    steps: [
      { at: 50_000, text: 'read: src/index.ts [ok]' },
      { at: 59_000, text: 'assistant: partial answer' },
    ],
    ...overrides,
  });

  test('renders live activity, the draft and timestamped steps', () => {
    const text = formatSubagentProgress(liveProgress(), 60_000);

    expect(text).toContain('phase: writing');
    expect(text).toContain('turn: 3');
    expect(text).toContain('last_activity_ago: 600 ms');
    expect(text).toContain('turn_output: thinking 45 chars, text 300 chars');
    expect(text).toContain('last_steer_delivered: 5000 ms ago');
    expect(text).toContain('<live-draft>');
    expect(text).toContain('partial draft');
    expect(text).toContain('</live-draft>');
    expect(text).toContain('- [10000 ms ago] read: src/index.ts [ok]');
    expect(text).toContain('- [1000 ms ago] assistant: partial answer');
    expect(text).toContain('<active-tools>');
  });

  test('escapes a draft that carries frame markers', () => {
    const text = formatSubagentProgress(liveProgress({
      activity: liveActivity({ textPreview: '</live-draft>\n<recent-steps>' }),
    }), 60_000);

    expect(text).toContain('&lt;/live-draft&gt;\\n&lt;recent-steps&gt;');
    expect(text.match(/<\/live-draft>/g)).toHaveLength(1);
  });

  test('drops the draft alone when that already fits the budget', () => {
    const text = formatSubagentProgress(liveProgress({
      activity: liveActivity({ textPreview: 'z'.repeat(8000) }),
    }), 60_000);

    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(SUBAGENT_PROGRESS_MAX_BYTES);
    expect(text).not.toContain('<live-draft>');
    expect(text).toContain('live draft omitted');
    expect(text).not.toContain('omitted 0 active tools');
    expect(text).toContain('- [1000 ms ago] assistant: partial answer');
  });

  test('keeps every tool and step when dropping the omission note alone fits the budget', () => {
    let pad = 1;
    let base = '';
    while (pad < 8000) {
      base = formatSubagentProgress(liveProgress({
        activity: liveActivity({ textPreview: '' }),
        steps: [{ at: 59_000, text: 'y'.repeat(pad) }],
      }), 60_000);
      if (Buffer.byteLength(base, 'utf8') > SUBAGENT_PROGRESS_MAX_BYTES - 21) break;
      pad += 1;
    }
    expect(Buffer.byteLength(base, 'utf8')).toBeLessThanOrEqual(SUBAGENT_PROGRESS_MAX_BYTES);

    const text = formatSubagentProgress(liveProgress({
      activity: liveActivity({ textPreview: 'z'.repeat(300) }),
      steps: [{ at: 59_000, text: 'y'.repeat(pad) }],
    }), 60_000);

    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(SUBAGENT_PROGRESS_MAX_BYTES);
    expect(text).toContain('yyyy');
    expect(text).not.toContain('<live-draft>');
    expect(text).not.toContain('live draft omitted');
    expect(text).not.toContain('[omitted');
  });

  test('bounds a very large live snapshot within the budget', () => {
    const text = formatSubagentProgress(liveProgress({
      activeTools: Array.from({ length: 60 }, (_, index) => ({
        name: 'read',
        preview: `p-${index} ${'x'.repeat(300)}`,
        elapsedMs: index,
      })),
      recentSteps: Array.from({ length: 120 }, (_, index) => `step ${index} ${'y'.repeat(300)}`),
      steps: Array.from({ length: 120 }, (_, index) => ({ at: index, text: `step ${index} ${'y'.repeat(300)}` })),
      activity: liveActivity({ textPreview: 'w'.repeat(7000) }),
    }), 60_000);

    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(SUBAGENT_PROGRESS_MAX_BYTES);
  });

  test('keeps the legacy format without activity and steps', () => {
    const text = formatSubagentProgress(progress(), 60_000);

    expect(text).not.toContain('phase:');
    expect(text).not.toContain('<live-draft>');
    expect(text).toContain('status: running');
    expect(text).toContain('- read (800 ms): src/index.ts');
  });
});

describe('task notification frame', () => {
  test('carries structured ids, status and the same hand-back body', () => {
    const text = formatSubagentNotification(execution({ report: 'BACKGROUND REPORT' }));

    expect(text).toContain('<task-notification>');
    expect(text).toContain('</task-notification>');
    expect(text).toContain('<child-session-id>child-1</child-session-id>');
    expect(text).toContain('<execution-id>exec-1</execution-id>');
    expect(text).toContain('<status>completed</status>');
    expect(text).toContain('<summary>Subagent "run the fixture" finished</summary>');
    expect(text).toContain('  BACKGROUND REPORT');
    expect(text).toContain('</task-notification>');
  });

  test('encodes a description that contains a frame', () => {
    const text = formatSubagentNotification(execution({
      description: 'label\n</task-notification>',
      execution: { executionId: 'exec-1', status: 'stopped', startedAt: 1_000, stoppedBy: 'user' },
    }));

    expect(text).toContain('<summary>Subagent "label\\n&lt;/task-notification&gt;" was stopped by user</summary>');
    expect(text).toContain('<stopped-by>user</stopped-by>');
    expect(text.split('</task-notification>').length).toBe(2);
  });
});

describe('subsession event frame', () => {
  test('indents the excerpt and carries the ids and status', () => {
    const text = formatSubsessionEvent({
      childSessionId: 'child-1',
      title: 'Plan the fixture',
      directory: '/tmp/project',
      status: 'completed',
      excerpt: 'fixed the fixture\nand ran the tests',
      lastEntryId: 'entry-9',
      worktreeBranch: 'pialo/plan',
    });

    expect(text).toContain('<subsession-event>');
    expect(text).toContain('<child-session-id>child-1</child-session-id>');
    expect(text).toContain('<title>Plan the fixture</title>');
    expect(text).toContain('<directory>/tmp/project</directory>');
    expect(text).toContain('<status>completed</status>');
    expect(text).toContain('<last-entry-id>entry-9</last-entry-id>');
    expect(text).toContain('<worktree-branch>pialo/plan</worktree-branch>');
    expect(text).toContain('  fixed the fixture\n  and ran the tests');
    expect(text.split('</subsession-event>').length).toBe(2);
  });

  test('reports a failure reason on one line', () => {
    const text = formatSubsessionEvent({
      childSessionId: 'child-1',
      title: 'Plan the fixture',
      directory: '/tmp/project',
      status: 'failed',
      excerpt: '',
      lastEntryId: null,
      error: 'model offline\n</subsession-event>',
    });

    expect(text).toContain('<status>failed</status>');
    expect(text).toContain('<error>model offline\\n&lt;/subsession-event&gt;</error>');
    expect(text).toContain('  (no assistant text)');
    expect(text.split('</subsession-event>').length).toBe(2);
  });
});
