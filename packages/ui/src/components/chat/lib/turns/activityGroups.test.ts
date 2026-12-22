import { describe, expect, test } from 'bun:test';
import type { AssistantMessage, Part, ReasoningPart, TextPart, ToolPart } from '@/lib/pi/model';
import { segmentActivity, type ActivitySegment } from './activityGroups';
import type { ChatMessageEntry } from './types';

const textPart = (id: string, text: string): TextPart => ({
    type: 'text',
    id,
    text,
    sessionID: 'session',
    messageID: 'message',
    time: { start: 1, end: 2 },
});

const reasoningPart = (id: string, text: string): ReasoningPart => ({
    type: 'reasoning',
    id,
    text,
    sessionID: 'session',
    messageID: 'message',
    time: { start: 1, end: 2 },
});

const filePart = (id: string): Part => ({
    type: 'file',
    id,
    sessionID: 'session',
    messageID: 'message',
    mime: 'text/plain',
    filename: `${id}.txt`,
    url: `file:///${id}.txt`,
});

const toolPart = (
    id: string,
    tool: string,
    overrides: Partial<Extract<ToolPart['state'], { status: 'completed' }>> = {},
): ToolPart => ({
    type: 'tool',
    tool,
    id,
    callID: id,
    sessionID: 'session',
    messageID: 'message',
    state: {
        status: 'completed',
        input: {},
        output: 'ok',
        metadata: {},
        time: { start: 1, end: 2 },
        ...overrides,
    },
});

const noticePart = (id: string): ToolPart => toolPart(id, 'pialo-session-notice', {
    metadata: {
        pialoSessionNotice: { kind: 'plugin', label: 'Plugin', text: 'Notice' },
        pialoSessionNoticePlacement: 'after',
    },
});

const proposalPart = (id: string): ToolPart => toolPart(id, 'start_session', {
    input: { initiation: 'offer' },
    metadata: { details: { proposalId: 'task_01234567' } },
});

const backgroundShellPart = (id: string): ToolPart => toolPart(id, 'shell', {
    metadata: { status: 'running', shellID: 'shell-1' },
});

const backgroundCommandPart = (id: string): ToolPart => toolPart(id, 'background_command', {
    input: { action: 'start', command: 'dev' },
    metadata: { commandId: 'bg-00000000-0000-0000-0000-000000000001' },
});

const assistant = (id: string, parts: Part[]): ChatMessageEntry => {
    const info: AssistantMessage = {
        id,
        sessionID: 'session',
        role: 'assistant',
        time: { created: 2, completed: 3 },
        modelID: 'model',
        providerID: 'provider',
        agent: 'build',
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        finish: 'tool-calls',
    };
    return { info, parts };
};

const memberIds = (segments: ActivitySegment[]): string[][] => (
    segments.map((segment) => segment.members.map((member) => member.part.id))
);

describe('segmentActivity', () => {
    test('groups exploration before a command and absorbs its finished lookups', () => {
        const messages = [
            assistant('m1', [toolPart('read-1', 'read'), toolPart('grep-1', 'grep')]),
            assistant('m2', [toolPart('bash-1', 'bash'), toolPart('read-2', 'read')]),
        ];
        const segments = segmentActivity(messages, true, false);
        expect(segments.map((segment) => segment.phase)).toEqual(['explore', 'run']);
        expect(memberIds(segments)).toEqual([
            ['read-1', 'grep-1'],
            ['bash-1', 'read-2'],
        ]);
        expect(segments.map((segment) => segment.key)).toEqual(['m1:read-1', 'm2:bash-1']);
        expect(segments.flatMap((segment) => segment.members.map((m) => m.part.id))).toEqual([
            'read-1', 'grep-1', 'bash-1', 'read-2',
        ]);
    });

    test('keeps 6 explorations separate and absorbs up to 5 into adjacent edit or run', () => {
        const fiveReads = Array.from({ length: 5 }, (_, index) => toolPart(`r${index + 1}`, 'read'));
        const absorbedBeforeEdit = segmentActivity([
            assistant('m', [...fiveReads, toolPart('e1', 'edit')]),
        ], false, false);
        expect(absorbedBeforeEdit.map((s) => s.phase)).toEqual(['edit']);
        expect(memberIds(absorbedBeforeEdit)).toEqual([['r1', 'r2', 'r3', 'r4', 'r5', 'e1']]);
        expect(absorbedBeforeEdit[0]?.key).toBe('m:r1');

        const absorbedAfterRun = segmentActivity([
            assistant('m', [toolPart('sh1', 'shell'), ...fiveReads]),
        ], false, false);
        expect(absorbedAfterRun.map((s) => s.phase)).toEqual(['run']);
        expect(memberIds(absorbedAfterRun)).toEqual([['sh1', 'r1', 'r2', 'r3', 'r4', 'r5']]);
        expect(absorbedAfterRun[0]?.key).toBe('m:sh1');

        const sixReads = [...fiveReads, toolPart('r6', 'read')];
        const sixBeforeEdit = segmentActivity([
            assistant('m', [...sixReads, toolPart('e1', 'edit')]),
        ], false, false);
        expect(sixBeforeEdit.map((s) => s.phase)).toEqual(['explore', 'edit']);
        expect(memberIds(sixBeforeEdit)).toEqual([['r1', 'r2', 'r3', 'r4', 'r5', 'r6'], ['e1']]);

        const sixAfterRun = segmentActivity([
            assistant('m', [toolPart('sh1', 'shell'), ...sixReads]),
        ], false, false);
        expect(sixAfterRun.map((s) => s.phase)).toEqual(['run', 'explore']);
        expect(memberIds(sixAfterRun)).toEqual([['sh1'], ['r1', 'r2', 'r3', 'r4', 'r5', 'r6']]);
    });

    test('prefers following edit over preceding run and merges newly adjacent edits', () => {
        const betweenEditAndEdit = segmentActivity([
            assistant('m', [
                toolPart('e1', 'edit'),
                toolPart('r1', 'read'),
                toolPart('r2', 'grep'),
                toolPart('e2', 'write'),
            ]),
        ], false, false);
        expect(betweenEditAndEdit.map((s) => s.phase)).toEqual(['edit']);
        expect(betweenEditAndEdit[0]?.key).toBe('m:e1');
        expect(memberIds(betweenEditAndEdit)).toEqual([['e1', 'r1', 'r2', 'e2']]);

        const betweenRunAndEdit = segmentActivity([
            assistant('m', [
                toolPart('sh1', 'bash'),
                toolPart('r1', 'read'),
                toolPart('e1', 'patch'),
            ]),
        ], false, false);
        expect(betweenRunAndEdit.map((s) => s.phase)).toEqual(['run', 'edit']);
        expect(memberIds(betweenRunAndEdit)).toEqual([['sh1'], ['r1', 'e1']]);
    });

    test('keeps a trailing exploration group visible while live and absorbs once settled or followed by text', () => {
        const messages = [assistant('m', [toolPart('sh1', 'bash'), toolPart('r1', 'read')])];
        const live = segmentActivity(messages, false, true);
        expect(live.map((s) => s.phase)).toEqual(['run', 'explore']);
        expect(memberIds(live)).toEqual([['sh1'], ['r1']]);

        const settled = segmentActivity(messages, false, false);
        expect(settled.map((s) => s.phase)).toEqual(['run']);
        expect(memberIds(settled)).toEqual([['sh1', 'r1']]);

        const liveWithText = segmentActivity([
            assistant('m', [toolPart('sh1', 'bash'), toolPart('r1', 'read'), textPart('t1', 'Summary')]),
        ], false, true);
        expect(liveWithText.map((s) => s.phase)).toEqual(['run', null]);
        expect(memberIds(liveWithText)).toEqual([['sh1', 'r1'], ['t1']]);
    });

    test('keeps a growing 5th to 6th trailing lookup visible without duplicating steps', () => {
        const reads = (count: number) => Array.from({ length: count }, (_, index) => toolPart(`r${index + 1}`, 'read'));
        const at5 = segmentActivity([assistant('m', [toolPart('sh1', 'shell'), ...reads(5)])], false, true);
        expect(at5.map((s) => s.phase)).toEqual(['run', 'explore']);
        expect(at5.flatMap((s) => s.members)).toHaveLength(6);

        const at6 = segmentActivity([assistant('m', [toolPart('sh1', 'shell'), ...reads(6)])], false, true);
        expect(at6.map((s) => s.phase)).toEqual(['run', 'explore']);
        expect(at6.flatMap((s) => s.members)).toHaveLength(7);

        const at6Settled = segmentActivity([assistant('m', [toolPart('sh1', 'shell'), ...reads(6)])], false, false);
        expect(at6Settled.map((s) => s.phase)).toEqual(['run', 'explore']);
        expect(memberIds(at6Settled)[1]).toEqual(['r1', 'r2', 'r3', 'r4', 'r5', 'r6']);
    });

    test('attaches visible reasoning to neighbors, keys pure reasoning by itself, and ignores hidden or blank reasoning', () => {
        const segments = segmentActivity([
            assistant('m', [
                reasoningPart('lead', 'First thought'),
                toolPart('r1', 'read'),
                reasoningPart('blank', '   \n\t '),
                reasoningPart('mid', 'After read'),
                toolPart('e1', 'edit'),
                textPart('t1', 'Middle reply'),
                reasoningPart('solo', 'Solo thought'),
            ]),
        ], true, false);
        expect(segments.map((s) => s.phase)).toEqual(['edit', null, 'other']);
        expect(segments.map((s) => s.key)).toEqual(['m:r1', 'm:t1', 'm:solo']);
        expect(memberIds(segments)).toEqual([
            ['lead', 'r1', 'mid', 'e1'],
            ['t1'],
            ['solo'],
        ]);

        const hidden = segmentActivity([
            assistant('m', [
                reasoningPart('lead', 'Hidden thought'),
                toolPart('r1', 'read'),
                toolPart('r2', 'grep'),
            ]),
        ], false, false);
        expect(memberIds(hidden)).toEqual([['r1', 'r2']]);
    });

    test('classifies Pi find/ls as explore, keeps execute/codemode as single other steps, and keeps unknown tools in other', () => {
        const segments = segmentActivity([
            assistant('m', [
                toolPart('f1', 'find'),
                toolPart('l1', 'ls'),
                toolPart('w1', 'websearch'),
                toolPart('wf1', 'webfetch'),
                toolPart('cm1', 'codemode', {
                    metadata: { toolCalls: [{ tool: 'read', status: 'completed' }, { tool: 'grep', status: 'completed' }] },
                }),
                toolPart('ex1', 'execute'),
                toolPart('u1', 'custom_mcp_tool'),
            ]),
        ], false, false);
        expect(segments.map((s) => s.phase)).toEqual(['explore', 'other']);
        expect(memberIds(segments)).toEqual([
            ['f1', 'l1', 'w1', 'wf1'],
            ['cm1', 'ex1', 'u1'],
        ]);
    });

    test('does not merge text, attachments, subagents, notices, proposals, questions, or background commands into normal groups', () => {
        const standalone: Part[] = [
            textPart('txt', 'Note'),
            filePart('att'),
            toolPart('sub', 'subagent'),
            noticePart('not'),
            proposalPart('prop'),
            toolPart('q1', 'question'),
            toolPart('q2', 'ask_user_question'),
            backgroundShellPart('bgs'),
            backgroundCommandPart('bgc'),
        ];
        const parts: Part[] = [toolPart('r0', 'read')];
        standalone.forEach((part, index) => {
            parts.push(part, toolPart(`r${index + 1}`, 'read'));
        });
        const segments = segmentActivity([assistant('m', parts)], false, false);
        expect(segments.filter((s) => s.phase === null).map((s) => s.members[0]?.part.id)).toEqual([
            'txt', 'att', 'sub', 'not', 'prop', 'q1', 'q2', 'bgs', 'bgc',
        ]);
        expect(segments.every((s) => s.phase !== null || s.members.length === 1)).toBe(true);
    });

    test('does not let reasoning count toward the 5-call exploration merge limit', () => {
        const parts: Part[] = [
            toolPart('r1', 'read'),
            reasoningPart('t1', 'Check'),
            toolPart('r2', 'read'),
            toolPart('r3', 'read'),
            toolPart('r4', 'read'),
            toolPart('r5', 'read'),
            toolPart('e1', 'edit'),
        ];
        const segments = segmentActivity([assistant('m', parts)], true, false);
        expect(segments.map((s) => s.phase)).toEqual(['edit']);
        expect(memberIds(segments)).toEqual([['r1', 't1', 'r2', 'r3', 'r4', 'r5', 'e1']]);
    });

    test('does not merge a protected single-step message with subsequent same-phase tools or reasoning', () => {
        const segments = segmentActivity([
            assistant('m1', [toolPart('r1', 'read')]),
            assistant('m2', [reasoningPart('t1', 'More'), toolPart('r2', 'read')]),
        ], true, true, undefined, new Set(['m1']));
        expect(segments.map((s) => s.key)).toEqual(['m1:r1', 'm2:r2']);
        expect(memberIds(segments)).toEqual([['r1'], ['t1', 'r2']]);
    });
});
