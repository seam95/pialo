
import type { AttachedFile } from '@/stores/types/sessionTypes';
import type { InlineCommentDraft } from '@/stores/useInlineCommentDraftStore';
import type { QueuedContextPart, QueuedMessage } from '@/stores/messageQueueStore';
import { contextPayloadFromDraft, createContextPart, type ContextPartMetadata, type ContextPartPayload } from '@/lib/messages/contextParts';

export interface OutgoingPart {
    id?: string;
    text: string;
    modelText?: string;
    attachments?: AttachedFile[];
    synthetic?: boolean;
    metadata?: ContextPartMetadata;
}

export interface OutgoingMessage {
    primaryText: string;
    primaryAttachments: AttachedFile[];
    additionalParts: OutgoingPart[];
    skillNames: string[];
    isEmpty: boolean;
}

export interface QueuedInput {
    text: string;
    attachments?: AttachedFile[];
    context?: readonly QueuedContextPart[];
    modelText?: string;
}

export const selectComposerQueue = (messages: readonly QueuedMessage[]): readonly QueuedMessage[] =>
    messages.some((message) => message.scheduledTask || message.action)
        ? messages.filter((message) => !message.scheduledTask && !message.action)
        : messages;

export type ComposerContextReference =
    | { kind: 'session'; sessionId: string; title: string; contextText: string; messageId?: string }
    | { kind: 'session-message'; sessionId: string; messageId: string; sessionTitle: string; excerpt: string; contextText: string };

export interface ComposerContextInput {
    inlineComments: readonly InlineCommentDraft[];
    synthetic: readonly { text: string; id?: string }[];
    references: readonly ComposerContextReference[];
}

export interface OutgoingMessageInput extends ComposerContextInput {
    queued: readonly QueuedInput[];
    composerText: string | null;
    composerAttachments: readonly AttachedFile[];
}

export interface OutgoingMessageDeps {
    extractFileMentions: (text: string) => { text: string; attachments: AttachedFile[] };
    sanitizeAttachments: (files: readonly AttachedFile[] | undefined) => AttachedFile[];
    collectSkillNames: (text: string) => string[];
}

export function buildOutgoingMessage(
    input: OutgoingMessageInput,
    deps: OutgoingMessageDeps,
): OutgoingMessage {
    const texts: string[] = [];
    const primaryAttachments: AttachedFile[] = [];
    const additionalParts: OutgoingPart[] = [];
    const addText = (text: string) => {
        if (text.trim()) texts.push(text);
    };

    const skillNames: string[] = [];
    const noteSkills = (text: string) => {
        for (const name of deps.collectSkillNames(text)) {
            if (!skillNames.includes(name)) skillNames.push(name);
        }
    };

    const resolve = (raw: string) => {
        const mentions = deps.extractFileMentions(raw);
        noteSkills(mentions.text);
        return mentions;
    };

    for (const queued of input.queued) {
        addText(queued.text);
        primaryAttachments.push(...deps.sanitizeAttachments(queued.attachments));
        const parts = queuedContextToParts(queued.context ?? []);
        if (queued.modelText === undefined) {
            additionalParts.push(...parts);
        } else {
            additionalParts.push({ text: '', modelText: queued.modelText, synthetic: true });
            additionalParts.push(...parts.filter((part) => part.metadata).map((part) => ({ ...part, modelText: '' })));
        }
    }

    if (input.composerText !== null) {
        const resolved = resolve(input.composerText.replace(/^\n+|\n+$/g, ''));
        addText(resolved.text);
        primaryAttachments.push(
            ...deps.sanitizeAttachments(input.composerAttachments),
            ...resolved.attachments,
        );
    }
    const primaryText = texts.join('\n\n');

    additionalParts.push(...queuedContextToParts(
        buildComposerContext(input, null),
    ));

    return {
        primaryText,
        primaryAttachments,
        additionalParts,
        skillNames,
        isEmpty: !primaryText && primaryAttachments.length === 0 && additionalParts.length === 0,
    };
}

export function buildComposerContext(
    input: ComposerContextInput,
    skillInstruction: string | null,
): QueuedContextPart[] {
    const context: QueuedContextPart[] = [];
    const attach = (part: { text: string; metadata: ContextPartMetadata }) => {
        context.push({ kind: 'context', text: part.text, metadata: part.metadata });
    };

    for (const draft of input.inlineComments) {
        attach(createContextPart(contextPayloadFromDraft(draft)));
    }

    for (const { text, id } of input.synthetic) {
        context.push({ kind: 'synthetic', text, ...(id && { id }) });
    }

    for (const reference of input.references) {
        switch (reference.kind) {
            case 'session': {
                const { sessionId, title, contextText, messageId } = reference;
                const payload: Extract<ContextPartPayload, { kind: 'session' }> = { kind: 'session', sessionId, title };
                if (messageId) payload.messageId = messageId;
                attach(createContextPart(payload, contextText));
                break;
            }
            case 'session-message': {
                const { sessionId, messageId, sessionTitle, excerpt, contextText } = reference;
                attach(createContextPart({ kind: 'session-message', sessionId, messageId, sessionTitle, excerpt }, contextText));
                break;
            }
        }
    }

    if (skillInstruction) {
        context.push({ kind: 'instruction', text: skillInstruction });
    }

    return context;
}

export function queuedContextToParts(context: readonly QueuedContextPart[]): OutgoingPart[] {
    const parts: OutgoingPart[] = [];
    for (const part of context) {
        if (part.kind !== 'context') {
            parts.push({ text: part.text, synthetic: true, ...(part.kind === 'synthetic' && part.id && { id: part.id }) });
            continue;
        }
        if (part.instructions) parts.push({ text: part.instructions, synthetic: true });
        parts.push({ text: part.text, synthetic: true, metadata: part.metadata });
    }
    return parts;
}
