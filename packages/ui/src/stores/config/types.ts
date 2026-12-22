import { type Model, type Provider, type Config } from '@/lib/pi/model';
import { type ProjectConfigError } from '@/lib/chat/configError';
import { type ModelMetadata } from '@/types';
import { type VoiceApiKeyState, type VoiceApiKeyKind } from '@/lib/voiceKeysApi';
import { type UseBoundStore, type StoreApi } from 'zustand';

export type ProviderModel = Model;
export type ProviderWithModelList = Provider & { models: Model[] };

export type GitModelSelection = { providerId: string; modelId: string };
export type ProviderModelSelection = { providerId: string; modelId: string; variant?: string | null } | null;

export type DefaultModelSelection = {
    providerId?: string;
    modelId?: string;
    variant?: string | null;
};

type DirectoryDefaultSelection = {
    providerId: string;
    modelId: string;
    variant?: string | null;
};

export interface DirectoryScopedConfig {
    providersLoaded?: boolean;

    providers: ProviderWithModelList[];
    currentProviderId: string;
    currentModelId: string;
    currentVariant?: string | undefined;
    currentVariantSelection?: CurrentVariantSelection;
    selectedProviderId: string;
    defaultProviders: { [key: string]: string };
    hostDefaultModel?: string;
    selectionSource?: "auto" | "manual";
}

export type CurrentVariantSelection = {
    override: string | null | undefined;
    inherited: string | null | undefined;
};

export type PickedSelection = Pick<
    ConfigStore,
    'currentProviderId' | 'currentModelId' | 'currentVariant' | 'currentVariantSelection' | 'selectionSource'
>;

export interface ConfigStore {

    activeDirectoryKey: string;
    directoryScoped: Record<string, DirectoryScopedConfig>;
    configRuntimeKey: string;
    catalogReloadRevision: number;

    providers: ProviderWithModelList[];
    providersLoaded: boolean;
    currentProviderId: string;
    currentModelId: string;
    currentVariant: string | undefined;
    currentVariantSelection: CurrentVariantSelection;
    selectedProviderId: string;
    defaultProviders: { [key: string]: string };
    selectionSource: "auto" | "manual";
    isConnected: boolean;
    hasEverConnected: boolean;
    connectionPhase: "connecting" | "connected" | "reconnecting";
    lastDisconnectReason: string | null;
    lastInitFailure: InitFailure | null;
    projectConfigErrors: Record<string, ProjectConfigError>;
    settingsOnlyProviders: Record<string, ProviderWithModelList[]>;
    isInitialized: boolean;
    modelsMetadata: Map<string, ModelMetadata>;
    settingsDefaultModel: string | undefined;
    settingsDefaultsLoaded: boolean;
    settingsDefaultsUnavailable: boolean;
    settingsDefaultVariant: string | undefined;
    hostDefaultModel: string | undefined;
    settingsAutoCreateWorktree: boolean;

    settingsZenModel: string | undefined;
    voiceProvider: 'browser' | 'local' | 'openai' | 'openai-compatible' | 'say';
    setVoiceProvider: (provider: 'browser' | 'local' | 'openai' | 'openai-compatible' | 'say') => void;
    speechRate: number;
    sayVoice: string;
    browserVoice: string;
    localTtsVoiceId: number;
    localTtsModelId: string;
    openaiVoice: string;
    voiceApiKeys: VoiceApiKeyState;
    openaiCompatibleUrl: string;
    openaiCompatibleVoice: string;
    openaiCompatibleTtsModel: string;
    openaiCompatibleTtsEndpointPath: string;
    dictationEnabled: boolean;
    dictationAutoSend: boolean;
    sttProvider: 'local' | 'openai-compatible';
    sttServerUrl: string;
    sttModel: string;
    sttEndpointPath: string;
    sttLocalModel: string;
    sttLanguage: string;
    showMessageTTSButtons: boolean;
    autoReadAloudEnabled: boolean;
    summarizeMessageTTS: boolean;
    summarizeVoiceConversation: boolean;
    summarizeCharacterThreshold: number;
    summarizeMaxLength: number;
    setSpeechRate: (rate: number) => void;
    setSayVoice: (voice: string) => void;
    setBrowserVoice: (voice: string) => void;
    setLocalTtsVoiceId: (voiceId: number) => void;
    setLocalTtsModelId: (modelId: string) => void;
    setOpenaiVoice: (voice: string) => void;
    setVoiceApiKey: (kind: VoiceApiKeyKind, apiKey: string | null) => Promise<boolean>;
    refreshVoiceApiKeys: (options?: { force?: boolean }) => Promise<void>;
    setOpenaiCompatibleUrl: (url: string) => void;
    setOpenaiCompatibleVoice: (voice: string) => void;
    setOpenaiCompatibleTtsModel: (model: string) => void;
    setOpenaiCompatibleTtsEndpointPath: (path: string) => void;
    setDictationEnabled: (enabled: boolean) => void;
    setDictationAutoSend: (enabled: boolean) => void;
    setSttProvider: (provider: 'local' | 'openai-compatible') => void;
    setSttServerUrl: (url: string) => void;
    setSttModel: (model: string) => void;
    setSttEndpointPath: (path: string) => void;
    setSttLocalModel: (model: string) => void;
    setSttLanguage: (lang: string) => void;
    setShowMessageTTSButtons: (show: boolean) => void;
    setAutoReadAloudEnabled: (enabled: boolean) => void;
    setSummarizeMessageTTS: (enabled: boolean) => void;
    setSummarizeVoiceConversation: (enabled: boolean) => void;
    setSummarizeCharacterThreshold: (threshold: number) => void;
    setSummarizeMaxLength: (maxLength: number) => void;

    activateDirectory: (directory: string | null | undefined, options?: { preserveManualModel?: boolean }) => Promise<void>;

    loadProviders: (options?: { directory?: string | null; source?: string; fresh?: boolean }) => Promise<void>;
    loadSessionDefaults: () => Promise<boolean>;
    invalidateModelMetadataCache: () => void;
    invalidateProviderCache: (directory?: string | null) => void;
    setProvider: (providerId: string) => void;
    setModel: (modelId: string) => void;
    setCurrentVariant: (variant: string | undefined) => void;
    setCurrentVariantOverride: (override: string | null | undefined, inherited: string | null | undefined) => void;
    cycleCurrentVariant: () => string | undefined;
    getCurrentModelVariants: () => string[];
    getDefaultVariantForModel: (providerId: string, modelId: string, directory?: string | null) => string | undefined;
    applyDefaultModelSelection: (options?: { projectDefaultModel?: string; projectDefaultVariant?: string }) => void;
    restoreSelection: (selection: PickedSelection) => void;
    resolveDirectoryDefaultSelection: (directory: string) => Promise<DirectoryDefaultSelection | null>;
    dropStaleAutoSelection: () => void;
    applyHostConfigDefaults: (directory?: string | null, source?: string, config?: Config) => void;
    setSelectedProvider: (providerId: string) => void;
    saveSessionDefaults: (update: import('@pialo/contracts').HostDefaultModelUpdate) => Promise<void>;
    setSettingsAutoCreateWorktree: (enabled: boolean) => void;
    setSettingsZenModel: (model: string | undefined) => void;
    getResolvedGitGenerationModel: () => { providerId: string; modelId: string } | null;
    probeConnection: (options?: { timeoutMs?: number }) => Promise<boolean>;
    checkConnection: () => Promise<boolean>;
    initializeApp: () => Promise<void>;
    getCurrentProvider: () => ProviderWithModelList | undefined;
    getCurrentModel: () => ProviderModel | undefined;
    getModelMetadata: (providerId: string, modelId: string) => ModelMetadata | undefined;
}

declare global {
    interface Window {
        __zustand_config_store__?: UseBoundStore<StoreApi<ConfigStore>>;
    }
}

export type InitFailure = {
    step: 'serverUnreachable' | 'hostUnavailable' | 'unexpected';
    message: string | null;
};

export type ConfigSlice<K extends keyof ConfigStore> = (set: StoreApi<ConfigStore>["setState"], get: StoreApi<ConfigStore>["getState"]) => Pick<ConfigStore, K>;
