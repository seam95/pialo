import { create } from 'zustand';
import { z } from 'zod';

const languageCode = z.string().regex(/^[a-z]{2,3}$/);
const preferencesSchema = z.object({
    local: z.array(z.object({
        language: languageCode,
        model: z.string(),
        speakerId: z.number().int().nonnegative(),
    })),
    say: z.array(z.object({
        language: languageCode,
        voice: z.string(),
    })),
});

export type LanguageVoicePreferences = z.infer<typeof preferencesSchema>;
export type LanguageVoiceProvider = keyof LanguageVoicePreferences;

const STORAGE_KEY = 'pialo.languageVoices.v1';

function readStoredPreferences(): LanguageVoicePreferences {
    try {
        const stored = typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_KEY) : null;
        if (stored) {
            return preferencesSchema.parse(JSON.parse(stored));
        }
    } catch {
        return { local: [], say: [] };
    }
    return { local: [], say: [] };
}

export const useLanguageVoices = create<LanguageVoicePreferences>(() => readStoredPreferences());

export function resetLanguageVoicesFromStorage(): void {
    useLanguageVoices.setState(readStoredPreferences());
}

export function saveLanguageVoice(
    provider: LanguageVoiceProvider,
    code: string,
    choice?: { modelId: string; speakerId: number } | string,
): void {
    const state = useLanguageVoices.getState();
    const next: LanguageVoicePreferences = { ...state };
    if (provider === 'local') {
        next.local = state.local.filter((entry) => entry.language !== code);
        if (typeof choice === 'object') {
            next.local.push({ language: code, model: choice.modelId, speakerId: choice.speakerId });
        }
    } else {
        next.say = state.say.filter((entry) => entry.language !== code);
        if (typeof choice === 'string') {
            next.say.push({ language: code, voice: choice });
        }
    }
    useLanguageVoices.setState(next);
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
        return;
    }
}

export function languageVoiceRequest(provider: LanguageVoiceProvider, mode?: string) {
    const choices = useLanguageVoices.getState()[provider];
    return mode === 'auto' && choices.length > 0 ? { languageVoices: choices } : {};
}
