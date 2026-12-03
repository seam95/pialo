import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import { SessionManager } from '@earendil-works/pi-coding-agent';

import {
  assistantFirstTokenMsOf,
  createAssistantTimingTracker,
  observeAssistantTiming,
  readAssistantTimingEntry,
} from './assistant-timing.js';
import { projectSessionEvent } from './event-projection.js';
import { createImageStore } from './image-store.js';
import { displayTranscriptOf } from './session-disk.js';

const makeAssistant = (overrides: Partial<AssistantMessage> = {}): AssistantMessage => ({
  role: 'assistant',
  content: [],
  api: 'anthropic-messages',
  provider: 'anthropic',
  model: 'claude-sonnet-4',
  usage: {
    input: 10,
    output: 5,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 15,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
  stopReason: 'pending',
  timestamp: 1000,
  ...overrides,
});

describe('assistant-timing', () => {
  test('captures firstTokenMs across text, thinking, and toolcall updates and clamps to durationMs', () => {
    let clock = 1000;
    const tracker = createAssistantTimingTracker(() => clock);

    const pendingText = makeAssistant();
    tracker.onEvent({ type: 'message_start', message: pendingText });
    clock = 1350;
    tracker.onEvent({
      type: 'message_update',
      assistantMessageEvent: { type: 'text_start', contentIndex: 0, partial: pendingText },
      message: pendingText,
    });
    clock = 1800;
    tracker.onEvent({
      type: 'message_update',
      assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: 'hi', partial: pendingText },
      message: pendingText,
    });

    const finalText = makeAssistant({
      stopReason: 'stop',
      content: [{ type: 'text', text: 'hi' }],
      durationMs: 900,
    });
    tracker.onEvent({ type: 'message_end', message: finalText });
    expect(assistantFirstTokenMsOf(finalText)).toBe(350);

    const pendingTool = makeAssistant({ timestamp: 2000 });
    clock = 2000;
    tracker.onEvent({ type: 'message_start', message: pendingTool });
    clock = 2420;
    tracker.onEvent({
      type: 'message_update',
      assistantMessageEvent: { type: 'toolcall_start', contentIndex: 0, partial: pendingTool },
      message: pendingTool,
    });

    const finalTool = makeAssistant({
      timestamp: 2000,
      stopReason: 'toolUse',
      content: [{ type: 'toolCall', id: 'c1', name: 'bash', arguments: { command: 'ls' } }],
      durationMs: 300,
    });
    tracker.onEvent({ type: 'message_end', message: finalTool });
    expect(assistantFirstTokenMsOf(finalTool)).toBe(300);

    const staticDone = makeAssistant({
      timestamp: 3000,
      stopReason: 'stop',
      content: [{ type: 'text', text: 'instant' }],
      durationMs: 100,
    });
    tracker.onEvent({ type: 'message_start', message: staticDone });
    tracker.onEvent({ type: 'message_end', message: staticDone });
    expect(assistantFirstTokenMsOf(staticDone)).toBeUndefined();
  });

  test('attaches firstTokenMs on live events, persists custom entry before message, and restores in displayTranscriptOf', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-assistant-timing-'));
    try {
      const manager = SessionManager.create(dir, dir);
      observeAssistantTiming(manager);

      let clock = 5000;
      const tracker = createAssistantTimingTracker(() => clock);
      const partial = makeAssistant({ timestamp: 5000 });
      tracker.onEvent({ type: 'message_start', message: partial });
      clock = 5275;
      tracker.onEvent({
        type: 'message_update',
        assistantMessageEvent: { type: 'thinking_start', contentIndex: 0, partial },
        message: partial,
      });

      const finalMsg = makeAssistant({
        timestamp: 5000,
        stopReason: 'toolUse',
        content: [{ type: 'toolCall', id: 'c1', name: 'read', arguments: { path: 'a.ts' } }],
        durationMs: 700,
      });
      tracker.onEvent({ type: 'message_end', message: finalMsg });

      const images = createImageStore();
      const liveEnd = projectSessionEvent({ type: 'message_end', message: finalMsg }, null, 'ses_1', images);
      const liveTurnEnd = projectSessionEvent(
        { type: 'turn_end', message: finalMsg, toolResults: [] },
        null,
        'ses_1',
        images,
      );
      expect(liveEnd).toMatchObject({ type: 'message_end', message: { firstTokenMs: 275 } });
      expect(liveTurnEnd).toMatchObject({ type: 'turn_end', message: { firstTokenMs: 275 } });

      manager.appendMessage(finalMsg);
      const transcript = displayTranscriptOf(manager);
      expect(transcript).toHaveLength(1);
      expect(transcript[0]).toMatchObject({ role: 'assistant', firstTokenMs: 275 });

      const mismatched = readAssistantTimingEntry(manager.getEntries()[0], 9999);
      expect(mismatched).toBeUndefined();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
