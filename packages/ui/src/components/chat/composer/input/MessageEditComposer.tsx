import React from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Icon } from '@/components/icon/Icon';
import { toast } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { piClient } from '@/lib/pi/client';
import { createContextPart, readContextPart } from '@/lib/messages/contextParts';
import { appOwnOrigins } from '@/lib/router/appOrigins';
import { findSessionLinks, sessionLinkKey } from '@/lib/sessionLinks';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { captureRuntimeInstance, getRuntimeKey } from '@/lib/runtime-switch';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useSessionMessageLoader } from '@/sync/sync-context';
import { useConfigStore } from '@/stores/useConfigStore';
import type { AttachedFile } from '@/stores/types/sessionTypes';
import { useSessionComposerModel } from '../../useSessionComposerModel';
import { type MessageEditDraft } from '../../chatColumnSession';
import { sendMessageEdit, shouldSubmitMessageEdit } from '../submit/sendMessageEdit';
import { createComposerText } from '../state/composerText';
import { loadSessionLinkReference } from '../sessionReferences';
import { buildComposerContext, queuedContextToParts } from '../submit/buildOutgoingMessage';
import { useComposerMentionAttachments } from './useComposerMentionAttachments';

async function originalImages(target: MessageEditDraft['target'], failure: string): Promise<AttachedFile[]> {
    return Promise.all(target.parts.flatMap((part, index) => {
        if (part.type !== 'file' || !part.url) return [];
        return [(async () => {
            const filename = part.filename ?? `image-${index + 1}`;
            let dataUrl = part.url;
            if (!dataUrl.startsWith('data:')) {
                const response = await runtimeFetch(dataUrl);
                if (!response.ok) throw new Error(failure);
                const blob = await response.blob();
                dataUrl = await new Promise<string>((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error(failure));
                    reader.onerror = () => reject(new Error(failure));
                    reader.readAsDataURL(blob);
                });
            }
            return { id: part.id, file: new File([], filename, { type: part.mime }),
                dataUrl, mimeType: part.mime, filename, size: 0, source: 'server' as const };
        })()];
    }));
}

export function MessageEditComposer({ draft, directory, cancel }: {
    draft: MessageEditDraft;
    directory: string;
    cancel: () => void;
}) {
    const { t } = useI18n();
    const { target } = draft;
    const attachedFilenames = target.parts.flatMap((part) => part.type === 'file' && part.filename ? [part.filename] : []).join(' · ');
    const [text, setText] = React.useState(draft.text);
    const [composerText] = React.useState(() => createComposerText(draft.text));
    const confirmedMentionsRef = React.useRef(new Set(target.parts.flatMap((part) =>
        part.type === 'text' ? (part.fileMentions ?? []).map((mention) => mention.name) : [],
    )));
    const [, setConfirmedMentionsRevision] = React.useState(0);
    const mentionAttachments = useComposerMentionAttachments({
        language: { setConfirmedMentionsRevision },
        draftText: { confirmedMentionsRef, composerText },
        mentionPaths: { chatSearchDirectory: directory },
        sessionScope: { inputMode: 'normal', isBtwActive: false },
    });
    const [busy, setBusy] = React.useState(false);
    const submitting = React.useRef(false);
    const loader = useSessionMessageLoader();
    const model = useSessionComposerModel(target.sessionId, directory);
    const configProvider = useConfigStore((state) => state.currentProviderId);
    const configModel = useConfigStore((state) => state.currentModelId);
    const provider = model?.providerId ?? configProvider;
    const modelId = model?.modelId ?? configModel;

    const submit = async () => {
        if (submitting.current || !text.trim()) return;
        if (!provider || !modelId) {
            toast.error(t('chat.chatInput.toast.noModelSelected'));
            return;
        }
        submitting.current = true;
        setBusy(true);
        const runtimeKey = getRuntimeKey();
        const isCurrent = captureRuntimeInstance();
        const assertRuntime = () => {
            if (!isCurrent()) throw new Error(t('chat.chatInput.toast.messageSendFailed'));
        };
        try {
            let entryId = target.entryId;
            if (!entryId) {
                const message = await piClient.getSessionMessage(target.sessionId, target.messageId, directory);
                assertRuntime();
                entryId = message.info.entryID;
                target.entryId = entryId;
            }
            if (!entryId) throw new Error(t('chat.container.sessionLoadError.retry'));
            const images = await originalImages(target, t('chat.chatInput.toast.sendAttachmentsFailed'));
            const prepared = await mentionAttachments.prepareReadOnSendMentions(
                [text], new Set(images.map((image) => image.filename)), runtimeKey, images,
            );
            assertRuntime();
            if (prepared.status === 'runtime-changed') return;
            if (prepared.status === 'failed') throw new Error(t('chat.chatInput.toast.attachNamedFailed', { name: prepared.filename }));
            const mentions = mentionAttachments.extractInlineFileMentions(text, prepared.prepared);
            const attachments = mentionAttachments.sanitizeAttachmentsForSend([...images, ...mentions.attachments]);
            assertRuntime();
            const links = new Map(findSessionLinks(text, appOwnOrigins()).map(({ target }) => (
                [sessionLinkKey(target), target] as const
            )));
            const resolved = await Promise.allSettled([...links.values()].map(loadSessionLinkReference));
            assertRuntime();
            const references = resolved.flatMap((result) => result.status === 'fulfilled' && result.value ? [result.value] : []);
            if (references.length < links.size) toast.error(t('chat.sessionReference.unavailable'));
            const context = target.parts.flatMap((part) => {
                if (part.type !== 'text') return [];
                const payload = readContextPart(part);
                if (!payload || payload.kind === 'session' || payload.kind === 'session-message') return [];
                return [createContextPart(payload, part.text)];
            });
            const sessionParts = queuedContextToParts(buildComposerContext({ inlineComments: [], synthetic: [], references }, null));
            const outcome = await sendMessageEdit(entryId, draft.position, {
                readTree: () => piClient.getSessionTree(target.sessionId, directory),
                navigate: (id, expectedLeafId) => piClient.navigateSessionTree({ sessionId: target.sessionId, targetId: id, expectedLeafId }),
                refresh: async () => {
                    const owner = { directory, sessionID: target.sessionId };
                    await loader.replaceBranchHistory(owner, 500);
                    const snapshot = loader.getSnapshot(owner);
                    if (snapshot.status === 'error') throw snapshot.error ?? new Error(t('chat.container.sessionLoadError.retry'));
                },
                send: () => useSessionUIStore.getState().sendMessage(
                    mentions.sanitizedText, provider, modelId, attachments, [...context, ...sessionParts], model?.variant, 'normal',
                    { target: { runtimeKey, sessionId: target.sessionId, directory }, userInitiated: true,
                        expectedLeafId: draft.position.status === 'rewound' ? draft.position.leafId : undefined },
                ),
                assertRuntime,
            }, (next) => { draft.position = next; });
            if (outcome === 'sent') cancel();
            if (outcome === 'stale') toast.error(t('chat.container.sessionLoadError.retry'));
        } catch (error) {
            toast.error(error instanceof Error ? error.message : t('chat.chatInput.toast.messageSendFailed'));
        } finally {
            submitting.current = false;
            setBusy(false);
        }
    };

    return (
        <form className="w-full pb-4" data-composer-transient="" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
            <div className="chat-input-column">
                <div className="tr-surface-floating tr-composer-surface tr-glass-floating tr-composer-sheen rounded-xl flex flex-col">
                    <div className="flex shrink-0 items-center gap-2 px-2.5 py-1.5 typography-meta text-muted-foreground">
                        <Icon name="pencil" className="size-4 shrink-0" />
                        <span className="min-w-0 flex-1 truncate whitespace-nowrap" dir="auto">{target.text}</span>
                        {attachedFilenames ? <span className="max-w-[6rem] min-w-0 truncate" dir="auto">{attachedFilenames}</span> : null}
                    </div>
                    <Textarea autoFocus simple value={text} disabled={busy} className="max-h-[calc(12em+1.5rem)] min-h-[52px] overflow-y-auto pb-2 pt-4"
                        onChange={(event) => { draft.text = event.target.value; composerText.set(event.target.value); setText(event.target.value); }}
                        onKeyDown={(event) => {
                            if (shouldSubmitMessageEdit(event.nativeEvent)) {
                                event.preventDefault();
                                void submit();
                            }
                        }} />
                    <div className="flex min-h-11 flex-shrink-0 items-center justify-end gap-x-2 px-2.5 py-1.5 pe-2">
                        <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={cancel}>
                            {t('dialog.common.actions.cancel')}
                        </Button>
                        <Button type="submit" size="sm" disabled={busy || !text.trim()}>
                            {t('chat.chatInput.actions.sendMessageAria')}
                        </Button>
                    </div>
                </div>
            </div>
        </form>
    );
}
