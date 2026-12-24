import { describe, expect, test } from 'bun:test';

import type { LatestReplyRecord } from '@/lib/messages/latestReply';
import type { Message, Part } from '@/lib/pi/model';
import { ConversationSpeech } from './conversationSpeech';

function assistantRecord(
    id: string,
    parts: Part[],
    options: { completed?: number; finish?: string } = {},
): LatestReplyRecord {
    // SAFETY: minimal assistant Message fixture for ConversationSpeech unit tests.
    const info = {
        id,
        sessionID: 'ses_1',
        role: 'assistant',
        time: { created: 1, completed: options.completed },
        finish: options.finish,
    } as Message;
    return { info, parts };
}

function textPart(id: string, text: string, end?: number): Part {
    // SAFETY: minimal text Part fixture for ConversationSpeech unit tests.
    return {
        id,
        sessionID: 'ses_1',
        messageID: 'msg_1',
        type: 'text',
        text,
        time: end !== undefined ? { start: 1, end } : { start: 1 },
    } as Part;
}

function toolPart(id: string): Part {
    // SAFETY: minimal tool Part fixture for ConversationSpeech unit tests.
    return {
        id,
        sessionID: 'ses_1',
        messageID: 'msg_1',
        type: 'tool',
        callID: id,
        tool: 'bash',
        state: { status: 'completed', input: {}, output: 'secret output', title: 'bash', metadata: {}, time: { start: 1, end: 2 } },
    } as Part;
}

describe('ConversationSpeech', () => {
    test('keeps existing history silent on initial observation and speaks only new finalized text', () => {
        const speech = new ConversationSpeech();
        const oldReply = assistantRecord(
            'msg_old',
            [textPart('p_old', 'Old reply.', 10)],
            { completed: 10, finish: 'stop' },
        );
        expect(speech.observe([oldReply], true).updates).toEqual([]);

        const streaming = assistantRecord('msg_new', [
            textPart('p_draft', 'Still streaming'),
            toolPart('tool_1'),
        ]);
        expect(speech.observe([oldReply, streaming], true).updates).toEqual([]);
        expect(speech.stream(streaming, streaming.parts)).toEqual([]);

        const finalizedParts = [
            textPart('p_draft', 'Paragraph done. ```js\nconst x = 1;\n```', 20),
            toolPart('tool_1'),
        ];
        const emitted = speech.stream(streaming, finalizedParts);
        expect(emitted).toEqual([
            { message: 'msg_new', key: 'p_draft', text: 'Paragraph done.', final: false },
        ]);
        expect(speech.stream(streaming, finalizedParts)).toEqual([]);

        const completed = assistantRecord(
            'msg_new',
            finalizedParts,
            { completed: 30, finish: 'stop' },
        );
        expect(speech.observe([oldReply, completed], true).updates).toEqual([]);
    });

    test('skips errored assistant messages and handles target switches without replaying history', () => {
        const speech = new ConversationSpeech();
        const errored = assistantRecord(
            'msg_err',
            [textPart('p_err', 'Failed.', 10)],
            { completed: 10, finish: 'error' },
        );
        expect(speech.observe([errored], true).updates).toEqual([]);

        const otherHistory = [
            assistantRecord('msg_other', [textPart('p_other', 'Other session history.', 10)], { completed: 10, finish: 'stop' }),
        ];
        const switched = speech.observe(otherHistory, false);
        expect(switched.changed).toBe(true);
        expect(switched.updates).toEqual([]);
    });
});
