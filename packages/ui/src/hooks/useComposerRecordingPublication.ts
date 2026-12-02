import React from 'react';

import {
    publishComposerRecording,
    type ComposerRecordingSnapshot,
    type ComposerRecordingSurface,
} from '@/lib/dictation/composerRecording';
import type { DictationStatus } from '@/hooks/useDictation';

export interface ComposerRecordingPublication {
    surface?: ComposerRecordingSurface;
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
        surface = 'composer', status, duration, partialTranscript, error, confirm, cancel, retry,
    } = publication;
    const ownerRef = React.useRef<symbol | null>(null);
    if (!ownerRef.current) ownerRef.current = Symbol('composerRecording');
    const actionsRef = React.useRef({ confirm, cancel, retry });
    actionsRef.current = { confirm, cancel, retry };
    const stableActions = React.useMemo(() => ({
        confirm: () => actionsRef.current.confirm(),
        cancel: () => actionsRef.current.cancel(),
        retry: () => actionsRef.current.retry(),
    }), []);

    React.useEffect(() => {
        const owner = ownerRef.current ?? undefined;
        if (status === 'idle') {
            publishComposerRecording(null, owner);
            return;
        }
        const snapshot: ComposerRecordingSnapshot = {
            surface,
            status,
            duration,
            partialTranscript,
            error,
            confirm: stableActions.confirm,
            cancel: stableActions.cancel,
            retry: stableActions.retry,
        };
        publishComposerRecording(snapshot, owner);
    }, [duration, error, partialTranscript, stableActions, status, surface]);

    React.useEffect(() => () => {
        publishComposerRecording(null, ownerRef.current ?? undefined);
    }, []);
}
