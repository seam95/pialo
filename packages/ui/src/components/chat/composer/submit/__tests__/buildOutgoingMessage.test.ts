import { describe, expect, test } from 'bun:test';

import type { AttachedFile } from '@/stores/types/sessionTypes';
import type { InlineCommentDraft } from '@/stores/useInlineCommentDraftStore';
import { CONTEXT_METADATA_KEY, contextPayloadFromDraft } from '@/lib/messages/contextParts';
import type { QueuedContextPart, QueuedMessage } from '@/stores/messageQueueStore';
import {
    buildComposerContext,
    buildOutgoingMessage,
    queuedContextToParts,
    selectComposerQueue,
    type ComposerContextInput,
    type OutgoingMessageDeps,
    type OutgoingMessageInput,
} from '../buildOutgoingMessage';

const attachment = (id: string) => ({ id, filename: `${id}.txt` } as unknown as AttachedFile);

/**
 * Resolvers with just enough behavior to observe ordering: `@agent:name`
 * names an agent, `@file:x` resolves to an attachment, `/skill` is a skill.
 */
const deps = (overrides: Partial<OutgoingMessageDeps> = {}): OutgoingMessageDeps => ({
    extractFileMentions: (text) => {
        const attachments = [...text.matchAll(/@file:(\w+)/g)].map((m) => attachment(m[1]));
        return { text, attachments };
    },
    sanitizeAttachments: (files) => [...(files ?? [])],
    collectSkillNames: (text) => [...text.matchAll(/\/(\w+)/g)].map((m) => m[1]),
    ...overrides,
});

const input = (overrides: Partial<OutgoingMessageInput> = {}): OutgoingMessageInput => ({
    queued: [],
    composerText: null,
    composerAttachments: [],
    inlineComments: [],
    synthetic: [],
    references: [],
    ...overrides,
});

describe('the composer text alone', () => {
    test('becomes the primary message', () => {
        const result = buildOutgoingMessage(input({ composerText: 'hello' }), deps());
        expect(result.primaryText).toBe('hello');
        expect(result.additionalParts).toEqual([]);
        expect(result.isEmpty).toBe(false);
    });

    test('surrounding blank lines are trimmed', () => {
        expect(buildOutgoingMessage(input({ composerText: '\n\nhello\n\n' }), deps()).primaryText)
            .toBe('hello');
    });

    test('interior blank lines are preserved', () => {
        expect(buildOutgoingMessage(input({ composerText: 'a\n\nb' }), deps()).primaryText)
            .toBe('a\n\nb');
    });

    test('its attachments and resolved file mentions travel with it', () => {
        const result = buildOutgoingMessage(
            input({ composerText: 'see @file:doc', composerAttachments: [attachment('pic')] }),
            deps(),
        );
        expect(result.primaryAttachments.map((a) => a.id)).toEqual(['pic', 'doc']);
    });

    test('nothing at all is empty', () => {
        expect(buildOutgoingMessage(input(), deps()).isEmpty).toBe(true);
    });
});

describe('manual queue projection', () => {
    const ordinary: QueuedMessage = {
        id: 'ordinary', content: 'User follow up', text: 'User follow up', createdAt: 1,
        sendConfig: { providerID: 'openai', modelID: 'chosen' },
    };
    const scheduled: QueuedMessage = {
        id: 'scheduled', content: 'Scheduled follow up', text: 'Scheduled follow up', createdAt: 1,
        scheduledTask: { projectId: 'project-1', taskId: 'task-1' },
    };

    for (const sendConfig of [undefined, { providerID: 'other', modelID: 'other' }]) {
        test(`a scheduled head with ${sendConfig ? 'explicit' : 'inherited'} selection does not supply config or text to mixed send-all`, () => {
            const projection = selectComposerQueue([{ ...scheduled, sendConfig }, ordinary]);
            expect(projection).toEqual([ordinary]);
            expect(projection[0]?.sendConfig).toBe(ordinary.sendConfig);
            const outgoing = buildOutgoingMessage(input({ queued: projection, composerText: 'Typed now' }), deps());
            expect(outgoing.primaryText).toBe('User follow up\n\nTyped now');
            expect(outgoing.additionalParts).toEqual([]);
        });
    }

    test('a scheduled-only queue has no manual sendable content', () => {
        const projection = selectComposerQueue([scheduled]);
        expect(projection.length).toBe(0);
        expect(projection[0]?.sendConfig).toBeUndefined();
        expect(buildOutgoingMessage(input({ queued: projection }), deps()).isEmpty).toBe(true);
    });

    test('ordinary queues keep their original items, order and identity', () => {
        const queue = [ordinary, { ...ordinary, id: 'second' }];
        expect(selectComposerQueue(queue)).toBe(queue);
    });
});

describe('queued messages', () => {
    test('all of them share the visible message, oldest first', () => {
        const result = buildOutgoingMessage(input({
            queued: [{ text: 'first' }, { text: 'second' }, { text: 'third' }],
        }), deps());
        expect(result.primaryText).toBe('first\n\nsecond\n\nthird');
        expect(result.additionalParts).toEqual([]);
    });

    test('the composer text lands after everything queued', () => {
        const result = buildOutgoingMessage(input({
            queued: [{ text: 'queued' }],
            composerText: 'typed now',
        }), deps());
        expect(result.primaryText).toBe('queued\n\ntyped now');
        expect(result.additionalParts).toEqual([]);
    });

    test('an attachment-only queued message adds no blank paragraph', () => {
        const result = buildOutgoingMessage(input({
            queued: [{ text: '', attachments: [attachment('pic')] }],
            composerText: 'typed now',
        }), deps());
        expect(result.primaryText).toBe('typed now');
        expect(result.primaryAttachments.map((a) => a.id)).toEqual(['pic']);
    });

    test('the context each message was queued with is sent in queue order', () => {
        const metadata = { [CONTEXT_METADATA_KEY]: { kind: 'repository-issue' as const, number: 3, title: 'Bug', url: 'https://x/issues/3' } };
        const result = buildOutgoingMessage(input({
            queued: [
                { text: 'first', context: [{ kind: 'context', text: 'issue body', metadata }, { kind: 'instruction', text: 'use: deploy' }] },
                { text: 'second' },
            ],
            composerText: 'typed now',
        }), deps());
        expect(result.primaryText).toBe('first\n\nsecond\n\ntyped now');
        expect(result.additionalParts.map((p) => p.text)).toEqual(['issue body', 'use: deploy']);
        expect(result.additionalParts[0]).toEqual({ text: 'issue body', synthetic: true, metadata });
        expect(result.additionalParts[1]).toEqual({ text: 'use: deploy', synthetic: true });
    });

    test('sends a recovered reference once and keeps its original text in the transcript', () => {
        const text = 'pialo://session/child';
        const modelText = 'Read the child session';
        const metadata = { [CONTEXT_METADATA_KEY]: { kind: 'session' as const, sessionId: 'child', title: 'Child' } };
        const result = buildOutgoingMessage(input({
            queued: [{ text, modelText, context: [{ kind: 'context', text: '', metadata }] }],
            composerText: 'What changed?',
        }), deps());
        expect(result.primaryText).toBe(`${text}\n\nWhat changed?`);
        expect(result.additionalParts).toEqual([
            { text: '', modelText, synthetic: true },
            { text: '', modelText: '', synthetic: true, metadata },
        ]);
    });

    test('a queued message is placed as captured, never re-resolved', () => {
        const result = buildOutgoingMessage(input({
            queued: [{ text: '@agent:plan see @file:doc and /deploy' }],
        }), deps());
        expect(result.primaryText).toBe('@agent:plan see @file:doc and /deploy');
        expect(result.primaryAttachments).toEqual([]);
        expect(result.additionalParts).toEqual([]);
    });

    test('every attachment rides the visible message, in order', () => {
        const result = buildOutgoingMessage(input({
            queued: [
                { text: 'a', attachments: [attachment('one')] },
                { text: 'b', attachments: [attachment('two')] },
            ],
            composerText: 'c',
            composerAttachments: [attachment('three')],
        }), deps());
        expect(result.primaryAttachments.map((a) => a.id)).toEqual(['one', 'two', 'three']);
        expect(result.additionalParts).toEqual([]);
    });
});

const commentDraft = (overrides: Partial<InlineCommentDraft> = {}): InlineCommentDraft => ({
    id: 'icd-1',
    sessionKey: 's1',
    source: 'diff',
    fileLabel: 'src/app.ts',
    startLine: 3,
    endLine: 5,
    side: 'modified',
    code: 'const x = 1;',
    language: 'ts',
    text: 'fix this',
    createdAt: 1,
    ...overrides,
});

describe('context drafts', () => {
    test('each becomes a synthetic part carrying structured metadata', () => {
        const result = buildOutgoingMessage(input({
            composerText: 'body',
            inlineComments: [commentDraft(), commentDraft({ id: 'icd-2', source: 'file', side: undefined })],
        }), deps());
        expect(result.primaryText).toBe('body');
        expect(result.additionalParts).toHaveLength(2);
        expect(result.additionalParts.every((p) => p.synthetic)).toBe(true);
        expect(result.additionalParts[0].metadata?.[CONTEXT_METADATA_KEY])
            .toEqual(contextPayloadFromDraft(commentDraft()));
        expect(result.additionalParts[1].metadata?.[CONTEXT_METADATA_KEY])
            .toEqual(contextPayloadFromDraft(commentDraft({ id: 'icd-2', source: 'file', side: undefined })));
        expect(result.additionalParts[0].text).toContain('The user selected `src/app.ts` lines 3-5 (modified):');
        expect(result.additionalParts[0].text).toContain('fix this');
    });

    test('context parts precede other synthetic context', () => {
        const result = buildOutgoingMessage(input({
            composerText: 'body',
            inlineComments: [commentDraft()],
            synthetic: [{ text: 'conflict note' }],
        }), deps());
        expect(result.additionalParts.map((p) => p.text.startsWith('The user selected') ? 'comment' : p.text))
            .toEqual(['comment', 'conflict note']);
    });

    test('no drafts changes nothing', () => {
        expect(buildOutgoingMessage(input({ composerText: 'body' }), deps()).additionalParts)
            .toEqual([]);
    });
});

describe('synthetic context', () => {
    test('synthetic texts precede the linked references', () => {
        const result = buildOutgoingMessage(input({
            composerText: 'x',
            synthetic: [{ text: 'conflict note' }],
            references: [{ kind: 'session', sessionId: 'ses_1', title: 'Investigation', contextText: 'session body' }],
        }), deps());
        expect(result.additionalParts.map((p) => p.text))
            .toEqual(['conflict note', 'session body']);
    });

    // Skills are attached to the prompt by the send, not written into it.
    test('skills named inline are reported, not turned into a part', () => {
        const result = buildOutgoingMessage(input({ composerText: 'use /deploy now' }), deps());
        expect(result.skillNames).toEqual(['deploy']);
        expect(result.additionalParts).toEqual([]);
    });

    test('skills named in the composer are collected in order without duplicates', () => {
        const result = buildOutgoingMessage(input({
            composerText: '/deploy and /audit and /deploy',
        }), deps());
        expect(result.skillNames).toEqual(['deploy', 'audit']);
    });

    test('queued text is not scanned again: its instruction was captured when it was queued', () => {
        const result = buildOutgoingMessage(input({
            queued: [{ text: '/deploy', context: [{ kind: 'instruction', text: 'use: deploy' }] }],
            composerText: null,
        }), deps());
        expect(result.skillNames).toEqual([]);
        expect(result.additionalParts).toEqual([{ text: 'use: deploy', synthetic: true }]);
    });

    test('a restored queued /skill: command passes its captured reference once', () => {
        const result = buildOutgoingMessage(input({
            queued: [{ text: '/skill:review 检查接口', context: [{ kind: 'instruction', text: 'use: review' }] }],
            composerText: null,
        }), deps({
            collectSkillNames: (text) => [...text.matchAll(/\/skill:([\w-]+)/g)].map((match) => match[1]),
        }));
        expect(result.skillNames).toEqual([]);
        expect(result.additionalParts).toEqual([{ text: 'use: review', synthetic: true }]);
    });

    test('context alone is still worth sending', () => {
        const result = buildOutgoingMessage(input({
            references: [{ kind: 'session', sessionId: 'ses_1', title: 'Investigation', contextText: 'session body' }],
        }), deps());
        expect(result.isEmpty).toBe(false);
    });

    test('attachments alone are worth sending', () => {
        const result = buildOutgoingMessage(
            input({ composerText: '', composerAttachments: [attachment('pic')] }),
            deps(),
        );
        expect(result.isEmpty).toBe(false);
    });
});

describe('several references', () => {
    test('each becomes its own context part, in the order they were attached', () => {
        const result = buildOutgoingMessage(input({
            composerText: 'compare',
            references: [
                { kind: 'session', sessionId: 'ses_1', title: 'First chat', contextText: 'first chat' },
                { kind: 'session-message', sessionId: 'ses_2', messageId: 'msg_2', sessionTitle: 'Second chat', excerpt: 'Finding', contextText: 'second chat message' },
            ],
        }), deps());
        expect(result.additionalParts.map((p) => p.text)).toEqual(['first chat', 'second chat message']);
    });
});

describe('full assembly order', () => {
    test('queued, then typed, then synthetic, then references', () => {
        const result = buildOutgoingMessage(input({
            queued: [{ text: 'q1' }, { text: 'q2' }],
            composerText: 'typed /deploy',
            synthetic: [{ text: 'synthetic' }],
            references: [
                { kind: 'session', sessionId: 'ses_1', title: 'Investigation', contextText: 'session body' },
                { kind: 'session-message', sessionId: 'ses_1', messageId: 'msg_1', sessionTitle: 'Investigation', excerpt: 'Finding', contextText: 'message body' },
            ],
        }), deps());

        expect(result.primaryText).toBe('q1\n\nq2\n\ntyped /deploy');
        expect(result.additionalParts.map((p) => p.text)).toEqual([
            'synthetic',
            'session body',
            'message body',
        ]);
        expect(result.skillNames).toEqual(['deploy']);
    });
});

describe('capturing composer context for the queue', () => {
    const contextInput = (overrides: Partial<ComposerContextInput> = {}): ComposerContextInput => ({
        inlineComments: [],
        synthetic: [],
        references: [],
        ...overrides,
    });

    test('captures everything attached, in send order, with the skill instruction last', () => {
        const context = buildComposerContext(contextInput({
            inlineComments: [commentDraft()],
            synthetic: [{ text: 'conflict note' }],
            references: [
                { kind: 'session', sessionId: 'ses_1', title: 'Investigation', contextText: 'session body' },
                { kind: 'session-message', sessionId: 'ses_1', messageId: 'msg_1', sessionTitle: 'Investigation', excerpt: 'Finding', contextText: 'message body' },
            ],
        }), 'use: deploy');

        expect(context.map((part) => part.kind)).toEqual(['context', 'synthetic', 'context', 'context', 'instruction']);
        expect(context[0]?.kind).toBe('context');
        expect(context[0]?.text).toContain('The user selected `src/app.ts` lines 3-5 (modified):');
        expect(context[0]?.kind === 'context' ? context[0].metadata[CONTEXT_METADATA_KEY] : null)
            .toEqual(contextPayloadFromDraft(commentDraft()));
        expect(context[3]).toEqual({
            kind: 'context',
            text: 'message body',
            metadata: { [CONTEXT_METADATA_KEY]: { kind: 'session-message', sessionId: 'ses_1', messageId: 'msg_1', sessionTitle: 'Investigation', excerpt: 'Finding' } },
        });
        expect(context.at(-1)).toEqual({ kind: 'instruction', text: 'use: deploy' });
    });

    test('a message queued with instructions before they were dropped still delivers them first', () => {
        const metadata = { [CONTEXT_METADATA_KEY]: { kind: 'change-request' as const, provider: 'github' as const, number: 7, title: 'PR', url: 'https://x/pr/7' } };
        expect(queuedContextToParts([{ kind: 'context', text: 'pr-diff', instructions: 'pr-how', metadata }])).toEqual([
            { text: 'pr-how', synthetic: true },
            { text: 'pr-diff', synthetic: true, metadata },
        ]);
    });

    test('nothing attached captures nothing', () => {
        expect(buildComposerContext(contextInput(), null)).toEqual([]);
    });

    test('delivering captured context reproduces the composer parts exactly', () => {
        const input = contextInput({
            inlineComments: [commentDraft()],
            synthetic: [{ text: 'conflict note' }],
            references: [{ kind: 'session', sessionId: 'ses_1', title: 'Investigation', contextText: 'session body' }],
        });
        // The skill instruction is the one intended difference: a direct send
        // attaches the skill to the prompt, a queued one carries the instruction.
        const captured: QueuedContextPart[] = buildComposerContext(input, 'use: deploy');
        const direct = buildOutgoingMessage({ ...input, queued: [], composerText: 'use /deploy', composerAttachments: [] }, deps());
        expect(queuedContextToParts(captured)).toEqual([...direct.additionalParts, { text: 'use: deploy', synthetic: true }]);
        expect(direct.skillNames).toEqual(['deploy']);
    });
});

describe('the composer send gate counts what the submission builder counts', () => {
    test('a linked reference on its own is a message, and nothing at all is still empty', () => {
        expect(buildOutgoingMessage(input(), deps()).isEmpty).toBe(true);

        const onlyLinked: Partial<OutgoingMessageInput>[] = [
            { references: [{ kind: 'session', sessionId: 'ses_1', title: 'Attached', contextText: 'body' }] },
            { references: [{ kind: 'session-message', sessionId: 'ses_1', messageId: 'msg_1', sessionTitle: 'Attached', excerpt: 'Finding', contextText: 'body' }] },
        ];

        for (const linked of onlyLinked) {
            const built = buildOutgoingMessage(input(linked), deps());
            expect(built.isEmpty).toBe(false);
            expect(built.additionalParts.map((part) => part.text)).toContain('body');
        }
    });
});
