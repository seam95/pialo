import { describe, expect, test } from 'bun:test';
import type { TranscriptMessage } from '@pialo/contracts';
import type { Message, Part } from '@/lib/pi/model';
import { projectPiTranscript } from '@/lib/pi/projection';
import { attachSyntheticContext } from '../attachSyntheticContext';
import { projectTurnRecords } from './projectTurnRecords';
import { buildTimelineRows } from './timelineRows';
import type { ChatMessageEntry } from './types';

function createMessageEntry({
    id,
    role,
    createdAt,
    time,
}: {
    id: string;
    role: 'user' | 'assistant' | 'system';
    createdAt: number;
    time?: { completed?: number; responseCompleted?: number };
}): ChatMessageEntry {
    return {
        info: {
            id,
            role,
            time: { created: createdAt, ...time },
        } as Message,
        parts: [] as Part[],
    };
}

describe('projectTurnRecords', () => {
    test('keeps a notice before the first step in the prompt\'s turn', () => {
        const user = createMessageEntry({ id: 'u1', role: 'user', createdAt: 1 });
        const notice: ChatMessageEntry = {
            info: { id: 'n1', sessionID: 'ses_1', role: 'synthetic', time: { created: 2 }, text: 'wait', description: 'Waiting for quota reset' },
            parts: [],
        };

        const first = projectTurnRecords([user]);
        const projection = projectTurnRecords([user, notice], { previousProjection: first });

        expect(projection.turns).toHaveLength(1);
        expect(projection.turns[0]?.waitingNotices).toEqual([notice]);
        expect(projection.ungroupedMessageIds.size).toBe(0);
        expect(projection.turns[0]).not.toBe(first.turns[0]!);
    });

    test('leaves a notice after an answer between the turns', () => {
        const user = createMessageEntry({ id: 'u1', role: 'user', createdAt: 1 });
        const answer = createMessageEntry({ id: 'a1', role: 'assistant', createdAt: 2 });
        const notice: ChatMessageEntry = {
            info: { id: 'n1', sessionID: 'ses_1', role: 'synthetic', time: { created: 3 }, text: 'x', description: 'Loaded AGENTS.md' },
            parts: [],
        };

        const projection = projectTurnRecords([user, answer, notice]);

        expect(projection.turns[0]?.waitingNotices).toBeUndefined();
        expect([...projection.ungroupedMessageIds]).toEqual(['n1']);
    });

    test('counts a turn that ends on a tool call up to the last model response', () => {
        const user = createMessageEntry({ id: 'u1', role: 'user', createdAt: 1_000 });
        const firstStep = createMessageEntry({
            id: 'a1',
            role: 'assistant',
            createdAt: 2_000,
            time: { responseCompleted: 20_000 },
        });
        const lastStep = createMessageEntry({
            id: 'a2',
            role: 'assistant',
            createdAt: 21_000,
            time: { responseCompleted: 73_000 },
        });

        const projection = projectTurnRecords([user, firstStep, lastStep]);

        expect(projection.turns[0]?.durationMs).toBe(72_000);
    });

    test('leaves the duration unknown while the only response is still running', () => {
        const user = createMessageEntry({ id: 'u1', role: 'user', createdAt: 1_000 });
        const running = createMessageEntry({ id: 'a1', role: 'assistant', createdAt: 2_000 });

        const projection = projectTurnRecords([user, running]);

        expect(projection.turns[0]?.durationMs).toBeUndefined();
    });

    test('groups assistant replies under their parent user turn', () => {
        const user = createMessageEntry({ id: 'u1', role: 'user', createdAt: 1 });
        const assistant = createMessageEntry({ id: 'a1', role: 'assistant', createdAt: 2 });

        const projection = projectTurnRecords([user, assistant]);

        expect(projection.turns).toHaveLength(1);
        expect(projection.turns[0]?.turnId).toBe('u1');
        expect(projection.turns[0]?.assistantMessageIds).toEqual(['a1']);
        expect(projection.ungroupedMessageIds.size).toBe(0);
    });

    test('splits consecutive assistant replies across the user turns they follow', () => {
        const user1 = createMessageEntry({ id: 'u1', role: 'user', createdAt: 1 });
        const assistant1 = createMessageEntry({ id: 'a1', role: 'assistant', createdAt: 2 });
        const user2 = createMessageEntry({ id: 'u2', role: 'user', createdAt: 3 });
        const assistant2 = createMessageEntry({ id: 'a2', role: 'assistant', createdAt: 4 });

        const projection = projectTurnRecords([user1, assistant1, user2, assistant2]);

        expect(projection.turns).toHaveLength(2);
        expect(projection.turns[0]?.turnId).toBe('u1');
        expect(projection.turns[0]?.assistantMessageIds).toEqual(['a1']);
        expect(projection.turns[1]?.turnId).toBe('u2');
        expect(projection.turns[1]?.assistantMessageIds).toEqual(['a2']);
        expect(projection.ungroupedMessageIds.size).toBe(0);
    });

    test('does not render an assistant reply that arrives before any user turn', () => {
        // A page loaded from the middle of a session can start on an assistant
        // message; it has no turn to belong to and must not invent one.
        const orphan = createMessageEntry({ id: 'a0', role: 'assistant', createdAt: 1 });
        const user1 = createMessageEntry({ id: 'u1', role: 'user', createdAt: 2 });
        const assistant1 = createMessageEntry({ id: 'a1', role: 'assistant', createdAt: 3 });

        const projection = projectTurnRecords([orphan, user1, assistant1]);

        expect(projection.turns).toHaveLength(1);
        expect(projection.turns[0]?.turnId).toBe('u1');
        expect(projection.turns[0]?.assistantMessageIds).toEqual(['a1']);
        expect(projection.ungroupedMessageIds.has('a0')).toBe(false);
        expect(projection.indexes.messageToTurnId.has('a0')).toBe(false);
    });

    test('does not render orphan assistant messages as standalone ungrouped entries', () => {
        const assistant = createMessageEntry({ id: 'a1', role: 'assistant', createdAt: 1 });

        const projection = projectTurnRecords([assistant]);

        expect(projection.turns).toHaveLength(0);
        expect(projection.ungroupedMessageIds.has('a1')).toBe(false);
        expect(projection.indexes.messageToTurnId.has('a1')).toBe(false);
    });

    test('opens a turn at a subagent run report so the parent reply renders under it', () => {
        const user = createMessageEntry({ id: 'u1', role: 'user', createdAt: 1 });
        const assistant = createMessageEntry({ id: 'a1', role: 'assistant', createdAt: 2 });
        const report: ChatMessageEntry = {
            info: {
                id: 's1',
                sessionID: 'ses_1',
                role: 'synthetic',
                time: { created: 3 },
                text: '<subagent sessionID="ses_child" state="completed" description="review">\nok\n</subagent>',
                metadata: { source: 'subagent', childID: 'ses_child', state: 'completed' },
            },
            parts: [],
        };
        const reaction = createMessageEntry({ id: 'a2', role: 'assistant', createdAt: 4 });

        const projection = projectTurnRecords([user, assistant, report, reaction]);

        expect(projection.turns.map((turn) => turn.turnId)).toEqual(['u1', 's1']);
        expect(projection.turns[1]?.assistantMessageIds).toEqual(['a2']);
        expect(projection.ungroupedMessageIds.has('s1')).toBe(false);
    });

    test('opens a turn at a compaction so the steps after it render under it', () => {
        // the host compacts mid-run and the agent carries on; those steps must
        // not rejoin the prompt's turn and push the compaction above the prompt.
        const user = createMessageEntry({ id: 'u1', role: 'user', createdAt: 1 });
        const before = createMessageEntry({ id: 'a1', role: 'assistant', createdAt: 2 });
        const compaction: ChatMessageEntry = {
            info: { id: 'c1', sessionID: 'ses_1', role: 'compaction', time: { created: 3 }, status: 'completed', reason: 'auto', summary: 'Objective' },
            parts: [],
        };
        const after = createMessageEntry({ id: 'a2', role: 'assistant', createdAt: 4 });

        const projection = projectTurnRecords([user, before, compaction, after]);

        expect(projection.turns.map((turn) => turn.turnId)).toEqual(['u1', 'c1']);
        expect(projection.turns[0]?.assistantMessageIds).toEqual(['a1']);
        expect(projection.turns[1]?.assistantMessageIds).toEqual(['a2']);
        expect(projection.ungroupedMessageIds.has('c1')).toBe(false);
    });

    test('keeps non-assistant orphan messages available as ungrouped entries', () => {
        const system = createMessageEntry({ id: 's1', role: 'system', createdAt: 1 });

        const projection = projectTurnRecords([system]);

        expect(projection.turns).toHaveLength(0);
        expect(projection.ungroupedMessageIds.has('s1')).toBe(true);
    });

    test('reuses unchanged turn records from the previous projection', () => {
        const user1 = createMessageEntry({ id: 'u1', role: 'user', createdAt: 1 });
        const assistant1 = createMessageEntry({ id: 'a1', role: 'assistant', createdAt: 2 });
        const user2 = createMessageEntry({ id: 'u2', role: 'user', createdAt: 3 });
        const assistant2 = createMessageEntry({ id: 'a2', role: 'assistant', createdAt: 4 });
        const initial = projectTurnRecords([user1, assistant1, user2, assistant2]);
        const updatedAssistant2 = {
            ...assistant2,
            parts: [{ type: 'text', text: 'stream update' } as Part],
        };

        const next = projectTurnRecords([user1, assistant1, user2, updatedAssistant2], {
            previousProjection: initial,
        });

        expect(next.turns[0]).toBe(initial.turns[0]);
        expect(next.turns[1]).not.toBe(initial.turns[1]);
    });

    test('hydrates updated turns when a previous projection exists but no turn is reusable', () => {
        const user = createMessageEntry({ id: 'u1', role: 'user', createdAt: 1 });
        const assistant = createMessageEntry({ id: 'a1', role: 'assistant', createdAt: 2 });
        const initial = projectTurnRecords([user, assistant]);
        const updatedAssistant = {
            ...assistant,
            parts: [{ id: 'tool_1', type: 'tool', tool: 'bash', state: { status: 'completed' } } as Part],
        };

        const next = projectTurnRecords([user, updatedAssistant], {
            previousProjection: initial,
        });

        expect(next.turns).toHaveLength(1);
        expect(next.turns[0]).not.toBe(initial.turns[0]);
        expect(next.turns[0]?.hasTools).toBe(true);
        expect(next.turns[0]?.activityParts).toHaveLength(1);
        expect(next.turns[0]?.stream.isStreaming).toBe(true);
        expect(next.turns[0]?.stream.isRetrying).toBe(false);
    });

    test('reuses the whole turns array when every turn is unchanged', () => {
        const user = createMessageEntry({ id: 'u1', role: 'user', createdAt: 1 });
        const assistant = createMessageEntry({ id: 'a1', role: 'assistant', createdAt: 2 });
        const initial = projectTurnRecords([user, assistant]);

        const next = projectTurnRecords([user, assistant], {
            previousProjection: initial,
        });

        expect(next.turns).toBe(initial.turns);
        expect(next.turns[0]).toBe(initial.turns[0]);
    });

    test('merges turns started by hidden user messages when merging is enabled', () => {
        const user1 = createMessageEntry({ id: 'u1', role: 'user', createdAt: 1 });
        user1.parts = [{ id: 'p1', type: 'text', text: 'visible prompt' } as Part];
        const assistant1 = createMessageEntry({ id: 'a1', role: 'assistant', createdAt: 2 });
        const hiddenUser = createMessageEntry({ id: 'u2', role: 'user', createdAt: 3 });
        const assistant2 = createMessageEntry({ id: 'a2', role: 'assistant', createdAt: 4 });

        const projection = projectTurnRecords([user1, assistant1, hiddenUser, assistant2], {
            mergeHiddenUserTurns: true,
        });

        expect(projection.turns).toHaveLength(1);
        expect(projection.turns[0]?.turnId).toBe('u1');
        expect(projection.turns[0]?.assistantMessageIds).toEqual(['a1', 'a2']);
        expect(projection.ungroupedMessageIds.has('u2')).toBe(false);
    });

    test('keeps hidden user messages as separate turns when merging is disabled', () => {
        const user1 = createMessageEntry({ id: 'u1', role: 'user', createdAt: 1 });
        const assistant1 = createMessageEntry({ id: 'a1', role: 'assistant', createdAt: 2 });
        const hiddenUser = createMessageEntry({ id: 'u2', role: 'user', createdAt: 3 });
        const assistant2 = createMessageEntry({ id: 'a2', role: 'assistant', createdAt: 4 });

        const projection = projectTurnRecords([user1, assistant1, hiddenUser, assistant2]);

        expect(projection.turns).toHaveLength(2);
        expect(projection.turns[1]?.turnId).toBe('u2');
    });

    test('does not merge a hidden user message when there is no previous turn', () => {
        const hiddenUser = createMessageEntry({ id: 'u1', role: 'user', createdAt: 1 });
        const assistant = createMessageEntry({ id: 'a1', role: 'assistant', createdAt: 2 });

        const projection = projectTurnRecords([hiddenUser, assistant], {
            mergeHiddenUserTurns: true,
        });

        expect(projection.turns).toHaveLength(1);
        expect(projection.turns[0]?.turnId).toBe('u1');
        expect(projection.turns[0]?.assistantMessageIds).toEqual(['a1']);
    });

    test('chains merges across consecutive hidden user messages', () => {
        const user1 = createMessageEntry({ id: 'u1', role: 'user', createdAt: 1 });
        user1.parts = [{ id: 'p1', type: 'text', text: 'visible prompt' } as Part];
        const assistant1 = createMessageEntry({ id: 'a1', role: 'assistant', createdAt: 2 });
        const hidden1 = createMessageEntry({ id: 'u2', role: 'user', createdAt: 3 });
        const assistant2 = createMessageEntry({ id: 'a2', role: 'assistant', createdAt: 4 });
        const hidden2 = createMessageEntry({ id: 'u3', role: 'user', createdAt: 5 });
        const assistant3 = createMessageEntry({ id: 'a3', role: 'assistant', createdAt: 6 });

        const projection = projectTurnRecords([user1, assistant1, hidden1, assistant2, hidden2, assistant3], {
            mergeHiddenUserTurns: true,
        });

        expect(projection.turns).toHaveLength(1);
        expect(projection.turns[0]?.assistantMessageIds).toEqual(['a1', 'a2', 'a3']);
    });

    test('keeps assistant text out of the activity, around a pending question too', () => {
        const user = createMessageEntry({ id: 'u1', role: 'user', createdAt: 1 });
        user.parts = [{ id: 'p1', type: 'text', text: 'prompt' } as Part];
        const assistant = createMessageEntry({ id: 'a1', role: 'assistant', createdAt: 2 });
        // The turn is blocked waiting for the user's answer: no finish and a
        // pending question tool part, with context text before the question.
        assistant.parts = [
            { id: 'ap1', type: 'text', text: 'context before the question' } as Part,
            {
                id: 'ap2',
                type: 'tool',
                callID: 'c1',
                tool: 'question',
                state: { status: 'pending' },
            } as Part,
        ];

        const projection = projectTurnRecords([user, assistant]);

        const turn = projection.turns[0];
        expect(turn?.activityParts.map((activity) => [activity.partIndex, activity.kind])).toEqual([[1, 'tool']]);
    });

    test('splits a subagent completion wake into its own turn so both finished answers stay visible when folded', () => {
        const transcript: TranscriptMessage[] = [
            {
                entryId: 'e-u1',
                role: 'user',
                content: [{ type: 'text', text: 'Continue' }],
                timestamp: 100,
            } as TranscriptMessage,
            {
                entryId: 'e-a0',
                role: 'assistant',
                content: [{ type: 'toolCall', id: 'tc-1', name: 'bash', arguments: { command: 'git status' } }],
                api: 'openai-responses',
                provider: 'p',
                model: 'm',
                usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                stopReason: 'toolUse',
                timestamp: 110,
                durationMs: 10,
            } as TranscriptMessage,
            {
                entryId: 'e-tr1',
                role: 'toolResult',
                toolCallId: 'tc-1',
                toolName: 'bash',
                content: [{ type: 'text', text: 'clean' }],
                isError: false,
                timestamp: 120,
            } as TranscriptMessage,
            {
                entryId: 'e-a1',
                role: 'assistant',
                content: [{ type: 'text', text: 'Committed 184c119 and summarized remaining items.' }],
                api: 'openai-responses',
                provider: 'p',
                model: 'm',
                usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                stopReason: 'stop',
                timestamp: 130,
                durationMs: 20,
            } as TranscriptMessage,
            {
                entryId: 'e-sub',
                role: 'custom',
                customType: 'subagent-completion',
                content: '<task-notification><status>failed</status><summary>Subagent "Review changes" failed: quota</summary></task-notification>',
                display: false,
                details: { childSessionId: 'c1', executionId: 'exec-1', status: 'failed' },
                timestamp: 160,
            } as TranscriptMessage,
            {
                entryId: 'e-a2',
                role: 'assistant',
                content: [
                    { type: 'thinking', thinking: 'Checking failure reason' },
                    { type: 'text', text: 'Reviewer subagent did not run because quota was exhausted.' },
                ],
                api: 'openai-responses',
                provider: 'p',
                model: 'm',
                usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                stopReason: 'stop',
                timestamp: 170,
                durationMs: 15,
            } as TranscriptMessage,
        ];

        const prepared = attachSyntheticContext(projectPiTranscript(transcript, 'ses-1'));
        const projection = projectTurnRecords(prepared);

        expect(projection.turns).toHaveLength(2);
        const [firstTurn, wakeTurn] = projection.turns;
        expect(firstTurn?.assistantMessages.at(-1)?.parts.find((part) => part.type === 'text')).toMatchObject({
            text: 'Committed 184c119 and summarized remaining items.',
        });
        expect(wakeTurn?.userMessage.info).toMatchObject({
            id: 'pi:ses-1:custom:subagent-completion:exec-1',
            role: 'synthetic',
            description: 'subagent-completion',
        });
        expect(wakeTurn?.assistantMessages).toHaveLength(1);

        const rows = buildTimelineRows(
            [
                { kind: 'turn', key: `turn:${firstTurn!.turnId}`, turn: firstTurn!, isLastTurn: false, hasLaterAssistant: true },
                { kind: 'turn', key: `turn:${wakeTurn!.turnId}`, turn: wakeTurn!, isLastTurn: true },
            ],
            {
                activityRenderMode: 'standard',
                expandedTurns: new Map(),
                showReasoningTraces: true,
            },
            [],
        );

        const renderedMessageIds = rows
            .filter((row): row is Extract<typeof row, { kind: 'turn-message' }> => row.kind === 'turn-message')
            .map((row) => row.messageId);
        expect(renderedMessageIds).toEqual([
            firstTurn!.assistantMessages.at(-1)!.info.id,
            wakeTurn!.assistantMessages[0]!.info.id,
        ]);
        expect(rows.filter((row) => row.kind === 'turn-head').map((row) => row.entry.turn.userMessage.info.id)).toEqual([
            firstTurn!.userMessage.info.id,
            'pi:ses-1:custom:subagent-completion:exec-1',
        ]);
    });
});
