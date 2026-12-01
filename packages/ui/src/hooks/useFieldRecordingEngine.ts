import React from 'react';

import { useDictation, type UseDictationResult } from '@/hooks/useDictation';
import { publishComposerRecording } from '@/lib/dictation/composerRecording';
import {
    finishFieldDictation,
    registerFieldDictation,
} from '@/lib/dictation/fieldDictation';

export interface FieldRecordingEngineOptions {
    fieldKey: string;
    onInsert: (text: string) => void;
    onInsertAndSend: (text: string) => void;
    autoSend?: boolean;
}

export interface FieldRecordingEngine {
    dictation: UseDictationResult;
    start: () => void;
    confirm: () => void;
    cancel: () => void;
    setPendingAction: (action: 'insert' | 'send' | null) => void;
}

export function useFieldRecordingEngine(options: FieldRecordingEngineOptions): FieldRecordingEngine {
    const { fieldKey } = options;
    const optionsRef = React.useRef(options);
    optionsRef.current = options;
    const engineRef = React.useRef<UseDictationResult | null>(null);
    const pendingActionRef = React.useRef<'insert' | 'send' | null>(null);

    const dictation = useDictation({
        onTranscript: (text) => {
            finishFieldDictation(fieldKey, text);
        },
    });
    engineRef.current = dictation;

    React.useEffect(() => registerFieldDictation(fieldKey, {
        insert: (text) => {
            const current = optionsRef.current;
            const action = pendingActionRef.current;
            pendingActionRef.current = null;
            if (action === 'send' || (action === null && current.autoSend)) {
                current.onInsertAndSend(text);
                return;
            }
            current.onInsert(text);
        },
    }), [fieldKey]);

    const {
        status, duration, partialTranscript, error,
        confirmDictation, cancelDictation, retryFailedDictation,
    } = dictation;

    React.useEffect(() => {
        if (status === 'idle') {
            publishComposerRecording(null);
            return;
        }
        publishComposerRecording({
            surface: 'field',
            status,
            duration,
            partialTranscript,
            error,
            confirm: () => { void confirmDictation(); },
            cancel: () => { void cancelDictation(); },
            retry: () => { void retryFailedDictation(); },
        });
        return () => {
            publishComposerRecording(null);
        };
    }, [cancelDictation, confirmDictation, duration, error, fieldKey, partialTranscript, retryFailedDictation, status]);

    React.useEffect(() => {
        const engine = engineRef;
        return () => {
            const current = engine.current;
            if (!current || current.status !== 'recording') {
                return;
            }
            void current.confirmDictation();
        };
    }, [fieldKey]);

    return {
        dictation,
        start: () => { void dictation.startDictation(); },
        confirm: () => { void dictation.confirmDictation(); },
        cancel: () => { void dictation.cancelDictation(); },
        setPendingAction: (action) => {
            pendingActionRef.current = action;
        },
    };
}
