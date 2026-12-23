
import { useCallback, useEffect, useRef, useState } from 'react';

import { dictationClient, type DictationStartOptions } from '@/lib/dictation/dictation-client';
import { DictationStreamSender } from '@/lib/dictation/dictation-stream-sender';
import { useDictationAudioSource, type DictationLevelListener } from '@/lib/dictation/use-dictation-audio-source';
import { delay } from '@/lib/timing/delay';
import { useConfigStore } from '@/stores/useConfigStore';

export type DictationStatus = 'idle' | 'recording' | 'uploading' | 'failed';

export interface UseDictationOptions {
    onTranscript?: (text: string) => void;
    onError?: (error: Error) => void;
    canStart?: () => boolean;
    finalizeOnUnmount?: boolean;
}

export interface UseDictationResult {
    takeRecording?: (reuseStream: boolean) => { chunks: readonly string[]; stream?: MediaStream };
    status: DictationStatus;
    isRecording: boolean;
    isProcessing: boolean;
    partialTranscript: string;
    subscribeLevel: (listener: DictationLevelListener) => () => void;
    duration: number;
    error: string | null;
    errorReason: string | null;
    startDictation: () => Promise<boolean | void>;
    confirmDictation: (onAccepted?: () => void) => Promise<string | null>;
    cancelDictation: () => Promise<void>;
    retryFailedDictation: () => Promise<string | null>;
    acceptPartialTranscript: () => string | null;
    discardFailedDictation: () => void;
}

const DURATION_TICK_MS = 1000;
const RECONNECT_DELAYS_MS = [1000, 2000, 5000, 10000];

const toError = (value: unknown): Error =>
    value instanceof Error ? value : new Error(String(value));

export const getDictationStartOptions = (): DictationStartOptions => {
    const state = useConfigStore.getState();
    const language = state.sttLanguage?.trim();
    if (state.sttProvider === 'openai-compatible') {
        return {
            provider: 'openai-compatible',
            ...(language ? { language } : {}),
            openaiCompatible: {
                baseUrl: state.sttServerUrl,
                model: state.sttModel,
                endpointPath: state.sttEndpointPath || undefined,
            },
        };
    }
    return {
        provider: 'local',
        ...(language ? { language } : {}),
        localModel: state.sttLocalModel,
    };
};

export function useDictation(options: UseDictationOptions = {}): UseDictationResult {
    const { onTranscript, onError, canStart, finalizeOnUnmount = false } = options;

    const [status, setStatus] = useState<DictationStatus>('idle');
    const [partialTranscript, setPartialTranscript] = useState('');
    const [duration, setDuration] = useState(0);
    const [error, setError] = useState<string | null>(null);
    const [errorReason, setErrorReason] = useState<string | null>(null);

    const statusRef = useRef(status);
    useEffect(() => {
        statusRef.current = status;
    }, [status]);

    const latestPartialRef = useRef('');
    const durationIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const actionGateRef = useRef({ starting: false, confirming: false, cancelling: false });
    const reconnectRef = useRef<AbortController | null>(null);

    const onTranscriptRef = useRef(onTranscript);
    const onErrorRef = useRef(onError);
    const finalizeOnUnmountRef = useRef(finalizeOnUnmount);
    finalizeOnUnmountRef.current = finalizeOnUnmount;
    useEffect(() => {
        onTranscriptRef.current = onTranscript;
        onErrorRef.current = onError;
    }, [onTranscript, onError]);

    const senderRef = useRef<DictationStreamSender | null>(null);
    if (!senderRef.current) {
        senderRef.current = new DictationStreamSender({
            client: dictationClient,
            getStartOptions: getDictationStartOptions,
        });
    }

    const stopDurationTracking = useCallback(() => {
        if (durationIntervalRef.current) {
            clearInterval(durationIntervalRef.current);
            durationIntervalRef.current = null;
        }
    }, []);

    const startDurationTracking = useCallback(() => {
        if (durationIntervalRef.current) {
            return;
        }
        durationIntervalRef.current = setInterval(() => {
            setDuration((prev) => prev + 1);
        }, DURATION_TICK_MS);
    }, []);

    const reportError = useCallback((err: unknown) => {
        const normalized = toError(err);
        setError(normalized.message);
        const reason = (normalized as Error & { reasonCode?: string }).reasonCode;
        setErrorReason(typeof reason === 'string' ? reason : null);
        onErrorRef.current?.(normalized);
    }, []);

    const clearError = useCallback(() => {
        setError(null);
        setErrorReason(null);
    }, []);

    const clearStreamingState = useCallback(() => {
        senderRef.current?.clearAll();
        latestPartialRef.current = '';
        setPartialTranscript('');
    }, []);

    const stopReconnecting = useCallback(() => {
        reconnectRef.current?.abort();
        reconnectRef.current = null;
    }, []);

    const retryStream = useCallback((attempt: number, controller: AbortController) => {
        if (attempt >= RECONNECT_DELAYS_MS.length) {
            if (reconnectRef.current === controller) reconnectRef.current = null;
            return;
        }
        void (async () => {
            try {
                await delay(RECONNECT_DELAYS_MS[attempt], { signal: controller.signal });
            } catch {
                return;
            }
            if (controller.signal.aborted || statusRef.current !== 'recording') return;
            try {
                await senderRef.current?.restartStream();
            } catch (err) {
                reportError(err);
                retryStream(attempt + 1, controller);
                return;
            }
            if (reconnectRef.current === controller) reconnectRef.current = null;
            clearError();
        })();
    }, [clearError, reportError]);

    const scheduleReconnect = useCallback(() => {
        if (reconnectRef.current || statusRef.current !== 'recording') return;
        const controller = new AbortController();
        reconnectRef.current = controller;
        retryStream(0, controller);
    }, [retryStream]);

    useEffect(() => {
        return dictationClient.onPartial((dictationId, text) => {
            const activeDictationId = senderRef.current?.getDictationId();
            if (!activeDictationId || dictationId !== activeDictationId) {
                return;
            }
            latestPartialRef.current = text;
            setPartialTranscript(text);
        });
    }, []);

    useEffect(() => {
        return dictationClient.subscribeConnectionStatus((connected) => {
            if (!connected) {
                scheduleReconnect();
                return;
            }
            if (statusRef.current !== 'recording') {
                return;
            }
            void senderRef.current?.restartStream().catch((err) => {
                reportError(err);
                scheduleReconnect();
            });
        });
    }, [reportError, scheduleReconnect]);

    const audio = useDictationAudioSource({
        onPcmSegment: (audioData) => {
            senderRef.current?.enqueueSegment(audioData);
        },
        onError: (err) => {
            onErrorRef.current?.(err);
        },
    });
    const audioStopRef = useRef(audio.stop);
    useEffect(() => {
        audioStopRef.current = audio.stop;
    }, [audio.stop]);

    const handleSuccess = useCallback(
        (text: string): string | null => {
            setDuration(0);
            setStatus('idle');
            const transcriptText = text.trim().length > 0 ? text.trim() : latestPartialRef.current.trim();
            clearStreamingState();
            if (!transcriptText) {
                return null;
            }
            onTranscriptRef.current?.(transcriptText);
            return transcriptText;
        },
        [clearStreamingState],
    );

    const handleFailure = useCallback(
        (failure: unknown) => {
            if (senderRef.current?.hasSegments()) {
                setStatus('failed');
            } else {
                setStatus('idle');
            }
            reportError(failure);
        },
        [reportError],
    );

    const startDictation = useCallback(async () => {
        const gate = actionGateRef.current;
        if (gate.starting || gate.confirming || gate.cancelling) {
            return false;
        }
        if (statusRef.current !== 'idle') {
            return false;
        }
        if (canStart && !canStart()) {
            return false;
        }

        gate.starting = true;
        clearError();
        setPartialTranscript('');
        setDuration(0);
        setStatus('recording');
        statusRef.current = 'recording';
        clearStreamingState();

        try {
            if (!(await audio.start())) {
                return statusRef.current === 'recording';
            }
            startDurationTracking();
            await senderRef.current?.restartStream().catch((err) => {
                reportError(err);
                scheduleReconnect();
            });
            return true;
        } catch (err) {
            await audio.stop().catch(() => undefined);
            stopDurationTracking();
            setStatus('idle');
            statusRef.current = 'idle';
            reportError(err);
            return false;
        } finally {
            gate.starting = false;
        }
    }, [audio, canStart, clearError, clearStreamingState, reportError, scheduleReconnect, startDurationTracking, stopDurationTracking]);

    const cancelDictation = useCallback(async () => {
        const gate = actionGateRef.current;
        if (gate.cancelling) {
            return;
        }
        if (statusRef.current !== 'recording' && statusRef.current !== 'uploading') {
            return;
        }
        gate.cancelling = true;
        stopReconnecting();
        stopDurationTracking();
        setDuration(0);
        clearError();

        setStatus('idle');
        statusRef.current = 'idle';
        try {
            senderRef.current?.cancel();
        } catch {
            // no-op
        }
        clearStreamingState();

        try {
            await audio.stop();
        } catch {
            // Cancelled anyway; mic teardown failures are not user-actionable.
        } finally {
            gate.cancelling = false;
        }
    }, [audio, clearError, clearStreamingState, stopDurationTracking, stopReconnecting]);

    const confirmDictation = useCallback(async (onAccepted?: () => void): Promise<string | null> => {
        const gate = actionGateRef.current;
        if (gate.confirming) {
            return null;
        }
        if (statusRef.current !== 'recording') {
            return null;
        }

        gate.confirming = true;
        stopReconnecting();
        clearError();
        stopDurationTracking();

        try {
            onAccepted?.();
            await audio.stop();
            setStatus('uploading');
            statusRef.current = 'uploading';

            const finalSeq = senderRef.current?.getFinalSeq() ?? -1;
            if (finalSeq < 0) {
                return handleSuccess('');
            }

            const result = await senderRef.current!.finish(finalSeq);
            return handleSuccess(result.text);
        } catch (err) {
            handleFailure(err);
            return null;
        } finally {
            gate.confirming = false;
        }
    }, [audio, clearError, handleFailure, handleSuccess, stopDurationTracking, stopReconnecting]);

    const retryFailedDictation = useCallback(async (): Promise<string | null> => {
        if (statusRef.current !== 'failed' || !senderRef.current?.hasSegments()) {
            return null;
        }
        clearError();
        setStatus('uploading');
        statusRef.current = 'uploading';

        try {
            senderRef.current.resetStreamForReplay();
            const finalSeq = senderRef.current.getFinalSeq();
            const result = await senderRef.current.finish(finalSeq);
            return handleSuccess(result.text);
        } catch (err) {
            handleFailure(err);
            return null;
        }
    }, [clearError, handleFailure, handleSuccess]);

    const acceptPartialTranscript = useCallback((): string | null => {
        if (statusRef.current !== 'failed') {
            return null;
        }
        const text = latestPartialRef.current.trim();
        setDuration(0);
        setStatus('idle');
        statusRef.current = 'idle';
        clearError();
        try {
            senderRef.current?.cancel();
        } catch {
            // no-op
        }
        clearStreamingState();
        if (!text) {
            return null;
        }
        onTranscriptRef.current?.(text);
        return text;
    }, [clearError, clearStreamingState]);

    const discardFailedDictation = useCallback(() => {
        setDuration(0);
        setStatus('idle');
        statusRef.current = 'idle';
        clearError();
        clearStreamingState();
    }, [clearError, clearStreamingState]);

    useEffect(() => {
        if (status !== 'recording' || errorReason !== 'model_download_in_progress') {
            return;
        }
        const interval = setInterval(() => {
            if (statusRef.current !== 'recording' || senderRef.current?.getDictationId()) {
                return;
            }
            senderRef.current?.restartStream().then(() => {
                clearError();
            }).catch((err) => {
                reportError(err);
            });
        }, 3000);
        return () => clearInterval(interval);
    }, [status, errorReason, clearError, reportError]);

    useEffect(() => {
        const actionGate = actionGateRef.current;
        return () => {
            stopReconnecting();
            stopDurationTracking();
            if (finalizeOnUnmountRef.current && (statusRef.current === 'uploading' || actionGate.confirming)) {
                return;
            }
            const sender = senderRef.current;
            if (finalizeOnUnmountRef.current && sender && statusRef.current === 'recording') {
                void audioStopRef.current()
                    .catch(() => undefined)
                    .then(async () => {
                        const finalSeq = sender.getFinalSeq();
                        if (finalSeq < 0) {
                            sender.cancel();
                            return latestPartialRef.current.trim();
                        }
                        try {
                            const result = await sender.finish(finalSeq);
                            return result.text.trim() || latestPartialRef.current.trim();
                        } catch {
                            return latestPartialRef.current.trim();
                        }
                    })
                    .then((text) => {
                        if (text) onTranscriptRef.current?.(text);
                    })
                    .catch(() => undefined);
                return;
            }
            void audioStopRef.current().catch(() => undefined);
            sender?.cancel();
        };
    }, [stopDurationTracking, stopReconnecting]);

    const takeRecording = useCallback((reuseStream: boolean) => {
        const stream = reuseStream ? audio.detachStream() : undefined;
        void audio.stop().catch(() => {});
        const chunks = senderRef.current?.recordedSegments() ?? [];
        void cancelDictation();
        return { chunks, stream };
    }, [audio, cancelDictation]);

    return {
        takeRecording,
        status,
        isRecording: status === 'recording',
        isProcessing: status === 'uploading',
        partialTranscript,
        subscribeLevel: audio.subscribeLevel,
        duration,
        error,
        errorReason,
        startDictation,
        confirmDictation,
        cancelDictation,
        retryFailedDictation,
        acceptPartialTranscript,
        discardFailedDictation,
    };
}
