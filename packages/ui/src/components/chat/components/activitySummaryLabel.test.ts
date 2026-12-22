import { describe, expect, test } from 'bun:test';

import { formatTemplate, type I18nParams } from '@/lib/i18n/format';
import { dict, type I18nKey } from '@/lib/i18n/messages/en';
import type { LiveActivitySummary } from '../lib/turns/liveActivitySummary';
import { formatLiveActivityLabels, resolveActivityGroupIcon } from './activitySummaryLabel';

const t = (key: I18nKey, params?: I18nParams): string => formatTemplate(dict[key], params);

const summary = (overrides: Partial<LiveActivitySummary> = {}): LiveActivitySummary => ({
    files: 0,
    changedFiles: [],
    additions: 0,
    deletions: 0,
    hasCompleteDiff: true,
    explored: false,
    toolCalls: 0,
    commands: 0,
    researched: false,
    subagents: 0,
    pages: 0,
    notices: 0,
    intermediateReplies: 0,
    ...overrides,
});

describe('formatLiveActivityLabels', () => {
    test('assembles the non-step categories in a stable order', () => {
        const labels = formatLiveActivityLabels(summary({
            files: 2,
            additions: 4,
            deletions: 1,
            commands: 2,
            explored: true,
            researched: true,
            subagents: 1,
            pages: 1,
            notices: 3,
        }), t);
        expect(labels.fileLabel).toBe('Changed 2 files');
        expect(labels.details).toBe(
            'Ran 2 commands · Explored codebase · Researched the web · Used 1 subagent · 1 page · 3 notices',
        );
        expect(labels.accessibleLabel).toBe(`Activity ${labels.fileLabel} ${labels.details}`);
    });

    test('falls back to intermediate replies when there are no tool categories', () => {
        expect(formatLiveActivityLabels(summary({ intermediateReplies: 3 }), t).details).toBe('3 interim replies');
        expect(formatLiveActivityLabels(summary({ intermediateReplies: 1 }), t).details).toBe('1 interim reply');
    });

    test('prefers tool calls, then thinking state, when no other category applies', () => {
        expect(formatLiveActivityLabels(summary({ toolCalls: 4 }), t).details).toBe('Tool calls: 4');
        expect(formatLiveActivityLabels(summary(), t, { isThinking: true }).details).toBe('Thinking');
        expect(formatLiveActivityLabels(summary(), t).details).toBe('Thought');
    });

    test('keeps pages and notices visible without a file label', () => {
        expect(formatLiveActivityLabels(summary({ pages: 2, notices: 1 }), t).details)
            .toBe('2 pages · 1 notice');
    });

    test('picks group icons by primary activity', () => {
        expect(resolveActivityGroupIcon(summary({ files: 1 }))).toBe('pencil');
        expect(resolveActivityGroupIcon(summary({ commands: 1 }))).toBe('terminal-box');
        expect(resolveActivityGroupIcon(summary({ explored: true }))).toBe('search');
        expect(resolveActivityGroupIcon(summary({ researched: true }))).toBe('search');
        expect(resolveActivityGroupIcon(summary())).toBe('brain');
        expect(resolveActivityGroupIcon(summary({ toolCalls: 2 }))).toBe('stack');
    });
});
