import type React from 'react';
import type { SubmitOptions } from './chatInputProps';

export type ComposerPreparations = Map<string | null, { presetText?: string | undefined }>;

export type ComposerSendHandlers = {
    preparationsRef: React.RefObject<ComposerPreparations>;
    handleSubmitRef: React.RefObject<(options?: SubmitOptions) => Promise<void>>;
    handleQueueMessageRef: React.RefObject<(startedInDraft?: string | null) => Promise<void>>;
};

export const beginPreparation = (
    preparations: ComposerPreparations,
    key: string | null,
    presetText?: string,
): () => void => {
    const preparation = { presetText };
    preparations.set(key, preparation);
    return () => {
        if (preparations.get(key) === preparation) preparations.delete(key);
    };
};
