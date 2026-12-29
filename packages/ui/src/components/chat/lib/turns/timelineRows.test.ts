import { describe, expect, test } from 'bun:test';
import type { AssistantMessage, Part, TextPart, ToolPart } from '@/lib/pi/model';
import { answerChunkCuts } from './answerChunks';
import { bracketMathBlocks } from '@/components/chat/markdown/mathBlocks';
import { projectTurnRecords } from './projectTurnRecords';
import { attachSyntheticContext } from '../attachSyntheticContext';
import {
    buildTimelineRows,
    groupExpansionKey,
    groupPreviewAllKey,
    turnDeepExpansionKey,
    type TimelineRow,
    type TimelineRowsOptions,
} from './timelineRows';
import type { TimelineEntry } from './timelineEntries';
import type { ChatMessageEntry } from './types';

const paragraph = (index: number) => `Paragraph ${index} explains one more step of the call sequence in plain words, long enough to wrap.\n\n`;
const longAnswer = Array.from({ length: 60 }, (_, index) => paragraph(index)).join('');

const textPart = (id: string, text: string, ended = true): Part => {
    const part: TextPart = { type: 'text', id, text, sessionID: 'session', messageID: 'message' };
    if (ended) part.time = { start: 1, end: 2 };
    return part;
};
const readPart = (id = 'read'): ToolPart => ({
    type: 'tool', tool: 'read', id, callID: id, sessionID: 'session', messageID: 'step',
    state: { status: 'completed', input: { filePath: '/project/a.ts' }, output: 'code', metadata: {}, time: { start: 1, end: 2 } },
});
const bashPart = (id = 'bash'): ToolPart => ({
    type: 'tool', tool: 'bash', id, callID: id, sessionID: 'session', messageID: 'step',
    state: { status: 'completed', input: { command: 'echo ok' }, output: 'ok', metadata: { exit: 0 }, time: { start: 1, end: 2 } },
});
const runningBashPart = (id = 'bash-run'): ToolPart => ({
    type: 'tool', tool: 'bash', id, callID: id, sessionID: 'session', messageID: 'step',
    state: { status: 'running', input: { command: 'sleep 1' }, time: { start: 1 } },
});
const editPart = (id = 'edit'): ToolPart => ({
    type: 'tool', tool: 'edit', id, callID: id, sessionID: 'session', messageID: 'step',
    state: {
        status: 'completed',
        input: { filePath: '/project/a.ts' },
        output: 'ok',
        metadata: { diff: '@@ -1,1 +1,2 @@\n-before\n+after\n+added' },
        time: { start: 1, end: 2 },
    },
});
const filePart = (id: string): Part => ({
    type: 'file', id, sessionID: 'session', messageID: 'message',
    mime: 'text/plain', filename: `${id}.txt`, url: `file:///${id}.txt`,
});

const assistant = (
    id: string,
    parts: Part[],
    finish?: AssistantMessage['finish'],
    error?: AssistantMessage['error'],
): ChatMessageEntry => {
    const info: AssistantMessage = {
        id, sessionID: 'session', role: 'assistant', time: { created: 2, completed: finish ? 3 : undefined },
        modelID: 'model', providerID: 'provider', agent: 'build',
        cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, finish,
    };
    if (error) info.error = error;
    return { info, parts };
};

const turnEntry = (messages: ChatMessageEntry[], userId = 'user'): TimelineEntry => {
    const turn = projectTurnRecords(attachSyntheticContext([
        { info: { id: userId, sessionID: 'session', role: 'user', time: { created: 1 } }, parts: [textPart(`prompt-${userId}`, 'Explain')] },
        ...messages,
    ])).turns[0]!;
    return { kind: 'turn', key: `turn:${turn.turnId}`, turn, isLastTurn: true };
};

const options = (overrides: Partial<TimelineRowsOptions> = {}): TimelineRowsOptions => ({
    activityRenderMode: 'standard',
    expandedTurns: new Map(),
    showReasoningTraces: true,
    ...overrides,
});

const build = (entry: TimelineEntry, overrides: Partial<TimelineRowsOptions> = {}, previous: TimelineRow[] = []) => (
    buildTimelineRows([entry], options(overrides), previous)
);

const keys = (rows: TimelineRow[]) => rows.map((row) => row.key);
const messageRow = (rows: TimelineRow[], messageId: string) => {
    const row = rows.find((candidate): candidate is Extract<TimelineRow, { kind: 'turn-message' }> => (
        candidate.kind === 'turn-message' && candidate.messageId === messageId
    ));
    if (!row) throw new Error(`Missing message row ${messageId}`);
    return row;
};

describe('answerChunkCuts', () => {
    test('leaves a short text whole', () => {
        expect(answerChunkCuts(paragraph(1).repeat(10))).toEqual([]);
    });

    test('cuts a long text only where a paragraph starts, into pieces that join back', () => {
        const cuts = answerChunkCuts(longAnswer);
        expect(cuts.length).toBeGreaterThan(1);
        for (const cut of cuts) expect(longAnswer.slice(cut).startsWith('Paragraph ')).toBe(true);
        const pieces = [0, ...cuts].map((start, index) => longAnswer.slice(start, cuts[index]));
        expect(pieces.join('')).toBe(longAnswer);
    });

    test('never starts a piece at a list, a code block or a table', () => {
        const text = Array.from({ length: 40 }, (_, index) => `${paragraph(index)}- item ${index}\n- next\n\n\`\`\`ts\nconst a = ${index};\n\`\`\`\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n`).join('');
        const cuts = answerChunkCuts(text);
        expect(cuts.length).toBeGreaterThan(0);
        for (const cut of cuts) expect(text.slice(cut).startsWith('Paragraph ')).toBe(true);
    });

    test('never cuts inside a bracket formula that holds a blank line', () => {
        const formula = `\\[\n\\begin{aligned}\n${'a &= b\n'.repeat(20)}\n${'c &= d\n'.repeat(20)}\\end{aligned}\n\\]\n\n`;
        const text = `${longAnswer}${formula}${longAnswer}`;
        const blocks = bracketMathBlocks(text);
        expect(blocks).toHaveLength(1);
        const cuts = answerChunkCuts(text);
        expect(cuts.length).toBeGreaterThan(1);
        for (const cut of cuts) expect(cut <= blocks[0].start || cut >= blocks[0].end).toBe(true);
    });

    test('leaves a text with footnotes or link definitions whole', () => {
        expect(answerChunkCuts(`${longAnswer}[^1]: The note.\n`)).toEqual([]);
        expect(answerChunkCuts(`${longAnswer}[docs]: https://example.com\n`)).toEqual([]);
    });
});

describe('buildTimelineRows while running', () => {
    test('standard shows a single running step directly without a turn-fold or group header', () => {
        const entry = turnEntry([assistant('step', [readPart()], 'tool-calls')]);
        const rows = build(entry, { runningTurnId: 'user' });
        expect(keys(rows)).toEqual(['turn:user', 'step:step']);
        expect(rows[1]).toMatchObject({ kind: 'turn-message', standardStep: true, replyOnly: false });
        expect(rows.some((row) => row.kind === 'turn-fold' || row.kind === 'turn-group' || row.kind === 'turn-activity-group')).toBe(false);
    });

    test('standard keeps visible error messages outside folded steps while running', () => {
        const entry = turnEntry([
            assistant('err', [readPart('r1'), readPart('r2')], 'error', { type: 'stream', message: 'stream failed' }),
        ]);
        const rows = build(entry, { runningTurnId: 'user' });
        expect(rows[1]).toMatchObject({ kind: 'turn-fold', settled: false });
        expect(rows[2]).toMatchObject({ kind: 'turn-group', view: 'preview', stepCount: 2, earlierSteps: 0, isLiveGroup: true });
        expect(rows[rows.length - 1]).toMatchObject({ kind: 'turn-message', messageId: 'err', slice: { endsMessage: true } });
    });

    test('standard keeps groups and intermediate prose inline with a turn-fold starting at 2 foldable items', () => {
        const entry = turnEntry([assistant('step', [readPart('r1'), readPart('r2'), textPart('a', 'A')], 'tool-calls')]);
        const rows = build(entry, { runningTurnId: 'user' });
        expect(rows.map((row) => row.kind)).toEqual(['turn-head', 'turn-fold', 'turn-group', 'turn-message']);
        expect(rows[1]).toMatchObject({ kind: 'turn-fold', settled: false, hiddenItems: 0, activityState: 'preview' });
        expect(rows[2]).toMatchObject({ kind: 'turn-group', groupKey: 'step:r1', view: 'closed', isLiveGroup: false });
        expect(rows[3]).toMatchObject({ kind: 'turn-message', messageId: 'step', slice: { endsMessage: true } });
    });

    test('standard keeps unfinalized trailing prose readable outside the 6-item window while running', () => {
        const entry = turnEntry([
            assistant('m1', [editPart('e1'), editPart('e2')], 'tool-calls'),
            assistant('m2', [bashPart('b1'), bashPart('b2')], 'tool-calls'),
            assistant('m3', [editPart('e3'), editPart('e4')], 'tool-calls'),
            assistant('m4', [bashPart('b3'), bashPart('b4')], 'tool-calls'),
            assistant('m5', [editPart('e5'), editPart('e6')], 'tool-calls'),
            assistant('m6', [bashPart('b5'), bashPart('b6')], 'tool-calls'),
            assistant('m7', [textPart('live-note', 'Streaming draft', false)]),
        ]);
        const rows = build(entry, { runningTurnId: 'user' });
        expect(rows[1]).toMatchObject({ kind: 'turn-fold', settled: false, hiddenItems: 0, activityState: 'preview' });
        expect(rows.filter((row) => row.kind === 'turn-group')).toHaveLength(6);
        expect(rows[rows.length - 1]).toMatchObject({ kind: 'turn-message', messageId: 'm7' });
    });

    test('standard windows 0, 1, 2, 6, 7, and 8 foldable top-level items and previews last 7 of 1, 7, 8, and 10 steps', () => {
        const makeRunOfGroups = (groupCount: number, lastStepCount: number) => {
            const messages: ChatMessageEntry[] = [];
            for (let i = 0; i < groupCount - 1; i += 1) {
                const isEdit = (groupCount - 1 - i) % 2 === 1;
                messages.push(assistant(`m${i}`, isEdit
                    ? [editPart(`e${i}-1`), editPart(`e${i}-2`)]
                    : [bashPart(`b${i}-1`), bashPart(`b${i}-2`)], 'tool-calls'));
            }
            const lastTools = Array.from({ length: lastStepCount }, (_, index) => (
                index === lastStepCount - 1 ? runningBashPart(`lb-${index + 1}`) : bashPart(`lb-${index + 1}`)
            ));
            messages.push(assistant(`m${groupCount - 1}`, lastTools, 'tool-calls'));
            return turnEntry(messages);
        };

        const zero = build(turnEntry([assistant('m0', [textPart('t0', 'Streaming', false)])]), { runningTurnId: 'user' });
        expect(zero.some((row) => row.kind === 'turn-fold')).toBe(false);

        const one = build(makeRunOfGroups(1, 1), { runningTurnId: 'user' });
        expect(one.some((row) => row.kind === 'turn-fold')).toBe(false);
        expect(one.some((row) => row.kind === 'turn-group')).toBe(false);

        const two = build(makeRunOfGroups(2, 2), { runningTurnId: 'user' });
        expect(two[1]).toMatchObject({ kind: 'turn-fold', hiddenItems: 0 });
        expect(two.filter((row) => row.kind === 'turn-group')).toHaveLength(2);

        const six = build(makeRunOfGroups(6, 7), { runningTurnId: 'user' });
        expect(six[1]).toMatchObject({ kind: 'turn-fold', hiddenItems: 0 });
        expect(six.filter((row) => row.kind === 'turn-group')).toHaveLength(6);
        const sixLastGroup = six.filter((row) => row.kind === 'turn-group')[5];
        expect(sixLastGroup).toMatchObject({ view: 'preview', stepCount: 7, earlierSteps: 0 });
        expect(six.filter((row) => row.kind === 'turn-message' && row.groupKey)).toHaveLength(7);

        const seven = build(makeRunOfGroups(7, 8), { runningTurnId: 'user' });
        expect(seven[1]).toMatchObject({ kind: 'turn-fold', hiddenItems: 1 });
        expect(seven.filter((row) => row.kind === 'turn-group')).toHaveLength(6);
        expect(seven.filter((row) => row.kind === 'turn-group')[5]).toMatchObject({ view: 'preview', stepCount: 8, earlierSteps: 1 });
        expect(seven.filter((row) => row.kind === 'turn-message' && row.groupKey)).toHaveLength(7);

        const eight = build(makeRunOfGroups(8, 10), { runningTurnId: 'user' });
        expect(eight[1]).toMatchObject({ kind: 'turn-fold', settled: false, hiddenItems: 2, activityState: 'preview' });
        const eightGroups = eight.filter((row): row is Extract<TimelineRow, { kind: 'turn-group' }> => row.kind === 'turn-group');
        expect(eightGroups).toHaveLength(6);
        expect(eightGroups[0]?.groupKey).toBe('m2:e2-1');
        expect(eightGroups[5]).toMatchObject({ groupKey: 'm7:lb-1', view: 'preview', stepCount: 10, earlierSteps: 3, isLiveGroup: true });
        const previewSteps = eight.filter((row): row is Extract<TimelineRow, { kind: 'turn-message' }> => (
            row.kind === 'turn-message' && row.groupKey === 'm7:lb-1'
        ));
        expect(previewSteps.map((row) => row.slice?.from?.partId)).toEqual([
            'lb-4', 'lb-5', 'lb-6', 'lb-7', 'lb-8', 'lb-9', 'lb-10',
        ]);
    });

    test('compact summarizes the first segment and keeps the latest segment summarized', () => {
        const entry = turnEntry([assistant('m', [readPart('read1'), textPart('a', 'A'), readPart('read2')], 'tool-calls')]);
        const rows = build(entry, { activityRenderMode: 'compact', runningTurnId: 'user' });
        expect(keys(rows)).toEqual(['turn:user', 'group:user:leading', 'step:m', 'group:user:trailing']);
        expect(rows[1]).toMatchObject({ kind: 'turn-activity-group' });
        expect(rows[1]?.kind === 'turn-activity-group' ? rows[1].runningDetail : 'missing').toBeUndefined();
        expect(messageRow(rows, 'm')).toMatchObject({ replyOnly: true });
        expect(rows[3]).toMatchObject({ kind: 'turn-activity-group', runningDetail: true });
    });

    test('compact marks the leading segment as the running segment before any content', () => {
        const entry = turnEntry([assistant('step', [readPart()], 'tool-calls')]);
        const rows = build(entry, { activityRenderMode: 'compact', runningTurnId: 'user' });
        expect(keys(rows)).toEqual(['turn:user', 'group:user:leading']);
        expect(rows[1]).toMatchObject({ kind: 'turn-activity-group', runningDetail: true });
    });

    test('standard places trailing non-user-aborted error messages after the trailing group', () => {
        const error = { type: 'error', name: 'ToolError', message: 'Boom', status: 500 };
        const entry = turnEntry([
            assistant('m0', [textPart('a', 'Working')], 'tool-calls'),
            assistant('m1', [readPart('read1'), readPart('read2')], 'tool-calls'),
            assistant('m2', [readPart('read3'), readPart('read4')], 'error', error),
        ]);
        const rows = build(entry, { runningTurnId: 'user' });
        expect(rows[rows.length - 1]).toMatchObject({ kind: 'turn-message', messageId: 'm2', slice: { endsMessage: true } });
        const groupIndex = rows.findIndex((row) => row.kind === 'turn-group');
        expect(groupIndex).toBeGreaterThan(0);
        expect(groupIndex).toBeLessThan(rows.length - 1);
    });

    test('standard splits a single message across groups, text, and a trailing file without dropping the attachment or footer slot', () => {
        const entry = turnEntry([
            assistant('m', [
                readPart('r1'), readPart('r2'),
                textPart('intro', 'Mid note'),
                editPart('e1'), editPart('e2'),
                textPart('final', 'Done'),
                filePart('f1'),
            ], 'stop'),
        ]);
        const collapsed = build(entry);
        expect(collapsed.map((row) => row.kind)).toEqual(['turn-head', 'turn-fold', 'turn-message']);
        expect(collapsed[2]).toMatchObject({ kind: 'turn-message', messageId: 'm', slice: { from: { partId: 'final', offset: 0 }, endsMessage: true } });

        const entryWithTrailingFile = turnEntry([
            assistant('m', [
                readPart('r1'), readPart('r2'),
                textPart('final', 'Done'),
                editPart('e1'), editPart('e2'),
                filePart('f1'),
            ], 'stop'),
        ]);
        const collapsedFile = build(entryWithTrailingFile);
        const fileRows = collapsedFile.filter((row): row is Extract<TimelineRow, { kind: 'turn-message' }> => (
            row.kind === 'turn-message' && row.messageId === 'm'
        ));
        expect(fileRows.filter((row) => row.slice?.endsMessage)).toHaveLength(1);
        expect(fileRows[fileRows.length - 1]?.slice?.from?.partId).toBe('f1');

        const entryWithTrailingHiddenWork = turnEntry([
            assistant('m', [textPart('final', 'Done'), readPart('r1'), readPart('r2')], 'stop'),
        ]);
        const collapsedHiddenWork = build(entryWithTrailingHiddenWork);
        const hiddenWorkMsg = collapsedHiddenWork.filter((row): row is Extract<TimelineRow, { kind: 'turn-message' }> => (
            row.kind === 'turn-message' && row.messageId === 'm'
        ));
        expect(hiddenWorkMsg).toHaveLength(1);
        expect(hiddenWorkMsg[0]).toMatchObject({ slice: { to: { partId: 'r1', offset: 0 }, endsMessage: true } });
    });

    test('detailed keeps every step and content open without summaries', () => {
        const entry = turnEntry([
            assistant('m0', [readPart('read1')], 'tool-calls'),
            assistant('m1', [readPart('read2'), textPart('a', 'A')], 'tool-calls'),
        ]);
        const rows = build(entry, { activityRenderMode: 'detailed', runningTurnId: 'user' });
        expect(keys(rows)).toEqual(['turn:user', 'step:m0', 'step:m1']);
        expect(rows.some((row) => row.kind === 'turn-fold' || row.kind === 'turn-activity-group' || row.kind === 'turn-group')).toBe(false);
    });
});

describe('buildTimelineRows after the answer settles', () => {
    const stageAndAnswer = () => turnEntry([
        assistant('stage', [readPart(), textPart('a', 'Stage reply')], 'tool-calls'),
        assistant('answer', [textPart('b', 'Done')], 'stop'),
    ]);

    test('all three modes collapse to the total summary and the final answer', () => {
        for (const activityRenderMode of ['compact', 'standard', 'detailed'] as const) {
            const rows = build(stageAndAnswer(), { activityRenderMode });
            expect(keys(rows)).toEqual(['turn:user', 'fold:user', 'step:answer']);
            expect(rows[1]).toMatchObject({ kind: 'turn-fold', activityExpanded: false, finalMessageId: 'answer' });
            expect(messageRow(rows, 'answer')).toMatchObject({
                final: true, replyOnly: true, foldedDividers: null,
            });
        }
    });

    test('a settled single tool-only turn omits turn-fold in standard mode and keeps turn-fold in compact and detailed', () => {
        const entry = turnEntry([assistant('step', [readPart()], 'tool-calls')]);
        const standard = build(entry, { finishedTurnId: 'user' });
        expect(keys(standard)).toEqual(['turn:user', 'step:step']);
        expect(keys(build(entry, { activityRenderMode: 'compact', finishedTurnId: 'user' }))).toEqual(['turn:user', 'fold:user']);
        expect(keys(build(entry, { activityRenderMode: 'detailed', finishedTurnId: 'user' }))).toEqual(['turn:user', 'fold:user']);
    });

    test('a collapsed turn drops a message that only carries subagent rows', () => {
        const subagentPart = (id: string, tool: string): ToolPart => ({
            type: 'tool', tool, id, callID: id, sessionID: 'session', messageID: 'sub',
            state: {
                status: 'completed', input: { description: '审查会话命名修复' }, output: 'ok', metadata: {},
                time: { start: 1, end: 2 },
            },
        });
        const entry = turnEntry([
            assistant('sub', [subagentPart('agent', 'subagent'), subagentPart('send', 'subagent_send')], 'tool-calls'),
            assistant('answer', [textPart('b', 'Done')], 'stop'),
        ]);

        expect(keys(build(entry))).toEqual(['turn:user', 'fold:user', 'step:answer']);

        const running = build(entry, { runningTurnId: 'user' });
        expect(messageRow(running, 'sub').turnCollapsed).toBe(false);

        const expanded = build(entry, { expandedTurns: new Map([['user', true]]) });
        expect(keys(expanded)).toContain('step:sub');
    });

    test('a collapsed turn folds a stored page call into the activity like any other tool', () => {
        const reasoning = (id: string): Part => ({
            type: 'reasoning', id, text: 'Compare the designs', sessionID: 'session', messageID: 'page', time: { start: 1, end: 2 },
        });
        const page = (id: string): Part => ({
            type: 'tool', tool: 'pialo_render', id, callID: id, sessionID: 'session', messageID: 'page',
            state: {
                status: 'completed', input: { html: '<p>Pick one</p>' }, output: 'Shown',
                metadata: { pialo: { ok: true } }, time: { start: 1, end: 2 },
            },
        });
        const entry = turnEntry([
            assistant('stage', [readPart(), textPart('a', 'Look at the file first')], 'tool-calls'),
            assistant('page', [reasoning('think'), textPart('b', 'Here are the designs'), page('render'), readPart('read-after')], 'tool-calls'),
            assistant('answer', [textPart('c', 'Done')], 'stop'),
        ]);
        const rows = build(entry);
        expect(keys(rows)).toEqual(['turn:user', 'fold:user', 'step:answer']);
        expect(rows[1]).toMatchObject({ kind: 'turn-fold', activityExpanded: false });
        expect(messageRow(rows, 'answer')).toMatchObject({ final: true, replyOnly: true });
    });

    test('standard expansion shows group headers for multi-step groups and direct single steps', () => {
        const entry = turnEntry([
            assistant('m0', [readPart('read0'), readPart('read0b')], 'tool-calls'),
            assistant('m1', [textPart('a', 'A'), readPart('read1')], 'tool-calls'),
            assistant('answer', [textPart('b', 'Done')], 'stop'),
        ]);
        const expanded = build(entry, { expandedTurns: new Map([['user', true]]) });
        expect(expanded.map((row) => row.kind)).toEqual(['turn-head', 'turn-fold', 'turn-group', 'turn-message', 'turn-message', 'turn-message']);
        expect(expanded[1]).toMatchObject({ kind: 'turn-fold', activityExpanded: true, activityState: 'all' });
        expect(expanded[2]).toMatchObject({ kind: 'turn-group', groupKey: 'm0:read0', view: 'closed' });
        expect(expanded[3]).toMatchObject({ kind: 'turn-message', messageId: 'm1', replyOnly: true });
        expect(expanded[4]).toMatchObject({ kind: 'turn-message', messageId: 'm1', standardStep: true, replyOnly: false });
        expect(expanded[5]).toMatchObject({ kind: 'turn-message', messageId: 'answer', final: true, replyOnly: true });
    });

    test('compact expansion keeps segment dividers', () => {
        const entry = stageAndAnswer();
        const compact = build(entry, { activityRenderMode: 'compact', expandedTurns: new Map([['user', true]]) });
        expect(keys(compact)).toEqual(['turn:user', 'fold:user', 'group:user:leading', 'step:stage', 'step:answer']);
    });

    test('detailed expansion shows every message and step without segment summaries', () => {
        const expanded = build(stageAndAnswer(), {
            activityRenderMode: 'detailed',
            expandedTurns: new Map([['user', true]]),
        });
        expect(keys(expanded)).toEqual(['turn:user', 'fold:user', 'step:stage', 'step:answer']);
        expect(messageRow(expanded, 'stage')).toMatchObject({ replyOnly: false });
        expect(expanded.some((row) => row.kind === 'turn-activity-group')).toBe(false);
    });

    test('the latest interrupted turn without a genuine reply defaults to expanded with turn-fold and collapses manually without promoting tool-calls narration', () => {
        for (const activityRenderMode of ['compact', 'standard', 'detailed'] as const) {
            const entry = turnEntry([
                assistant('stage1', [textPart('a', 'First plan'), readPart('r1')], 'tool-calls'),
                assistant('stage2', [textPart('b', 'Second plan'), readPart('r2')], 'tool-calls'),
                { info: { id: 'end', role: 'idle', sessionID: 'session', outcome: 'interrupted', time: { created: 4 } }, parts: [] },
            ]);
            const expanded = build(entry, { activityRenderMode });
            expect(expanded[1]).toMatchObject({ kind: 'turn-fold', settled: true, activityExpanded: true });
            if (activityRenderMode === 'detailed') {
                expect(keys(expanded)).toEqual(['turn:user', 'fold:user', 'step:stage1', 'step:stage2']);
            } else if (activityRenderMode === 'standard') {
                expect(expanded.map((row) => row.kind)).toEqual(['turn-head', 'turn-fold', 'turn-message', 'turn-message', 'turn-message', 'turn-message']);
            } else {
                expect(keys(expanded)).toEqual(['turn:user', 'fold:user', 'step:stage1', 'step:stage2', 'group:user:trailing']);
            }

            const collapsed = build(entry, { activityRenderMode, expandedTurns: new Map([['user', false]]) });
            expect(keys(collapsed)).toEqual(['turn:user', 'fold:user']);
            expect(collapsed[1]).toMatchObject({ kind: 'turn-fold', settled: true, activityExpanded: false });
        }
    });

    test('the latest interrupted turn with no text defaults to expanded with turn-fold and can collapse manually', () => {
        for (const activityRenderMode of ['compact', 'standard', 'detailed'] as const) {
            const entry = turnEntry([
                assistant('step', [readPart()], 'tool-calls'),
                { info: { id: 'end', role: 'idle', sessionID: 'session', outcome: 'interrupted', time: { created: 4 } }, parts: [] },
            ]);
            const expanded = build(entry, { activityRenderMode });
            expect(expanded[1]).toMatchObject({ kind: 'turn-fold', settled: true, activityExpanded: true });
            expect(keys(expanded)).toEqual(
                activityRenderMode === 'compact'
                    ? ['turn:user', 'fold:user', 'group:user:leading']
                    : ['turn:user', 'fold:user', 'step:step'],
            );

            const collapsed = build(entry, { activityRenderMode, expandedTurns: new Map([['user', false]]) });
            expect(keys(collapsed)).toEqual(['turn:user', 'fold:user']);
        }
    });

    test('an older interrupted turn without a genuine reply defaults to collapsed without promoting tool-calls narration', () => {
        for (const activityRenderMode of ['compact', 'standard', 'detailed'] as const) {
            const entry = {
                ...turnEntry([
                    assistant('stage', [textPart('a', 'Stage reply'), readPart()], 'tool-calls'),
                    { info: { id: 'end', role: 'idle', sessionID: 'session', outcome: 'interrupted', time: { created: 4 } }, parts: [] },
                ]),
                isLastTurn: false,
            };
            const rows = build(entry, { activityRenderMode });
            expect(keys(rows)).toEqual(['turn:user', 'fold:user']);
            expect(rows[1]).toMatchObject({ kind: 'turn-fold', settled: true, activityExpanded: false });
        }
    });

    test('an interrupted turn with a genuine trailing partial reply collapses and keeps that partial reply', () => {
        const entry = turnEntry([
            assistant('stage', [readPart('r1'), textPart('a', 'Stage reply')], 'tool-calls'),
            assistant('partial', [textPart('b', 'Partial answer')], 'length'),
        ]);
        const rows = build(entry);
        expect(keys(rows)).toEqual(['turn:user', 'fold:user', 'step:partial']);
        expect(rows[1]).toMatchObject({ kind: 'turn-fold', settled: true, activityExpanded: false });
        expect(messageRow(rows, 'partial')).toMatchObject({ final: false, replyOnly: true });
    });

    test('text followed by an interrupted tool call in the last message is not promoted as a partial reply', () => {
        const interruptedTool: ToolPart = {
            type: 'tool', tool: 'read', id: 'read-aborted', callID: 'read-aborted', sessionID: 'session', messageID: 'step',
            state: { status: 'error', input: { filePath: '/project/a.ts' }, error: 'Interrupted', errorSource: 'local', time: { start: 1, end: 2 } },
        };
        const entry = turnEntry([
            assistant('step', [textPart('a', 'Let me check'), interruptedTool], 'unknown', { type: 'aborted', message: 'aborted' }),
        ]);
        const expanded = build(entry);
        expect(expanded[1]).toMatchObject({ kind: 'turn-fold', settled: true, activityExpanded: true });
        expect(expanded.map((row) => row.kind)).toEqual(['turn-head', 'turn-fold', 'turn-message', 'turn-message']);

        const collapsed = build(entry, { expandedTurns: new Map([['user', false]]) });
        expect(keys(collapsed)).toEqual(['turn:user', 'fold:user']);
    });

    test('the latest failed turn defaults to expanded with its error visible after trailing activity, and hides tool-calls narration when collapsed', () => {
        const entry = turnEntry([
            assistant('stage', [readPart('read0'), textPart('a', 'Stage reply'), readPart('read1')], 'tool-calls'),
            assistant('error', [], 'error', { type: 'stream', message: 'stream ended' }),
        ], 'user');
        const expanded = build(entry);
        expect(expanded[1]).toMatchObject({ kind: 'turn-fold', settled: true, activityExpanded: true });
        expect(expanded.map((row) => row.kind)).toEqual(['turn-head', 'turn-fold', 'turn-message', 'turn-message', 'turn-message', 'turn-message']);
        expect(expanded[expanded.length - 1]).toMatchObject({ messageId: 'error', replyOnly: true, slice: { endsMessage: true } });

        const collapsed = build(entry, { expandedTurns: new Map([['user', false]]) });
        expect(collapsed.map((row) => row.kind)).toEqual(['turn-head', 'turn-fold', 'turn-message']);
        expect(collapsed[2]).toMatchObject({ messageId: 'error', replyOnly: true, slice: { endsMessage: true } });
    });

    test('a manual stop does not keep an empty error row in either expanded or collapsed state', () => {
        const entry = turnEntry([
            assistant('stage', [textPart('a', 'Stage reply')], 'tool-calls'),
            assistant('stop', [readPart('read1')], 'tool-calls', { type: 'aborted', message: 'aborted' }),
        ], 'user');
        const expanded = build(entry);
        expect(keys(expanded)).toEqual(['turn:user', 'fold:user', 'step:stage', 'step:stop']);

        const collapsed = build(entry, { expandedTurns: new Map([['user', false]]) });
        expect(keys(collapsed)).toEqual(['turn:user', 'fold:user']);
    });

    test('an interrupted turn with edited files appends turn-changed-files in both expanded and collapsed states, unlike a stop finish', () => {
        const interrupted = turnEntry([
            assistant('stage', [editPart('e1'), editPart('e2')], 'tool-calls'),
            { info: { id: 'end', role: 'idle', sessionID: 'session', outcome: 'interrupted', time: { created: 4 } }, parts: [] },
        ]);
        const expanded = build(interrupted);
        expect(expanded.map((row) => row.kind)).toEqual(['turn-head', 'turn-fold', 'turn-group', 'turn-changed-files']);
        expect(expanded[3]).toMatchObject({
            kind: 'turn-changed-files',
            files: [{ file: '/project/a.ts', additions: 4, deletions: 2, inTurnDiff: true }],
        });

        const collapsed = build(interrupted, { expandedTurns: new Map([['user', false]]) });
        expect(keys(collapsed)).toEqual(['turn:user', 'fold:user', 'changed-files:user']);

        const normal = turnEntry([
            assistant('stage', [editPart()], 'tool-calls'),
            assistant('answer', [textPart('b', 'Done')], 'stop'),
        ]);
        expect(build(normal).some((row) => row.kind === 'turn-changed-files')).toBe(false);
    });

    test('a retrying turn with a SessionRetry overlay stays unsettled and does not flash turn-changed-files', () => {
        const retrying = turnEntry([
            assistant('stage', [editPart()], 'tool-calls', { type: 'retry', name: 'SessionRetry', message: 'Retrying' }),
        ]);
        const rows = build(retrying, { runningTurnId: null, finishedTurnId: null });
        expect(rows.some((row) => row.kind === 'turn-fold')).toBe(false);
        expect(rows.some((row) => row.kind === 'turn-changed-files')).toBe(false);
    });

    test('a plain final answer never grows a fold header', () => {
        const entry = turnEntry([assistant('answer', [textPart('a', 'Done')], 'stop')]);
        const rows = build(entry);
        expect(keys(rows)).toEqual(['turn:user', 'step:answer']);
    });
});

describe('buildTimelineRows row reuse', () => {
    test('returns the previous rows when nothing changed', () => {
        const entry = turnEntry([assistant('answer', [textPart('a', 'Done')], 'stop')]);
        const first = build(entry);
        expect(build(entry, {}, first)).toBe(first);
    });

    test('a changed group replaces the turn-group row', () => {
        const entry = turnEntry([assistant('m', [textPart('a', 'A'), readPart('read1'), readPart('read2')], 'tool-calls')]);
        const standard = build(entry, { runningTurnId: 'user' });
        const updated = build(
            turnEntry([assistant('m', [textPart('a', 'A'), readPart('read1'), readPart('read2'), readPart('read3')], 'tool-calls')]),
            { runningTurnId: 'user' },
            standard,
        );
        expect(standard[3]).toMatchObject({ kind: 'turn-group', groupKey: 'm:read1', stepCount: 2 });
        expect(updated[3]).toMatchObject({ kind: 'turn-group', groupKey: 'm:read1', stepCount: 3 });
        expect(updated[3]).not.toBe(standard[3]);
    });

    test('toggling a live group preview and closed state follows group expansion keys', () => {
        const tools = Array.from({ length: 10 }, (_, index) => bashPart(`b-${index + 1}`));
        const entry = turnEntry([assistant('m', tools, 'tool-calls')]);
        const preview = build(entry, { runningTurnId: 'user' });
        expect(preview[1]).toMatchObject({ kind: 'turn-group', view: 'preview', earlierSteps: 3 });

        const all = build(entry, {
            runningTurnId: 'user',
            expandedTurns: new Map([[groupPreviewAllKey('user', 'm:b-1'), true]]),
        });
        expect(all[1]).toMatchObject({ kind: 'turn-group', view: 'all', earlierSteps: 0 });
        expect(all.filter((row) => row.kind === 'turn-message' && row.groupKey)).toHaveLength(10);

        const closed = build(entry, {
            runningTurnId: 'user',
            expandedTurns: new Map([
                [groupPreviewAllKey('user', 'm:b-1'), true],
                [groupExpansionKey('user', 'm:b-1'), false],
            ]),
        });
        expect(closed[1]).toMatchObject({ kind: 'turn-group', view: 'closed', earlierSteps: 0 });
        expect(closed.filter((row) => row.kind === 'turn-message' && row.groupKey)).toHaveLength(0);

        const reopened = build(entry, {
            runningTurnId: 'user',
            expandedTurns: new Map([
                [groupPreviewAllKey('user', 'm:b-1'), true],
                [groupExpansionKey('user', 'm:b-1'), true],
            ]),
        });
        expect(reopened[1]).toMatchObject({ kind: 'turn-group', view: 'all', earlierSteps: 0 });

        const withNewStepStillClosed = build(
            turnEntry([assistant('m', [...tools, bashPart('b-11')], 'tool-calls')]),
            {
                runningTurnId: 'user',
                expandedTurns: new Map([
                    [groupPreviewAllKey('user', 'm:b-1'), true],
                    [groupExpansionKey('user', 'm:b-1'), false],
                ]),
            },
        );
        expect(withNewStepStillClosed[1]).toMatchObject({ kind: 'turn-group', view: 'closed', stepCount: 11 });

        const settledWithPreviewOnly = build(
            turnEntry([assistant('m', tools, 'tool-calls'), assistant('ans', [textPart('t', 'Done')], 'stop')]),
            {
                expandedTurns: new Map([
                    ['user', true],
                    [groupPreviewAllKey('user', 'm:b-1'), true],
                ]),
            },
        );
        expect(settledWithPreviewOnly[1]).toMatchObject({ kind: 'turn-group', view: 'closed' });

        const deepExpanded = build(
            turnEntry([
                assistant('m0', [editPart('e1'), editPart('e2')], 'tool-calls'),
                assistant('m1', [bashPart('b1'), bashPart('b2')], 'tool-calls'),
                assistant('ans', [textPart('t', 'Done')], 'stop'),
            ]),
            {
                expandedTurns: new Map([
                    ['user', true],
                    [turnDeepExpansionKey('user'), true],
                    [groupExpansionKey('user', 'm1:b1'), false],
                ]),
            },
        );
        const deepGroups = deepExpanded.filter((row): row is Extract<TimelineRow, { kind: 'turn-group' }> => row.kind === 'turn-group');
        expect(deepGroups.map((group) => group.view)).toEqual(['all', 'closed']);
    });

    test('a command group that absorbs a short trailing lookup preserves the first group toggle state', () => {
        const entry = turnEntry([
            assistant('m0', [bashPart('b1'), bashPart('b2')], 'tool-calls'),
            assistant('m1', [readPart('r1')], 'tool-calls'),
            assistant('ans', [textPart('t', 'Done')], 'stop'),
        ]);
        const rows = build(entry, {
            expandedTurns: new Map([
                ['user', true],
                [groupExpansionKey('user', 'm0:b1'), true],
                [groupExpansionKey('user', 'm1:r1'), false],
            ]),
        });
        const group = rows.find((row) => row.kind === 'turn-group');
        expect(group).toMatchObject({ groupKey: 'm0:b1', view: 'all', stepCount: 3 });
    });

    test('a changed running-detail flag creates a new segment row', () => {
        const entry = turnEntry([assistant('step', [readPart()], 'tool-calls')]);
        const first = build(entry, { activityRenderMode: 'compact', runningTurnId: 'user' });
        const previous = first.map((row) => row.kind === 'turn-activity-group' ? { ...row, runningDetail: undefined } : row);
        const rebuilt = build(entry, { activityRenderMode: 'compact', runningTurnId: 'user' }, previous);
        expect(rebuilt[1]).not.toBe(previous[1]);
        expect(rebuilt[1]).toMatchObject({ runningDetail: true });
    });

    test('expanding and collapsing a settled turn replaces the rows that changed', () => {
        const entry = turnEntry([
            assistant('stage', [readPart(), textPart('a', 'Stage reply')], 'tool-calls'),
            assistant('answer', [textPart('b', 'Done')], 'stop'),
        ]);
        const collapsed = build(entry);
        const expanded = build(entry, { expandedTurns: new Map([['user', true]]) }, collapsed);
        const recollapsed = build(entry, {}, expanded);
        expect(expanded.some((row) => row.kind === 'turn-message' && row.messageId === 'stage')).toBe(true);
        expect(keys(recollapsed)).toEqual(keys(collapsed));
        expect(recollapsed[2]).not.toBe(expanded[2]);
    });

    test('selection and comment protection keeps rows past window limits, defers group merge, and defers auto-collapse', () => {
        const groups = turnEntry([
            assistant('m0', [editPart('e0-1'), editPart('e0-2')], 'tool-calls'),
            assistant('m1', [bashPart('b1-1'), bashPart('b1-2')], 'tool-calls'),
            assistant('m2', [editPart('e2-1'), editPart('e2-2')], 'tool-calls'),
            assistant('m3', [bashPart('b3-1'), bashPart('b3-2')], 'tool-calls'),
            assistant('m4', [editPart('e4-1'), editPart('e4-2')], 'tool-calls'),
            assistant('m5', [bashPart('b5-1'), bashPart('b5-2')], 'tool-calls'),
            assistant('m6', [editPart('e6-1'), editPart('e6-2')], 'tool-calls'),
            assistant('m7', Array.from({ length: 10 }, (_, index) => bashPart(`lb-${index + 1}`)), 'tool-calls'),
        ]);
        const heldRows = build(groups, {
            runningTurnId: 'user',
            protectedRowKeys: new Set(['std-group:user:m0:e0-1', 'step:m7:lb-2:0']),
        });
        expect(heldRows.some((row) => row.kind === 'turn-group' && row.groupKey === 'm0:e0-1')).toBe(true);
        expect(heldRows.some((row) => row.kind === 'turn-message' && row.key === 'step:m7:lb-2:0')).toBe(true);
        const liveGroup = heldRows.find((row) => row.kind === 'turn-group' && row.groupKey === 'm7:lb-1');
        expect(liveGroup).toMatchObject({ view: 'preview', earlierSteps: 2 });

        const settledWithHold = turnEntry([
            assistant('s0', [bashPart('sb1'), bashPart('sb2')], 'tool-calls'),
            assistant('s1', [readPart('sr1')], 'tool-calls'),
            assistant('ans', [textPart('t', 'Done')], 'stop'),
        ]);
        const deferred = build(settledWithHold, {
            protectedRowKeys: new Set(['step:s1']),
        });
        expect(deferred.find((row) => row.kind === 'turn-fold')).toMatchObject({ activityState: 'all', settled: true });
        expect(deferred.filter((row) => row.kind === 'turn-group')).toHaveLength(1);
        expect(deferred.some((row) => row.kind === 'turn-message' && row.key === 'step:s1')).toBe(true);

        const released = build(settledWithHold);
        expect(released.find((row) => row.kind === 'turn-fold')).toBeUndefined();
        expect(released.find((row) => row.kind === 'turn-group')).toMatchObject({ groupKey: 's0:sb1', stepCount: 3, view: 'closed' });

        const stagedReply = turnEntry([
            assistant('stage', [readPart('sr'), textPart('note', 'Let me check')], 'tool-calls'),
            assistant('ans', [textPart('t', 'Done')], 'stop'),
        ]);
        const collapsedBaseline = build(stagedReply);
        expect(collapsedBaseline.find((row) => row.kind === 'turn-fold')).toMatchObject({ activityState: 'collapsed', settled: true });
        const answerHeld = build(stagedReply, { protectedRowKeys: new Set(['step:ans']) });
        expect(answerHeld.find((row) => row.kind === 'turn-fold')).toMatchObject({ activityState: 'collapsed', settled: true });
        expect(answerHeld.some((row) => row.kind === 'turn-message' && row.key === 'step:ans')).toBe(true);
        const stageHeld = build(stagedReply, { protectedRowKeys: new Set(['step:stage']) });
        expect(stageHeld.find((row) => row.kind === 'turn-fold')).toMatchObject({ activityState: 'all', settled: true });
    });

    test('keeps a protected child step visible when its group closes, unless manually closed', () => {
        const entry = turnEntry([
            assistant('g', [bashPart('b1'), bashPart('b2')], 'tool-calls'),
            assistant('ans', [textPart('t', 'Done')], 'stop'),
        ]);
        const held = build(entry, { protectedRowKeys: new Set(['step:g:b1:0']) });
        expect(held.some((row) => row.kind === 'turn-message' && row.key === 'step:g:b1:0')).toBe(true);
        const manualClosed = build(entry, {
            protectedRowKeys: new Set(['step:g:b1:0']),
            expandedTurns: new Map([['group:user:g:b1', false]]),
        });
        expect(manualClosed.some((row) => row.kind === 'turn-message' && row.key === 'step:g:b1:0')).toBe(false);
    });

    test('places trailing error rows after a collapsed group, numbers split prose slices globally, and marks lastInGroup', () => {
        const errored: ChatMessageEntry = {
            info: {
                id: 'err', sessionID: 'session', role: 'assistant', time: { created: 2, completed: 3 },
                modelID: 'model', providerID: 'provider', agent: 'build',
                cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
                finish: 'error',
                error: { type: 'UnknownError', message: 'boom' },
            },
            parts: [textPart('t0', 'Working'), readPart('r1'), readPart('r2')],
        };
        const errRows = build(turnEntry([errored]), { expandedTurns: new Map([['user', true]]) });
        const groupIdx = errRows.findIndex((row) => row.kind === 'turn-group');
        const errIdx = errRows.findIndex((row) => row.kind === 'turn-message' && row.key === 'step:err:__end__');
        expect(groupIdx).toBeGreaterThan(-1);
        expect(errIdx).toBeGreaterThan(groupIdx);

        const split = turnEntry([
            assistant('m', [textPart('a', 'First'), readPart('r1'), readPart('r2'), textPart('b', 'Second')], 'stop'),
        ]);
        const closedSplit = build(split, { expandedTurns: new Map([['user', true]]) });
        const proseRows = closedSplit.filter((row): row is Extract<TimelineRow, { kind: 'turn-message' }> => row.kind === 'turn-message');
        expect(proseRows.map((row) => `${row.slice?.index}/${row.slice?.count}`)).toEqual(['0/2', '1/2']);

        const openSplit = build(split, { expandedTurns: new Map([['user', true], ['group:user:m:r1', true]]) });
        const stepRows = openSplit.filter((row): row is Extract<TimelineRow, { kind: 'turn-message' }> => row.kind === 'turn-message' && row.groupKey === 'm:r1');
        expect(stepRows.map((row) => Boolean(row.lastInGroup))).toEqual([false, true]);
    });

    test('keeps consecutive background command completion notices in a single row beyond PARTS_PER_ROW in standard and compact modes', () => {
        const notices: ToolPart[] = Array.from({ length: 28 }, (_, index) => ({
            type: 'tool',
            id: `bg-notice-${index}`,
            callID: `bg-notice-${index}`,
            tool: 'pialo-session-notice',
            sessionID: 'session',
            messageID: 'm',
            state: {
                status: 'completed',
                input: {},
                output: `Background command bg-${index} exited.`,
                metadata: {
                    pialoSessionNotice: {
                        kind: 'background-command-completion',
                        status: index % 5 === 0 ? 'failed' : 'exited',
                        commandId: `bg-${index}`,
                        text: `Background command bg-${index} exited.`,
                    },
                },
                time: { start: 1, end: 2 },
            },
        }));
        const entry = turnEntry([
            assistant('m', [textPart('intro', 'Started'), ...notices, textPart('outro', 'Finished')], 'stop'),
        ]);
        const standardRows = build(entry, { activityRenderMode: 'standard', expandedTurns: new Map([['user', true]]) })
            .filter((row): row is Extract<TimelineRow, { kind: 'turn-message' }> => row.kind === 'turn-message');
        expect(standardRows).toHaveLength(3);
        expect(standardRows[1]?.slice?.from?.partId).toBe('bg-notice-0');
        expect(standardRows[1]?.slice?.to?.partId).toBe('outro');

        const compactRows = build(entry, { activityRenderMode: 'compact', expandedTurns: new Map([['user', true]]) })
            .filter((row): row is Extract<TimelineRow, { kind: 'turn-message' }> => row.kind === 'turn-message');
        expect(compactRows).toHaveLength(2);
        expect(compactRows[0]?.slice?.from).toBeUndefined();
        expect(compactRows[0]?.slice?.to?.partId).toBe('outro');
        expect(compactRows[1]?.slice?.from?.partId).toBe('outro');
    });
});
