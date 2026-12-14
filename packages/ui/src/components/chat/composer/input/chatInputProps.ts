export interface ChatInputProps {
    onOpenSettings?: () => void;
    scrollToBottom?: () => void;
    active?: boolean;
    draftPresentationExiting?: boolean;
}

export type SubmitOptions = {
    queuedOnly?: boolean;
    queuedMessageId?: string;
    delivery?: 'steer';
    presetText?: string;
    startedInDraft?: string | null;
    composerTextAtStart?: string;
};
