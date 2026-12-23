import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { createRepeatingTimer } from '@/lib/timing/repeatingTimer';
import type { LocalTtsModelState } from '@/components/sections/pialo/localVoiceOptions';

export type SpeechModelDownloadSource = 'huggingface' | 'modelscope';

export interface LocalTtsModelRequestOptions {
    acceptedLicense?: string;
    source?: SpeechModelDownloadSource;
}

interface DownloadRequestBody {
    source: SpeechModelDownloadSource;
    acceptedLicense?: string;
}

const errorPayloadSchema = z.object({ error: z.string() });
const DOWNLOAD_SOURCE_STORAGE_KEY = 'pialo.speechModelSource.v1';

function readStoredDownloadSource(): SpeechModelDownloadSource | null {
    try {
        const value = window.localStorage.getItem(DOWNLOAD_SOURCE_STORAGE_KEY);
        return value === 'modelscope' || value === 'huggingface' ? value : null;
    } catch {
        return null;
    }
}

function writeStoredDownloadSource(source: SpeechModelDownloadSource) {
    try {
        window.localStorage.setItem(DOWNLOAD_SOURCE_STORAGE_KEY, source);
    } catch {
        return;
    }
}

export const useLocalTtsModels = () => {
    const [models, setModels] = useState<LocalTtsModelState[]>([]);
    const [requestingId, setRequestingId] = useState<string | null>(null);
    const [downloadSource, setDownloadSourceState] = useState<SpeechModelDownloadSource>(
        () => readStoredDownloadSource() ?? 'huggingface',
    );
    const [errorMessage, setErrorMessage] = useState<string | null>(null);

    const setDownloadSource = useCallback((source: SpeechModelDownloadSource) => {
        setDownloadSourceState(source);
        writeStoredDownloadSource(source);
    }, []);

    const refresh = useCallback(async () => {
        try {
            const response = await runtimeFetch('/api/dictation/status', { query: { provider: 'local' } });
            if (!response.ok) {
                return;
            }
            const data = await response.json();
            if (Array.isArray(data?.ttsModels)) {
                setModels(data.ttsModels);
            }
            if (!readStoredDownloadSource() && (data?.defaultDownloadSource === 'modelscope' || data?.defaultDownloadSource === 'huggingface')) {
                setDownloadSourceState(data.defaultDownloadSource);
            }
        } catch {
            return;
        }
    }, []);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    const anyDownloading = models.some((model) => model.downloading);
    useEffect(() => {
        if (!anyDownloading) {
            return;
        }
        const timer = createRepeatingTimer({
            onTick: () => {
                void refresh();
            },
            intervalMs: 2000,
        });
        timer.start();
        return () => timer.stop();
    }, [anyDownloading, refresh]);

    const request = useCallback(async (
        modelId: string,
        method: 'POST' | 'DELETE',
        options: LocalTtsModelRequestOptions = {},
    ) => {
        setRequestingId(modelId);
        setErrorMessage(null);
        try {
            const path = method === 'POST'
                ? `/api/dictation/models/${encodeURIComponent(modelId)}/download`
                : `/api/dictation/models/${encodeURIComponent(modelId)}`;
            let response: Response;
            if (method === 'POST') {
                const body: DownloadRequestBody = {
                    source: options.source ?? downloadSource,
                };
                if (options.acceptedLicense) {
                    body.acceptedLicense = options.acceptedLicense;
                }
                response = await runtimeFetch(path, {
                    method,
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body),
                });
            } else {
                response = await runtimeFetch(path, { method });
            }
            if (!response.ok) {
                const rawPayload: unknown = await response.json().catch(() => null);
                const parsed = errorPayloadSchema.safeParse(rawPayload);
                if (parsed.success && parsed.data.error.trim()) {
                    setErrorMessage(parsed.data.error);
                }
            }
            await refresh();
        } catch {
            return;
        } finally {
            setRequestingId(null);
        }
    }, [downloadSource, refresh]);

    return { models, requestingId, downloadSource, setDownloadSource, errorMessage, request, refresh };
};
