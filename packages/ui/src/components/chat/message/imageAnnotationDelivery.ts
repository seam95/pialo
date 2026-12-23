import { useChatColumnActions, useChatSessionSelection } from '@/components/chat/chatColumnSession';
import { useMobileCommentComposerController } from '@/components/chat/composer/comment/MobileCommentComposerContext';
import { readComposerAttachmentTarget } from '@/hooks/useComposerAddress';
import { citedAttachmentKeys } from '@/lib/attachmentIdentity';
import { createChatDraftIdentity, readChatDraft } from '@/lib/chatDraftPersistence';
import { useInputStore } from '@/sync/input-store';
import { assignImageAttachmentFilenames, buildAttachmentCitationText, renameFileForAttachmentCitation } from '../attachmentCitations';

export function useAnnotationDelivery() {
  const { pinned, focusInput } = useChatColumnActions();
  const { sessionId } = useChatSessionSelection();
  const composer = useMobileCommentComposerController();
  const capture = () => {
    const scope = pinned ? composer?.getScope() : null;
    const target = pinned
      ? scope && createChatDraftIdentity(scope.runtimeKey, scope.directory, scope.sessionKey)
      : readComposerAttachmentTarget();
    if (!target) return null;
    return (file: File, signal: AbortSignal) => {
      const store = useInputStore.getState();
      const [name] = assignImageAttachmentFilenames([file], [
        ...store.getAttachedFiles(target).map((item) => item.filename),
        ...citedAttachmentKeys(readChatDraft(target).text),
      ]);
      return store.addAttachedFile(
        renameFileForAttachmentCitation(file, name),
        target,
        (landed) => {
          const citation = buildAttachmentCitationText(landed.map((item) => item.filename));
          useInputStore.getState().setPendingInputText(citation, 'append-inline', pinned ? sessionId : null);
        },
        undefined,
        signal,
      );
    };
  };
  return { capture, focusInput };
}
