import React from 'react';

import { useDictation, type UseDictationResult } from '@/hooks/useDictation';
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
    const pendingActionRef = React.useRef<'insert' | 'send' | null>(null);

    const dictation = useDictation({
        finalizeOnUnmount: true,
        onTranscript: (text) => {
            finishFieldDictation(fieldKey, text);
        },
    });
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
