import { expect, test } from 'bun:test';
import type { AssistantMessage, Metadata, Part, ReasoningPart, TextPart, ToolPart } from '@/lib/pi/model';
import { projectTurnRecords } from './projectTurnRecords';
import { estimateTimelineRowSize, type RowSizeMetrics } from './rowSizeEstimate';
import { buildTimelineRows, type TimelineRow, type TimelineRowsOptions } from './timelineRows';
import type { TimelineEntry } from './timelineEntries';
import type { ChatMessageEntry } from './types';

const metrics: RowSizeMetrics = { columnWidth: 360, lineHeight: 36, showReasoningTraces: true };

const text = (id: string, value: string): TextPart => ({ type: 'text', id, text: value, sessionID: 'session', messageID: 'message', time: { start: 1, end: 2 } });
const reasoning = (id: string, value: string): ReasoningPart => ({ type: 'reasoning', id, text: value, sessionID: 'session', messageID: 'message', time: { start: 1, end: 2 } });
const tool = (id: string, name: string, metadata: Metadata = {}): ToolPart => ({
    type: 'tool', tool: name, id, callID: id, sessionID: 'session', messageID: 'message',
    state: { status: 'completed', input: {}, output: '', metadata, time: { start: 1, end: 2 } },
});

const assistant = (id: string, parts: Part[]): ChatMessageEntry => {
    const info: AssistantMessage = {
        id, sessionID: 'session', role: 'assistant', time: { created: 2, completed: 3 },
        modelID: 'model', providerID: 'provider', agent: 'build',
        cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, finish: 'stop',
    };
    return { info, parts };
};

const options = (overrides: Partial<TimelineRowsOptions> = {}): TimelineRowsOptions => ({
    activityRenderMode: 'detailed',
    runningTurnId: 'user',
    expandedTurns: new Map(),
    showReasoningTraces: true,
    ...overrides,
});

const rowsOf = (messages: ChatMessageEntry[], prompt = 'Explain', overrides: Partial<TimelineRowsOptions> = {}): TimelineRow[] => {
    const turn = projectTurnRecords([
        { info: { id: 'user', sessionID: 'session', role: 'user', time: { created: 1 } }, parts: prompt ? [text('prompt', prompt)] : [] },
        ...messages,
    ]).turns[0]!;
    const entry: TimelineEntry = { kind: 'turn', key: `turn:${turn.turnId}`, turn, isLastTurn: true };
    return buildTimelineRows([entry], options(overrides), []);
};

type MessageRow = Extract<TimelineRow, { kind: 'turn-message' }>;
const messageRow = (rows: TimelineRow[], messageId: string): MessageRow => {
    const row = rows.find((candidate): candidate is MessageRow => (
        candidate.kind === 'turn-message' && candidate.messageId === messageId
    ));
    if (!row) throw new Error(`Missing message row ${messageId}`);
    return row;
};

test('a tool step is one line, and reasoning the model kept to itself adds nothing', () => {
    const rows = rowsOf([
        assistant('step', [reasoning('hidden', ''), tool('shell', 'shell')]),
        assistant('answer', [text('done', 'Done.')]),
    ]);
    expect(estimateTimelineRowSize(messageRow(rows, 'step'), metrics)).toBe(36);
});

test('reasoning shown and each tool add a line', () => {
    const rows = rowsOf([
        assistant('step', [reasoning('thought', 'Looking at the file first.'), tool('read', 'read'), tool('grep', 'grep')]),
        assistant('answer', [text('done', 'Done.')]),
    ]);
    expect(estimateTimelineRowSize(messageRow(rows, 'step'), metrics)).toBe(108);
});

test('a patch across many files grows with the rows of files it lists', () => {
    const files = (count: number) => ({ files: Array.from({ length: count }, (_, index) => ({ filePath: `/f${index}.ts` })) });
    const rows = rowsOf([
        assistant('one', [tool('p1', 'patch', files(1))]),
        assistant('many', [tool('p15', 'patch', files(15))]),
        assistant('answer', [text('done', 'Done.')]),
    ]);
    const one = estimateTimelineRowSize(messageRow(rows, 'one'), metrics)!;
    const many = estimateTimelineRowSize(messageRow(rows, 'many'), metrics)!;
    expect(one).toBeLessThan(60);
    expect(many).toBeGreaterThan(one + 80);
});

test('text grows with its length at the column width', () => {
    const short = estimateTimelineRowSize(messageRow(rowsOf([assistant('a', [tool('t', 'shell')]), assistant('b', [text('x', 'Short.')])]), 'b'), metrics)!;
    const long = estimateTimelineRowSize(messageRow(rowsOf([assistant('a', [tool('t', 'shell')]), assistant('b', [text('x', 'Word '.repeat(400))])]), 'b'), metrics)!;
    // 2000 characters at about 45 a line are some 45 lines of 26 px.
    expect(long - short).toBeGreaterThan(1000);
    expect(long - short).toBeLessThan(1400);
});

test('a prompt with nothing of its own is a thin row', () => {
    const rows = rowsOf([assistant('answer', [text('done', 'Done.')])], '');
    expect(estimateTimelineRowSize(rows[0]!, metrics)).toBe(40);
});

test('nothing is estimated before the column has a width', () => {
    const rows = rowsOf([assistant('answer', [text('done', 'Done.')])]);
    expect(estimateTimelineRowSize(rows[0]!, { ...metrics, columnWidth: 0 })).toBeUndefined();
});

test('reasoning always folds to one line in row size estimates', () => {
    const rows = rowsOf([
        assistant('step', [reasoning('thought', 'Thinking it through. '.repeat(40)), tool('shell', 'shell')]),
        assistant('answer', [text('done', 'Done.')]),
    ]);
    expect(estimateTimelineRowSize(messageRow(rows, 'step'), metrics)).toBe(72);
});

test('live activity estimates each step and caps at desktop and mobile limits', () => {
    const few = rowsOf([assistant('m', [tool('t1', 'read'), tool('t2', 'grep')])], 'Explain', { activityRenderMode: 'standard' });
    const fewRow = few.find((row) => row.kind === 'turn-live-activity');
    if (!fewRow) throw new Error('Missing live-activity row');
    expect(estimateTimelineRowSize({ ...fewRow, gapBelow: false }, metrics)).toBe(72);
    expect(estimateTimelineRowSize({ ...fewRow, gapBelow: true }, metrics)).toBe(80);

    const manyTools = Array.from({ length: 20 }, (_, index) => tool(`t${index}`, 'read'));
    const many = rowsOf([assistant('m', manyTools)], 'Explain', { activityRenderMode: 'standard' });
    const manyRow = many.find((row) => row.kind === 'turn-live-activity');
    if (!manyRow) throw new Error('Missing live-activity row');
    expect(estimateTimelineRowSize({ ...manyRow, gapBelow: false }, { ...metrics, lineHeight: 32 })).toBe(540);
    expect(estimateTimelineRowSize({ ...manyRow, gapBelow: false }, { ...metrics, lineHeight: 36 })).toBe(420);
    expect(estimateTimelineRowSize({ ...manyRow, gapBelow: true }, { ...metrics, lineHeight: 36 })).toBe(428);
});

test('an expanded segment summary sits above the content that follows it', () => {
    const messages = [assistant('stage', [text('stage-text', 'Stage reply'), tool('bash', 'bash')]), assistant('answer', [text('final-text', 'Done')])];
    const expanded = { expandedTurns: new Map([['user', true]]) };
    const standard = messageRow(rowsOf(messages, 'Explain', { activityRenderMode: 'standard', ...expanded }), 'answer');
    const detailed = messageRow(rowsOf(messages, 'Explain', { ...expanded }), 'answer');
    expect(estimateTimelineRowSize(standard, metrics)! - estimateTimelineRowSize(detailed, metrics)!).toBe(34);
});

test('a collapsed final answer estimates only its visible content', () => {
    const messages = [assistant('answer', [reasoning('thought', 'Long hidden thinking. '.repeat(100)), text('final-text', 'Done')])];
    const collapsed = messageRow(rowsOf(messages, 'Explain', { activityRenderMode: 'standard', runningTurnId: null }), 'answer');
    const answerOnly = messageRow(rowsOf([assistant('answer', [text('final-text', 'Done')])]), 'answer');
    expect(collapsed.replyOnly).toBe(true);
    expect(estimateTimelineRowSize(collapsed, metrics))
        .toBe(estimateTimelineRowSize(answerOnly, metrics));
});

test('a turn-changed-files row gets a positive height estimate', () => {
    const turn = projectTurnRecords([
        { info: { id: 'user', sessionID: 'session', role: 'user', time: { created: 1 } }, parts: [text('prompt', 'Edit')] },
        {
            info: {
                id: 'step', sessionID: 'session', role: 'assistant', time: { created: 2, completed: 3 },
                modelID: 'model', providerID: 'provider', agent: 'build',
                cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, finish: 'tool-calls',
            },
            parts: [tool('edit', 'edit', { filediff: { file: '/f.ts', additions: 1, deletions: 0 } })],
        },
        { info: { id: 'end', sessionID: 'session', role: 'idle', outcome: 'interrupted', time: { created: 4 } }, parts: [] },
    ]).turns[0]!;
    const entry: TimelineEntry = { kind: 'turn', key: `turn:${turn.turnId}`, turn, isLastTurn: true };
    const rows = buildTimelineRows([entry], options({ activityRenderMode: 'standard', runningTurnId: null }), []);
    const changedFilesRow = rows.find((row) => row.kind === 'turn-changed-files');
    expect(changedFilesRow).toBeDefined();
    expect(estimateTimelineRowSize(changedFilesRow!, metrics)).toBeGreaterThan(0);
});

test('intermediate reply-only rows include their bottom block gap without widening final rows', () => {
    const body = 'Word '.repeat(300);
    const messages = [
        assistant('stage', [text('stage-text', body), tool('shell', 'shell')]),
        assistant('answer', [text('final-text', body)]),
    ];
    const expandedRows = rowsOf(messages, 'Explain', {
        activityRenderMode: 'standard',
        runningTurnId: null,
        expandedTurns: new Map([['user', true]]),
    });
    const collapsedRows = rowsOf(messages, 'Explain', {
        activityRenderMode: 'standard',
        runningTurnId: null,
    });
    const detailedRows = rowsOf(messages, 'Explain', {
        activityRenderMode: 'detailed',
        runningTurnId: null,
        expandedTurns: new Map([['user', true]]),
    });
    const expandedStage = estimateTimelineRowSize(messageRow(expandedRows, 'stage'), metrics)!;
    const detailedStage = estimateTimelineRowSize(messageRow(detailedRows, 'stage'), metrics)!;
    const expandedFinal = estimateTimelineRowSize(messageRow(expandedRows, 'answer'), metrics)!;
    const collapsedFinal = estimateTimelineRowSize(messageRow(collapsedRows, 'answer'), metrics)!;
    // detailedStage has body + shell (36px), expandedStage is replyOnly so body + bottom gap (8px)
    expect(detailedStage - expandedStage).toBe(36 - 8);
    expect(expandedFinal - collapsedFinal).toBe(34);
});

test('a non-leading folded divider inside a message adds its top spacing to the estimate', () => {
    const messages = [
        assistant('answer', [
            text('first-text', 'First paragraph'),
            tool('shell', 'shell'),
            text('second-text', 'Second paragraph'),
        ]),
    ];
    const expanded = rowsOf(messages, 'Explain', {
        activityRenderMode: 'standard',
        runningTurnId: null,
        expandedTurns: new Map([['user', true]]),
    });
    const collapsed = rowsOf(messages, 'Explain', {
        activityRenderMode: 'standard',
        runningTurnId: null,
    });
    const expandedHeight = estimateTimelineRowSize(messageRow(expanded, 'answer'), metrics)!;
    const collapsedHeight = estimateTimelineRowSize(messageRow(collapsed, 'answer'), metrics)!;
    // leading text already precedes the divider, so divider adds 34px + 8px top padding
    expect(expandedHeight - collapsedHeight).toBe(42);
});

const heightOfAnswer = (body: string): number => {
    const rows = rowsOf([assistant('step', [tool('t', 'shell')]), assistant('answer', [text('x', body)])]);
    return estimateTimelineRowSize(messageRow(rows, 'answer'), metrics)!;
};

const vizFence = (info = 'pialo-visualize'): string => `\`\`\`${info}\n{"path":"/viz/chart.html"}\n\`\`\``;

test('a visualization fence reserves the height of a shown frame', () => {
    const plain = heightOfAnswer('Intro.\n\nOutro.');
    const withFrame = heightOfAnswer(`Intro.\n\n${vizFence()}\n\nOutro.`);

    expect(withFrame - plain).toBeGreaterThan(340);
    expect(withFrame - plain).toBeLessThan(380);
});

test('a literal fence stays a code block even with the visualization language', () => {
    const plain = heightOfAnswer('Intro.\n\nOutro.');
    const literal = heightOfAnswer(`Intro.\n\n${vizFence('pialo-visualize literal')}\n\nOutro.`);
    const frame = heightOfAnswer(`Intro.\n\n${vizFence()}\n\nOutro.`);

    expect(literal - plain).toBeLessThan(120);
    expect(frame - literal).toBeGreaterThan(250);
});

test('a fence with an unreadable ref stays a code block', () => {
    const plain = heightOfAnswer('Intro.\n\nOutro.');
    const broken = heightOfAnswer('Intro.\n\n```pialo-visualize\nnot json\n```\n\nOutro.');

    expect(broken - plain).toBeLessThan(120);
});

test('fences the renderer keeps as code are not estimated as frames', () => {
    const plain = heightOfAnswer('Intro.\n\nOutro.');
    const capitalLiteral = heightOfAnswer(`Intro.\n\n${vizFence('pialo-visualize Literal')}\n\nOutro.`);
    const quoted = heightOfAnswer('Intro.\n\n> ```pialo-visualize\n> {"path":"/viz/chart.html"}\n> ```\n\nOutro.');
    const listed = heightOfAnswer('Intro.\n\n- item\n\n  ```pialo-visualize\n  {"path":"/viz/chart.html"}\n  ```\n\nOutro.');

    for (const height of [capitalLiteral, quoted, listed]) {
        expect(height - plain).toBeLessThan(200);
    }
});

test('a code block after a visualization fence still counts its lines', () => {
    const frame = heightOfAnswer(`Intro.\n\n${vizFence()}\n\nOutro.`);
    const frameThenBash = heightOfAnswer(`Intro.\n\n${vizFence()}\n\n\`\`\`bash\nnpm test\nrun\n\`\`\`\n\nOutro.`);

    expect(frameThenBash - frame).toBeGreaterThan(60);
    expect(frameThenBash - frame).toBeLessThan(130);
});
