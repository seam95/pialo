import React from 'react';

import {
    publishComposerRecording,
    readComposerRecording,
    type ComposerRecordingSnapshot,
} from '@/lib/dictation/composerRecording';
import type { DictationStatus } from '@/hooks/useDictation';

export interface ComposerRecordingPublication {
    status: DictationStatus;
    duration: number;
    partialTranscript: string;
    error: string | null;
    confirm: () => void;
    cancel: () => void;
    retry: () => void;
}

export function useComposerRecordingPublication(publication: ComposerRecordingPublication): void {
    const {
        status, duration, partialTranscript, error, confirm, cancel, retry,
    } = publication;

    React.useEffect(() => {
        if (status === 'idle') {
            if (readComposerRecording() !== null) {
                publishComposerRecording(null);
            }
            return;
        }
        const snapshot: ComposerRecordingSnapshot = {
            surface: 'composer',
            status,
            duration,
            partialTranscript,
            error,
            confirm,
            cancel,
            retry,
        };
        publishComposerRecording(snapshot);
        return () => {
            publishComposerRecording(null);
        };
    }, [cancel, confirm, duration, error, partialTranscript, retry, status]);
}
