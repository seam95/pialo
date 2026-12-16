import type { useComposerSessionScope } from './useComposerSessionScope';
import type { useComposerLanguage } from './useComposerLanguage';
import type { useComposerMentionAttachments } from './useComposerMentionAttachments';
import type { useComposerAttachmentPreview } from './useComposerAttachmentPreview';
import React from 'react';
import { type ComposerChipTarget } from '../../composer/language/tokenize';
import { useOpenAttachment } from '../../message/useOpenAttachment';
import { attachmentReferencePath } from '@/lib/attachmentIdentity';
import { toServerFileUrl } from '../attachments/filePaths';
import { findAttachmentPart, resolveAttachmentOpenTarget } from '@/lib/messages/attachmentPreview';

type Dependencies = {
    sessionScope: Pick<ReturnType<typeof useComposerSessionScope>, 'attachedFiles'>;
    language: Pick<ReturnType<typeof useComposerLanguage>, 'chipOpenRef'>;
    attachmentPreview: Pick<ReturnType<typeof useComposerAttachmentPreview>, 'handleShowAttachmentPreview'>;
    mentionAttachments: Pick<ReturnType<typeof useComposerMentionAttachments>, 'sanitizeAttachmentsForSend'>;
};

export function useComposerReferenceActions({
    sessionScope, language, attachmentPreview, mentionAttachments,
}: Dependencies) {
    const { attachedFiles } = sessionScope;
    const { chipOpenRef } = language;
    const { handleShowAttachmentPreview } = attachmentPreview;
    const { sanitizeAttachmentsForSend } = mentionAttachments;

    const openAttachmentTarget = useOpenAttachment(handleShowAttachmentPreview);

    chipOpenRef.current = (target: ComposerChipTarget) => {
        if (target.kind === 'link') {
            openAttachmentTarget({ kind: 'external', url: target.url });
            return;
        }
        if (target.kind === 'path') {
            openAttachmentTarget({ kind: 'file', path: target.path });
            return;
        }
        const files = sanitizeAttachmentsForSend(attachedFiles).map((file) => {
            const path = attachmentReferencePath(file);
            return { filename: file.filename, mime: file.mimeType, url: path ? toServerFileUrl(path) : file.dataUrl };
        });
        const opened = resolveAttachmentOpenTarget(findAttachmentPart(target.filename, files), files);
        if (opened) openAttachmentTarget(opened);
    };

    const openAttachmentByName = React.useCallback((filename: string) => chipOpenRef.current({ kind: 'attachment', filename }), [chipOpenRef]);

    return { openAttachmentByName };
}
