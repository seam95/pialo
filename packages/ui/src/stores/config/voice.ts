import { type ConfigSlice } from './types';
import { EMPTY_VOICE_API_KEYS, updateVoiceApiKeys, migrateLegacyVoiceApiKeys, fetchVoiceApiKeys } from '@/lib/voiceKeysApi';
import { getSafeStorage } from '../utils/safeStorage';
import { captureRuntimeInstance, getRuntimeKey } from '@/lib/runtime-switch';
import { updateDesktopSettings } from '@/lib/persistence';
import { toast } from '@/components/ui';
import { formatMessage, useI18nStore } from '@/lib/i18n';

let voiceApiKeysLoad: { runtimeKey: string; promise: Promise<void> } | null = null;

type PersistedVoiceKey =
    | 'dictationEnabled'
    | 'dictationAutoSend'
    | 'sttProvider'
    | 'sttServerUrl'
    | 'sttModel'
    | 'sttEndpointPath'
    | 'sttLocalModel'
    | 'sttLanguage';

const VOICE_SAVE_FAILED_TOAST_ID = 'settings-voice-save-failed';

export const createVoiceSettings: ConfigSlice<
    | 'voiceProvider'
    | 'speechRate'
    | 'sayVoice'
    | 'localTtsVoiceId'
    | 'localTtsModelId'
    | 'browserVoice'
    | 'openaiVoice'
    | 'voiceApiKeys'
    | 'openaiCompatibleUrl'
    | 'openaiCompatibleVoice'
    | 'openaiCompatibleTtsModel'
    | 'openaiCompatibleTtsEndpointPath'
    | 'dictationEnabled'
    | 'dictationAutoSend'
    | 'sttProvider'
    | 'sttServerUrl'
    | 'sttModel'
    | 'sttEndpointPath'
    | 'sttLocalModel'
    | 'sttLanguage'
    | 'showMessageTTSButtons'
    | 'autoReadAloudEnabled'
    | 'summarizeMessageTTS'
    | 'summarizeVoiceConversation'
    | 'summarizeCharacterThreshold'
    | 'summarizeMaxLength'
    | 'setVoiceProvider'
    | 'setSpeechRate'
    | 'setSayVoice'
    | 'setLocalTtsVoiceId'
    | 'setLocalTtsModelId'
    | 'setBrowserVoice'
    | 'setOpenaiVoice'
    | 'setVoiceApiKey'
    | 'refreshVoiceApiKeys'
    | 'setOpenaiCompatibleUrl'
    | 'setOpenaiCompatibleVoice'
    | 'setOpenaiCompatibleTtsModel'
    | 'setOpenaiCompatibleTtsEndpointPath'
    | 'setDictationEnabled'
    | 'setDictationAutoSend'
    | 'setSttProvider'
    | 'setSttServerUrl'
    | 'setSttModel'
    | 'setSttEndpointPath'
    | 'setSttLocalModel'
    | 'setSttLanguage'
    | 'setShowMessageTTSButtons'
    | 'setAutoReadAloudEnabled'
    | 'setSummarizeMessageTTS'
    | 'setSummarizeVoiceConversation'
    | 'setSummarizeCharacterThreshold'
    | 'setSummarizeMaxLength'
> = (set, get) => {
    const persistVoiceSetting = <K extends PersistedVoiceKey>(
        key: K,
        value: ReturnType<typeof get>[K],
        storageKey: string,
    ) => {
        const previous = get()[key];
        const storage = getSafeStorage();
        const previousStored = storage.getItem(storageKey);
        const isCurrent = captureRuntimeInstance();
        set({ [key]: value });
        storage.setItem(storageKey, String(value));
        void updateDesktopSettings({ [key]: value })
            .catch(() => ({ ok: false }))
            .then((result) => {
                if (result.ok || !isCurrent()) return;
                if (get()[key] !== value) return;
                set({ [key]: previous });
                if (previousStored === null) storage.removeItem(storageKey);
                else storage.setItem(storageKey, previousStored);
                toast.error(formatMessage(useI18nStore.getState().dictionary, 'settings.voice.page.toast.saveFailed'), {
                    id: VOICE_SAVE_FAILED_TOAST_ID,
                });
            });
    };

    return ({
    voiceProvider: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.voiceProvider');
            if (saved === 'openai' || saved === 'browser' || saved === 'local' || saved === 'say' || saved === 'openai-compatible') return saved;
        }
        return 'browser';
    })(),
    speechRate: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.speechRate');
            if (saved) {
                const parsed = parseFloat(saved);
                if (!isNaN(parsed) && parsed >= 0.5 && parsed <= 2) return parsed;
            }
        }
        return 1;
    })(),
    sayVoice: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.sayVoice');
            if (saved) return saved;
        }
        return 'Samantha';
    })(),
    localTtsVoiceId: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.localTtsVoiceId');
            if (saved !== null) {
                const parsed = Number.parseInt(saved, 10);
                if (Number.isInteger(parsed) && parsed >= 0) return parsed;
            }
        }
        return 0;
    })(),
    localTtsModelId: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.localTtsModelId');
            if (saved) return saved;
        }
        return 'kokoro-en-v0_19';
    })(),

    browserVoice: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.browserVoice');
            if (saved) return saved;
        }
        return '';
    })(),
    openaiVoice: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.openaiVoice');
            if (saved) return saved;
        }
        return 'nova';
    })(),
    voiceApiKeys: EMPTY_VOICE_API_KEYS,
    openaiCompatibleUrl: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.openaiCompatibleUrl');
            if (saved) return saved;
        }
        return '';
    })(),
    openaiCompatibleVoice: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.openaiCompatibleVoice');
            if (saved) return saved;
        }
        return 'af_sky';
    })(),
    openaiCompatibleTtsModel: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.openaiCompatibleTtsModel');
            if (saved && saved !== 'speaches-ai/Kokoro-82M-v1.0-ONNX') return saved;
        }
        return 'kokoro';
    })(),
    openaiCompatibleTtsEndpointPath: getSafeStorage().getItem('pialo.openaiCompatibleTtsEndpointPath') ?? '',
    dictationEnabled: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.dictationEnabled');
            if (saved === 'false') return false;
        }
        return true;
    })(),
    dictationAutoSend: getSafeStorage().getItem('pialo.dictationAutoSend') === 'true',
    sttProvider: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.sttProvider');
            if (saved === 'local' || saved === 'openai-compatible') return saved;
            if (saved === 'server') return 'openai-compatible' as const;
        }
        return 'local' as const;
    })(),
    sttServerUrl: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.sttServerUrl');
            if (saved) return saved;
        }
        return 'http://localhost:8001/v1';
    })(),
    sttModel: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.sttModel');
            if (saved) return saved;
        }
        return 'deepdml/faster-whisper-large-v3-turbo-ct2';
    })(),
    sttEndpointPath: getSafeStorage().getItem('pialo.sttEndpointPath') ?? '',
    sttLocalModel: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.sttLocalModel');
            if (saved) return saved;
        }
        return '';
    })(),
    sttLanguage: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.sttLanguage');
            if (saved !== null) return saved;
        }
        return '';
    })(),
    showMessageTTSButtons: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.showMessageTTSButtons');
            if (saved === 'true') return true;
        }
        return false;
    })(),
    autoReadAloudEnabled: (() => {
        const saved = globalThis.window?.localStorage?.getItem('autoReadAloudEnabled');
        return saved === 'true';
    })(),
    summarizeMessageTTS: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.summarizeMessageTTS');
            if (saved === 'true') return true;
        }
        return false;
    })(),
    summarizeVoiceConversation: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.summarizeVoiceConversation');
            if (saved === 'true') return true;
        }
        return false;
    })(),
    summarizeCharacterThreshold: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.summarizeCharacterThreshold');
            if (saved) {
                const parsed = parseInt(saved, 10);
                if (!isNaN(parsed) && parsed >= 50 && parsed <= 2000) return parsed;
            }
        }
        return 200;
    })(),
    summarizeMaxLength: (() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('pialo.summarizeMaxLength');
            if (saved) {
                const parsed = parseInt(saved, 10);
                if (!isNaN(parsed) && parsed >= 50 && parsed <= 2000) return parsed;
            }
        }
        return 500;
    })(),

    setVoiceProvider: (provider: 'browser' | 'local' | 'openai' | 'openai-compatible' | 'say') => {
        set({ voiceProvider: provider });
        if (typeof window !== 'undefined') {
            localStorage.setItem('pialo.voiceProvider', provider);
        }
    },

    setSpeechRate: (rate: number) => {
        const clampedRate = Math.max(0.5, Math.min(2, rate));
        set({ speechRate: clampedRate });
        if (typeof window !== 'undefined') {
            localStorage.setItem('pialo.speechRate', String(clampedRate));
        }
    },



    setSayVoice: (voice: string) => {
        set({ sayVoice: voice });
        if (typeof window !== 'undefined') {
            localStorage.setItem('pialo.sayVoice', voice);
        }
    },

    setLocalTtsVoiceId: (voiceId: number) => {
        set({ localTtsVoiceId: voiceId });
        if (typeof window !== 'undefined') {
            localStorage.setItem('pialo.localTtsVoiceId', String(voiceId));
        }
    },

    setLocalTtsModelId: (modelId: string) => {
        set({ localTtsModelId: modelId });
        if (typeof window !== 'undefined') {
            localStorage.setItem('pialo.localTtsModelId', modelId);
        }
    },


    setBrowserVoice: (voice: string) => {
        set({ browserVoice: voice });
        if (typeof window !== 'undefined') {
            localStorage.setItem('pialo.browserVoice', voice);
        }
    },

    setOpenaiVoice: (voice: string) => {
        set({ openaiVoice: voice });
        if (typeof window !== 'undefined') {
            localStorage.setItem('pialo.openaiVoice', voice);
        }
    },

    setVoiceApiKey: async (kind, apiKey) => {
        const isCurrent = captureRuntimeInstance();
        try {
            const baseURL = kind === 'stt' ? get().sttServerUrl : get().openaiCompatibleUrl;
            const boundKey = apiKey ? { key: apiKey, baseURL } : null;
            const voiceApiKeys = await updateVoiceApiKeys(kind === 'openai'
                ? { openai: apiKey }
                : kind === 'stt' ? { stt: boundKey } : { openaiCompatible: boundKey });
            if (!isCurrent()) return false;
            set({ voiceApiKeys });
            return true;
        } catch (error) {
            console.warn('Failed to save voice API key:', error);
            return false;
        }
    },

    refreshVoiceApiKeys: (options) => {
        const runtimeKey = getRuntimeKey();
        const isCurrent = captureRuntimeInstance();
        if (!options?.force && voiceApiKeysLoad?.runtimeKey === runtimeKey) {
            return voiceApiKeysLoad.promise;
        }
        const promise = (async () => {
            try {
                const migrated = await migrateLegacyVoiceApiKeys();
                if (!isCurrent()) return;
                const voiceApiKeys = migrated ?? await fetchVoiceApiKeys();
                if (isCurrent()) set({ voiceApiKeys });
            } catch (error) {
                console.warn('Failed to read voice API keys:', error);
            }
        })().finally(() => { if (voiceApiKeysLoad?.promise === promise) voiceApiKeysLoad = null; });
        voiceApiKeysLoad = { runtimeKey, promise };
        return promise;
    },

    setOpenaiCompatibleUrl: (url: string) => {
        set({ openaiCompatibleUrl: url });
        if (typeof window !== 'undefined') {
            localStorage.setItem('pialo.openaiCompatibleUrl', url);
        }
    },


    setOpenaiCompatibleVoice: (voice: string) => {
        set({ openaiCompatibleVoice: voice });
        if (typeof window !== 'undefined') {
            localStorage.setItem('pialo.openaiCompatibleVoice', voice);
        }
    },

    setOpenaiCompatibleTtsModel: (model: string) => {
        set({ openaiCompatibleTtsModel: model });
        if (typeof window !== 'undefined') {
            localStorage.setItem('pialo.openaiCompatibleTtsModel', model);
        }
    },

    setOpenaiCompatibleTtsEndpointPath: (path: string) => {
        set({ openaiCompatibleTtsEndpointPath: path });
        getSafeStorage().setItem('pialo.openaiCompatibleTtsEndpointPath', path);
    },

    setDictationEnabled: (enabled: boolean) => {
        persistVoiceSetting('dictationEnabled', enabled, 'pialo.dictationEnabled');
    },


    setDictationAutoSend: (enabled: boolean) => {
        persistVoiceSetting('dictationAutoSend', enabled, 'pialo.dictationAutoSend');
    },

    setSttProvider: (provider: 'local' | 'openai-compatible') => {
        persistVoiceSetting('sttProvider', provider, 'pialo.sttProvider');
    },

    setSttServerUrl: (url: string) => {
        persistVoiceSetting('sttServerUrl', url, 'pialo.sttServerUrl');
    },


    setSttModel: (model: string) => {
        persistVoiceSetting('sttModel', model, 'pialo.sttModel');
    },

    setSttEndpointPath: (path: string) => {
        persistVoiceSetting('sttEndpointPath', path, 'pialo.sttEndpointPath');
    },

    setSttLocalModel: (model: string) => {
        persistVoiceSetting('sttLocalModel', model, 'pialo.sttLocalModel');
    },

    setSttLanguage: (lang: string) => {
        persistVoiceSetting('sttLanguage', lang, 'pialo.sttLanguage');
    },

    setShowMessageTTSButtons: (show: boolean) => {
        set({ showMessageTTSButtons: show });
        if (typeof window !== 'undefined') {
            localStorage.setItem('pialo.showMessageTTSButtons', String(show));
        }
    },

    setAutoReadAloudEnabled: (enabled: boolean) => {
        set({ autoReadAloudEnabled: enabled });
        globalThis.window?.localStorage?.setItem('autoReadAloudEnabled', String(enabled));
    },



    setSummarizeMessageTTS: (enabled: boolean) => {
        set({ summarizeMessageTTS: enabled });
        if (typeof window !== 'undefined') {
            localStorage.setItem('pialo.summarizeMessageTTS', String(enabled));
        }
    },

    setSummarizeVoiceConversation: (enabled: boolean) => {
        set({ summarizeVoiceConversation: enabled });
        if (typeof window !== 'undefined') {
            localStorage.setItem('pialo.summarizeVoiceConversation', String(enabled));
        }
    },

    setSummarizeCharacterThreshold: (threshold: number) => {
        const clamped = Math.max(50, Math.min(2000, threshold));
        set({ summarizeCharacterThreshold: clamped });
        if (typeof window !== 'undefined') {
            localStorage.setItem('pialo.summarizeCharacterThreshold', String(clamped));
        }
    },

    setSummarizeMaxLength: (maxLength: number) => {
        const clamped = Math.max(50, Math.min(2000, maxLength));
        set({ summarizeMaxLength: clamped });
        if (typeof window !== 'undefined') {
            localStorage.setItem('pialo.summarizeMaxLength', String(clamped));
        }
    },
    });
};
