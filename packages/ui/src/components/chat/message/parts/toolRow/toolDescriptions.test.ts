import { describe, expect, test } from 'bun:test';

import { formatTemplate, type I18nParams } from '@/lib/i18n/format';
import { dict as enDict, type I18nKey } from '@/lib/i18n/messages/en';
import { dict as zhDict } from '@/lib/i18n/messages/zh-CN';
import type { Metadata, ToolInput, ToolPart } from '@/lib/pi/model';
import { getReadLineRange, getToolDescription, subagentRowTitle, toolDisplayName } from './toolDescriptions';

const makePart = (tool: string, input: ToolInput, metadata: Metadata = {}): ToolPart => ({
    type: 'tool',
    id: 'p1',
    callID: 'c1',
    tool,
    sessionID: 's1',
    messageID: 'm1',
    state: {
        status: 'completed',
        input,
        output: '',
        metadata,
        time: { start: 1, end: 2 },
    },
});

const makeTranslator = (dict: Readonly<Record<I18nKey, string>>) =>
    (key: I18nKey, params?: I18nParams): string => formatTemplate(dict[key], params);

describe('toolDescriptions localization and ranges', () => {
    test('toolDisplayName translates built-in tool names in English and Chinese and preserves MCP fallback', () => {
        const tEn = makeTranslator(enDict);
        expect(toolDisplayName('read', tEn)).toBe('Read');
        expect(toolDisplayName('bash', tEn)).toBe('Run');
        expect(toolDisplayName('subagent_result', tEn)).toBe('Subagent Result');
        expect(toolDisplayName('github.list_issues', tEn)).toBe('Github.list issues');

        const tZh = makeTranslator(zhDict);
        expect(toolDisplayName('read', tZh)).toBe('读取');
        expect(toolDisplayName('bash', tZh)).toBe('运行');
        expect(toolDisplayName('subagent_result', tZh)).toBe('子代理结果');
    });

    test('getToolDescription formats subagent_result target and localized status', () => {
        const part = makePart('subagent_result', { target: 'reviewer' }, { status: 'running', live: true });
        const tEn = makeTranslator(enDict);
        expect(getToolDescription(part, part.state, '', tEn)).toBe('reviewer · running');

        const tZh = makeTranslator(zhDict);
        expect(getToolDescription(part, part.state, '', tZh)).toBe('reviewer · 运行中');
    });

    test('a subagent row titles itself with the role, then the call name, then the live role', () => {
        expect(subagentRowTitle({ role: 'reviewer' }, 'Explore')).toBe('reviewer');
        expect(subagentRowTitle({ agent: 'Plan' }, undefined)).toBe('Plan');
        expect(subagentRowTitle({ name: 'review-sync' }, 'reviewer')).toBe('review-sync');
        expect(subagentRowTitle({ agent: 'subagent' }, 'reviewer')).toBe('reviewer');
        expect(subagentRowTitle({}, undefined)).toBeUndefined();
    });

    test('getReadLineRange returns range only for read tool', () => {
        const read = makePart('read', { path: 'a.ts', offset: 1, limit: 120 });
        const edit = makePart('edit', { path: 'a.ts', offset: 1, limit: 120 });
        expect(getReadLineRange(read, read.state)).toBe('#L1-120');
        expect(getReadLineRange(edit, edit.state)).toBeNull();
    });
});
