import { describe, expect, test } from 'vitest';

import type { TranscriptMessage } from '@pialo/contracts';

import {
  formatSessionInfo,
  formatSubsessionTranscriptExcerpt,
  SESSION_READ_MAX_BYTES,
  type SessionInfoSnapshot,
} from './subsession-handback.js';

const asTranscript = (messages: readonly object[]): TranscriptMessage[] => (
  // SAFETY: the handback renderer reads loose stored Pi transcript shapes; tests assemble minimal entries.
  messages as TranscriptMessage[]
);

describe('session handback transcript rendering', () => {
  test('renders redacted toolCall preview and a truncated toolResult summary within the page budget', () => {
    const longOutput = Array.from({ length: 200 }, (_, index) => `line ${index}: ${'x'.repeat(80)}`).join('\n');
    const messages = asTranscript([
      { role: 'user', content: 'run the migration against staging', timestamp: 1, entryId: 'e1' },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Running the migration now.' },
          {
            type: 'toolCall',
            id: 'call-1',
            name: 'bash',
            arguments: { command: 'bun run migrate --token=sk-live-abcdef0123456789 --password=hunter2 --db main --verbose' },
          },
        ],
        timestamp: 2,
        entryId: 'e2',
      },
      {
        role: 'toolResult',
        toolCallId: 'call-1',
        toolName: 'bash',
        content: [{ type: 'text', text: `${longOutput}\npassword: "super-secret-value"` }],
        isError: false,
        timestamp: 3,
        entryId: 'e3',
      },
    ]);
    const text = formatSubsessionTranscriptExcerpt(messages);
    expect(text).toContain('(called bash: {"command":"bun run migrate --token=[REDACTED] --password=[REDACTED]');
    expect(text).not.toContain('sk-live');
    expect(text).toContain('toolResult (bash): ok (201 lines) tail: ');
    expect(text).toContain('password: [REDACTED]');
    expect(text).not.toContain('super-secret-value');
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(SESSION_READ_MAX_BYTES);
  });

  test('redacts a sensitive value that straddles the 240-character tail boundary', () => {
    const output = 'x'.repeat(225) + 'password=hunter2';
    const messages = asTranscript([
      {
        role: 'toolResult',
        toolCallId: 'call-3',
        toolName: 'bash',
        content: [{ type: 'text', text: output }],
        isError: false,
        timestamp: 7,
        entryId: 'e7',
      },
    ]);
    const text = formatSubsessionTranscriptExcerpt(messages);
    expect(text).not.toContain('hunter2');
    expect(text).toContain('password=[REDACTED]');
  });

  test('marks errored tool results and keeps the tail within 240 characters', () => {
    const messages = asTranscript([
      {
        role: 'assistant',
        content: [{ type: 'toolCall', id: 'call-2', name: 'bash', arguments: { command: 'exit 1' } }],
        timestamp: 5,
        entryId: 'e5',
      },
      {
        role: 'toolResult',
        toolCallId: 'call-2',
        toolName: 'bash',
        content: [{ type: 'text', text: `failure\n${'y'.repeat(400)}` }],
        isError: true,
        timestamp: 6,
        entryId: 'e6',
      },
    ]);
    const text = formatSubsessionTranscriptExcerpt(messages);
    expect(text).toContain('toolResult (bash): error (2 lines) tail: ');
    const tailLine = text.split('\n').find((line) => line.includes('toolResult (bash): error')) ?? '';
    expect(tailLine.length).toBeLessThanOrEqual(320);
  });
});

describe('session info runtime fields', () => {
  const NOW = 1_700_000_000_000;
  const base: SessionInfoSnapshot = {
    sessionId: 'child-1',
    title: 'Child',
    directory: '/tmp/proj',
    status: 'working',
    isSelf: false,
    inFamily: true,
    archived: false,
    live: true,
    waitingOnUser: false,
  };

  test('renders ownership, elapsed and silence, active tools, background commands and subagents', () => {
    const text = formatSessionInfo({
      ...base,
      ownership: 'managed',
      turnStartedAt: NOW - 34 * 60_000,
      lastActivityAt: NOW - 16 * 60_000,
      activeTools: [{ name: 'bash', preview: 'bun run serve', startedAt: NOW - 12 * 60_000 }],
      backgroundCommands: ['bun run dev (10m)'],
      runningSubagents: ['explorer'],
    }, NOW);
    expect(text).toContain('ownership: managed');
    expect(text).toContain('turnStartedAt: working 34m');
    expect(text).toContain('silentFor: 16m');
    expect(text).toContain('activeTools: bash "bun run serve" (12m 0s so far)');
    expect(text).toContain('backgroundCommands (1): bun run dev (10m)');
    expect(text).toContain('runningSubagents: explorer');
  });

  test('omits runtime lines when the snapshot carries no live activity', () => {
    const text = formatSessionInfo({ ...base, ownership: 'collaborative' }, NOW);
    expect(text).toContain('ownership: collaborative');
    expect(text).not.toContain('turnStartedAt');
    expect(text).not.toContain('silentFor');
    expect(text).not.toContain('activeTools');
    expect(text).not.toContain('backgroundCommands');
    expect(text).not.toContain('runningSubagents');
  });

  test('caps the active tool list at five with a remainder note', () => {
    const tools = Array.from({ length: 7 }, (_, index) => ({
      name: `tool${index}`,
      preview: `run ${index}`,
      startedAt: NOW - 60_000,
    }));
    const text = formatSessionInfo({ ...base, activeTools: tools }, NOW);
    expect(text).toContain('+2 more');
  });
});
