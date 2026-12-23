import React from 'react';
import type { ExtUiDialogRequest } from '@pialo/contracts';

import { permissionSummaryMetadataSchema, summarizePermission } from '@/components/chat/permissionSummary';
import { usePlayMessageTTS } from '@/hooks/useMessageTTS';
import { useI18n } from '@/lib/i18n';
import type { Session } from '@/lib/pi/model';
import { getLeadDigest } from '@/lib/sessionLead';
import type { Conversation } from '@/lib/voice/conversation';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { usePiEcosystemStore } from '@/sync/pi-ecosystem-actions';
import {
    usePendingPiQuestions,
    useScopedBlockingForms,
    useScopedBlockingPermissions,
    useSessionSelector,
} from '@/sync/sync-context';

const metadataOf = (session?: Session) => session?.metadata;

function stripUnsafeText(text: string): string {
    return text.replace(/```[\s\S]*?(?:```|$)/g, '').replace(/https?:\/\/\S+/g, '').trim();
}

export function buildLeadQuestionSpeechText(item: { question: string; options: readonly string[] }): string {
    return [stripUnsafeText(item.question), ...item.options.map(stripUnsafeText)].filter(Boolean).join('\n');
}

export function buildConversationRequestSpeechText(
    params: {
        permissions: ReadonlyArray<{ action: string }>;
        dialogs: readonly ExtUiDialogRequest[];
        forms: ReadonlyArray<{ title: string }>;
        questions: ReadonlyArray<{ title: string }>;
    },
    t: (key: ReturnType<typeof summarizePermission>['titleKey'] | 'chat.permissionCard.title', params?: Record<string, string>) => string,
): string {
    const lines: string[] = [];
    for (const permission of params.permissions) {
        const summary = summarizePermission(
            permission.action,
            [],
            permissionSummaryMetadataSchema.parse(undefined),
            false,
        );
        lines.push(t('chat.permissionCard.title'));
        lines.push(summary.tool ? t(summary.titleKey, { tool: summary.tool }) : t(summary.titleKey));
    }
    for (const dialog of params.dialogs) {
        if (dialog.purpose === 'approval') {
            lines.push(t('chat.permissionCard.title'));
            continue;
        }
        lines.push(stripUnsafeText(dialog.title));
        if (dialog.kind === 'select') {
            for (const option of dialog.options) {
                lines.push(stripUnsafeText(option));
            }
        }
    }
    for (const form of params.forms) {
        lines.push(stripUnsafeText(form.title));
    }
    for (const question of params.questions) {
        lines.push(stripUnsafeText(question.title));
    }
    return lines.filter(Boolean).join('\n');
}

export function useConversationRequests(conversation: Conversation, sessionId: string): void {
    const directory = conversation.target.directory ?? undefined;
    const permissions = useScopedBlockingPermissions(sessionId, directory);
    const forms = useScopedBlockingForms(sessionId, directory);
    const questions = usePendingPiQuestions(sessionId);
    const allDialogs = usePiEcosystemStore((state) => state.dialogs);
    const dialogs = React.useMemo(
        () => [...allDialogs.values()].filter((dialog) => dialog.sessionId === sessionId),
        [allDialogs, sessionId],
    );
    const play = usePlayMessageTTS();
    const { t } = useI18n();

    React.useLayoutEffect(() => {
    const keys = [
        ...permissions.map((item) => `p:${item.sessionID}:${item.id}`),
        ...dialogs.map((item) => `d:${item.sessionId}:${item.id}`),
        ...forms.map((item) => `f:${item.sessionID}:${item.id}`),
        ...questions.map((item) => `q:${item.sessionId}:${item.toolCallId}`),
    ];
    conversation.request(keys.length > 0 ? `voice:${keys.join(':')}` : undefined, (key) => {
        const text = buildConversationRequestSpeechText(
            {
                permissions,
                dialogs,
                forms,
                questions: questions.map((entry) => ({ title: entry.form.title })),
            },
            t,
        );
        if (text) {
            void play(key, text, { summarize: false });
        }
    });
    }, [conversation, dialogs, forms, permissions, play, questions, t]);

    const live = useSessionSelector(sessionId, directory, metadataOf);
    const listed = useGlobalSessionsStore((state) => (live ? undefined : state.entityById.get(sessionId)?.metadata));
    const digest = React.useMemo(() => getLeadDigest(live ?? listed), [live, listed]);
    React.useEffect(() => {
        if (!digest) return;
        for (const [index, item] of digest.needsYou.entries()) {
            const key = `lead:${sessionId}:${digest.updatedAt}:${index}`;
            const text = buildLeadQuestionSpeechText(item);
            if (text) {
                conversation.say({ key, message: key, text });
            }
        }
    }, [conversation, digest, sessionId]);
}
