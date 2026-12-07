import { describe, expect, test } from 'bun:test';
import type { AssistantMessage, Part, TextPart, ToolPart } from '@/lib/pi/model';
import { answerChunkCuts } from './answerChunks';
import { bracketMathBlocks } from '@/components/chat/markdown/mathBlocks';
import { projectTurnRecords } from './projectTurnRecords';
import { attachSyntheticContext } from '../attachSyntheticContext';
import { foldedDividerKey } from './foldedReplyDividers';
import { buildTimelineRows, type TimelineRow, type TimelineRowsOptions } from './timelineRows';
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
const groupRows = (rows: TimelineRow[]) => rows.filter((row) => row.kind === 'turn-activity-group');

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
    test('standard collects initial steps into a leading live-activity row until the first visible content arrives', () => {
        const entry = turnEntry([assistant('step', [readPart()], 'tool-calls')]);
        const rows = build(entry, { runningTurnId: 'user' });
        expect(keys(rows)).toEqual(['turn:user', 'live-activity:user:leading']);
        expect(rows[1]).toMatchObject({
            kind: 'turn-live-activity',
            position: 'leading',
            anchorKey: 'leading',
        });
        expect(rows.some((row) => row.kind === 'turn-fold' || row.kind === 'turn-activity-group')).toBe(false);
    });

    test('standard keeps visible error messages outside leading live-activity', () => {
        const entry = turnEntry([
            assistant('err', [readPart()], 'error', { type: 'stream', message: 'stream failed' }),
        ]);
        const rows = build(entry, { runningTurnId: 'user' });
        expect(keys(rows)).toEqual(['turn:user', 'live-activity:user:leading', 'step:err']);
        expect(messageRow(rows, 'err')).toMatchObject({ replyOnly: true });
    });

    test('standard folds the steps above the first content into the leading segment and keeps reply-only content', () => {
        const entry = turnEntry([assistant('step', [readPart(), textPart('a', 'A')], 'tool-calls')]);
        const rows = build(entry, { runningTurnId: 'user' });
        expect(keys(rows)).toEqual(['turn:user', 'group:user:leading', 'step:step']);
        expect(messageRow(rows, 'step')).toMatchObject({ replyOnly: true });
        expect(groupRows(rows)[0]?.runningDetail).toBeUndefined();
    });

    test('standard collects trailing steps after the latest content inside one message into a trailing live-activity row', () => {
        const entry = turnEntry([assistant('m', [
            textPart('a', 'A'), readPart('read1'), textPart('b', 'B'), readPart('read2'),
        ], 'tool-calls')]);
        const rows = build(entry, { runningTurnId: 'user' });
        expect(keys(rows)).toEqual(['turn:user', 'step:m', 'live-activity:user:m:b']);
        const row = messageRow(rows, 'm');
        expect(row).toMatchObject({ replyOnly: true });
        expect(row.foldedDividers?.get(foldedDividerKey('m', 'b'))).toBeDefined();
        expect(rows[2]).toMatchObject({
            kind: 'turn-live-activity',
            position: 'trailing',
            anchorKey: 'm:b',
        });
    });

    test('standard keeps earlier messages reply-only and moves trailing steps across messages into live-activity', () => {
        const entry = turnEntry([
            assistant('m0', [textPart('a', 'A')], 'tool-calls'),
            assistant('m1', [readPart('read1'), textPart('b', 'B')], 'tool-calls'),
            assistant('m2', [readPart('read2')], 'tool-calls'),
        ]);
        const rows = build(entry, { runningTurnId: 'user' });
        expect(keys(rows)).toEqual(['turn:user', 'step:m0', 'step:m1', 'live-activity:user:m1:b']);
        expect(messageRow(rows, 'm0')).toMatchObject({ replyOnly: true });
        expect(messageRow(rows, 'm1')).toMatchObject({ replyOnly: true });
        expect(rows[3]).toMatchObject({
            kind: 'turn-live-activity',
            position: 'trailing',
            anchorKey: 'm1:b',
        });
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

    test('a file attachment anchors at its position and trails later steps into live-activity', () => {
        const entry = turnEntry([assistant('m', [
            filePart('f'), readPart('read1'), textPart('a', 'A'), readPart('read2'),
        ], 'tool-calls')]);
        const rows = build(entry, { runningTurnId: 'user' });
        expect(keys(rows)).toEqual(['turn:user', 'step:m', 'live-activity:user:m:a']);
        const row = messageRow(rows, 'm');
        expect(row).toMatchObject({ replyOnly: true });
        expect(row.foldedDividers?.get(foldedDividerKey('m', 'a'))).toBeDefined();
    });

    test('standard places trailing non-user-aborted error messages after live-activity', () => {
        const error = { type: 'error', name: 'ToolError', message: 'Boom', status: 500 };
        const entry = turnEntry([
            assistant('m0', [textPart('a', 'Working')], 'tool-calls'),
            assistant('m1', [readPart('read1')], 'tool-calls'),
            assistant('m2', [readPart('read2')], 'error', error),
        ]);
        const rows = build(entry, { runningTurnId: 'user' });
        expect(keys(rows)).toEqual(['turn:user', 'step:m0', 'live-activity:user:m0:a', 'step:m2']);
        expect(messageRow(rows, 'm2')).toMatchObject({ replyOnly: true });
    });

    test('detailed keeps every step and content open without summaries', () => {
        const entry = turnEntry([
            assistant('m0', [readPart('read1')], 'tool-calls'),
            assistant('m1', [readPart('read2'), textPart('a', 'A')], 'tool-calls'),
        ]);
        const rows = build(entry, { activityRenderMode: 'detailed', runningTurnId: 'user' });
        expect(keys(rows)).toEqual(['turn:user', 'step:m0', 'step:m1']);
        expect(rows.some((row) => row.kind === 'turn-fold' || row.kind === 'turn-activity-group' || row.kind === 'turn-live-activity')).toBe(false);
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

    test('a settled tool-only turn keeps just the total summary', () => {
        const entry = turnEntry([assistant('step', [readPart()], 'tool-calls')]);
        const rows = build(entry, { finishedTurnId: 'user' });
        expect(keys(rows)).toEqual(['turn:user', 'fold:user']);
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

    test('standard expansion shows segment summaries and every content-bearing message', () => {
        const entry = turnEntry([
            assistant('m0', [readPart('read0')], 'tool-calls'),
            assistant('m1', [textPart('a', 'A'), readPart('read1')], 'tool-calls'),
            assistant('answer', [textPart('b', 'Done')], 'stop'),
        ]);
        const expanded = build(entry, { expandedTurns: new Map([['user', true]]) });
        expect(keys(expanded)).toEqual(['turn:user', 'fold:user', 'group:user:leading', 'step:m1', 'step:answer']);
        expect(expanded[1]).toMatchObject({ kind: 'turn-fold', activityExpanded: true });
        expect(messageRow(expanded, 'm1')).toMatchObject({ replyOnly: true });
        expect(messageRow(expanded, 'm1').foldedDividers?.get(foldedDividerKey('answer', 'b'))).toBeDefined();
        expect(messageRow(expanded, 'answer')).toMatchObject({ final: true, replyOnly: true });
    });

    test('compact expansion matches standard expansion', () => {
        const entry = stageAndAnswer();
        const standard = build(entry, { expandedTurns: new Map([['user', true]]) });
        const compact = build(entry, { activityRenderMode: 'compact', expandedTurns: new Map([['user', true]]) });
        expect(keys(compact)).toEqual(keys(standard));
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
                activityRenderMode === 'detailed'
                    ? ['turn:user', 'fold:user', 'step:step']
                    : ['turn:user', 'fold:user', 'group:user:leading'],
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
        expect(keys(expanded)).toEqual(['turn:user', 'fold:user', 'step:step', 'group:user:trailing']);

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
        expect(keys(expanded)).toEqual(['turn:user', 'fold:user', 'group:user:leading', 'step:stage', 'group:user:trailing', 'step:error']);
        expect(messageRow(expanded, 'error')).toMatchObject({ replyOnly: true });

        const collapsed = build(entry, { expandedTurns: new Map([['user', false]]) });
        expect(keys(collapsed)).toEqual(['turn:user', 'fold:user', 'step:error']);
        expect(messageRow(collapsed, 'error')).toMatchObject({ replyOnly: true });
    });

    test('a manual stop does not keep an empty error row in either expanded or collapsed state', () => {
        const entry = turnEntry([
            assistant('stage', [textPart('a', 'Stage reply')], 'tool-calls'),
            assistant('stop', [readPart('read1')], 'tool-calls', { type: 'aborted', message: 'aborted' }),
        ], 'user');
        const expanded = build(entry);
        expect(keys(expanded)).toEqual(['turn:user', 'fold:user', 'step:stage', 'group:user:trailing']);

        const collapsed = build(entry, { expandedTurns: new Map([['user', false]]) });
        expect(keys(collapsed)).toEqual(['turn:user', 'fold:user']);
    });

    test('an interrupted turn with edited files appends turn-changed-files in both expanded and collapsed states, unlike a stop finish', () => {
        const interrupted = turnEntry([
            assistant('stage', [editPart()], 'tool-calls'),
            { info: { id: 'end', role: 'idle', sessionID: 'session', outcome: 'interrupted', time: { created: 4 } }, parts: [] },
        ]);
        const expanded = build(interrupted);
        expect(keys(expanded)).toEqual(['turn:user', 'fold:user', 'group:user:leading', 'changed-files:user']);
        expect(expanded[3]).toMatchObject({
            kind: 'turn-changed-files',
            files: [{ file: '/project/a.ts', additions: 2, deletions: 1, inTurnDiff: true }],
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

    test('a changed group or reply-only flag replaces the live-activity row', () => {
        const entry = turnEntry([assistant('m', [textPart('a', 'A'), readPart('read1')], 'tool-calls')]);
        const standard = build(entry, { runningTurnId: 'user' });
        const updated = build(
            turnEntry([assistant('m', [textPart('a', 'A'), readPart('read1'), readPart('read2')], 'tool-calls')]),
            { runningTurnId: 'user' },
            standard,
        );
        expect(standard[2]).toMatchObject({ kind: 'turn-live-activity', anchorKey: 'm:a' });
        expect(updated[2]).toMatchObject({ kind: 'turn-live-activity', anchorKey: 'm:a' });
        expect(updated[2]).not.toBe(standard[2]);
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
        expect(keys(expanded)).toContain('step:stage');
        expect(keys(recollapsed)).toEqual(keys(collapsed));
        expect(recollapsed[2]).not.toBe(expanded[2]);
    });
});
