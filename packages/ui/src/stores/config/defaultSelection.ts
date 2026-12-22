import { type ConfigSlice, type DirectoryScopedConfig, type ConfigStore } from './types';
import {
    isStaleAutoSelection,
    resolveProviderModelSelection,
    inheritedDefaultsFor,
    readFallbackModelPrefs,
    resolveDefaultModelSelection,
    resolveSelectionWithManualGuard,
    variantAfterResolve,
} from './selectionResolution';
import {
    fromDirectoryKey,
    normalizeConfigPath as resolveConfigDirectory,
    toDirectoryKey,
    toConfigDirectoryKey,
} from './directories';
import { getProjectDefaultsForConfigDirectory, readProjectDefaults } from './projectDefaults';
import { hasLiveCatalog, createEmptyDirectoryScopedConfig } from './directorySnapshots';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useSelectionStore } from '@/sync/selection-store';
import { captureConfigRuntimeContext, isConfigRuntimeContextCurrent } from './runtime';
import { getSyncConfig } from '@/sync/sync-refs';
import { piClient } from '@/lib/pi/client';
import { configModelIdentifier } from '@/lib/pi/projection';
import { markStartupTrace } from '@/lib/startupTrace';

export const createDefaultSelection: ConfigSlice<
    | 'dropStaleAutoSelection'
    | 'applyDefaultModelSelection'
    | 'restoreSelection'
    | 'resolveDirectoryDefaultSelection'
    | 'applyHostConfigDefaults'
> = (set, get) => ({
    dropStaleAutoSelection: () => {
        const current = get();
        if (!isStaleAutoSelection(current.settingsDefaultsLoaded, current.currentProviderId, current.currentModelId)) return;
        const projectDefaults = getProjectDefaultsForConfigDirectory(fromDirectoryKey(current.activeDirectoryKey));
        const resolved = resolveProviderModelSelection({
            providers: current.providers,
            catalogLoaded: hasLiveCatalog(current, current.activeDirectoryKey),
            configuredDefaults: [
                { model: projectDefaults.projectDefaultModel, variant: projectDefaults.projectDefaultVariant },
                { model: current.settingsDefaultModel, variant: current.settingsDefaultVariant },
            ],
            inheritedDefaults: inheritedDefaultsFor(current.hostDefaultModel),
            allowFallback: true,
            fallbackPrefs: readFallbackModelPrefs(get().settingsDefaultsLoaded),
        });
        if (!resolved) return;
        set((state) => {
            const directoryKey = state.activeDirectoryKey;
            const baseSnapshot: DirectoryScopedConfig = state.directoryScoped[directoryKey] ?? {
                providers: state.providers,
                currentProviderId: state.currentProviderId,
                currentModelId: state.currentModelId,
                currentVariant: state.currentVariant,
                selectedProviderId: state.selectedProviderId,
                defaultProviders: state.defaultProviders,
            };
            const nextSnapshot: DirectoryScopedConfig = {
                ...baseSnapshot,
                currentProviderId: resolved.providerId,
                currentModelId: resolved.modelId,
                currentVariant: resolved.variant ?? undefined,
                currentVariantSelection: { override: undefined, inherited: resolved.variant },
                selectionSource: "auto",
            };
            return {
                currentProviderId: resolved.providerId,
                currentModelId: resolved.modelId,
                currentVariant: resolved.variant ?? undefined,
                currentVariantSelection: { override: undefined, inherited: resolved.variant },
                selectionSource: "auto",
                directoryScoped: { ...state.directoryScoped, [directoryKey]: nextSnapshot },
            };
        });
        const sessionId = useSessionUIStore.getState().currentSessionId;
        if (sessionId) {
            useSelectionStore.getState().saveSessionModelSelection(sessionId, resolved.providerId, resolved.modelId);
        }
    },

    applyDefaultModelSelection: (options) => {
        const projectDefaults = options ?? getProjectDefaultsForConfigDirectory(fromDirectoryKey(get().activeDirectoryKey));
        const {
            providers,
            settingsDefaultModel,
            settingsDefaultVariant,
            hostDefaultModel,
        } = get();

        const {
            providerId: resolvedProviderId,
            modelId: resolvedModelId,
            variant: resolvedVariant,
        } = resolveDefaultModelSelection({
            providers,
            catalogLoaded: hasLiveCatalog(get(), get().activeDirectoryKey),
            ...projectDefaults,
            settingsDefaultModel,
            settingsDefaultVariant,
            hostDefaultModel,
            allowFallback: get().settingsDefaultsLoaded,
            fallbackPrefs: readFallbackModelPrefs(get().settingsDefaultsLoaded),
        });

        set((state) => {
            const directoryKey = state.activeDirectoryKey;
            const baseSnapshot: DirectoryScopedConfig = state.directoryScoped[directoryKey] ?? {
                providers: state.providers,
                currentProviderId: state.currentProviderId,
                currentModelId: state.currentModelId,
                currentVariant: state.currentVariant,
                selectedProviderId: state.selectedProviderId,
                defaultProviders: state.defaultProviders,
            };

            const nextSnapshot: DirectoryScopedConfig = {
                ...baseSnapshot,
                currentProviderId: resolvedProviderId ?? '',
                currentModelId: resolvedModelId ?? '',
                currentVariant: resolvedVariant ?? undefined,
                currentVariantSelection: { override: undefined, inherited: resolvedVariant },
                selectionSource: "auto",
            };

            return {
                currentProviderId: nextSnapshot.currentProviderId,
                currentModelId: nextSnapshot.currentModelId,
                currentVariant: resolvedVariant ?? undefined,
                currentVariantSelection: { override: undefined, inherited: resolvedVariant },
                selectionSource: "auto",
                directoryScoped: {
                    ...state.directoryScoped,
                    [directoryKey]: nextSnapshot,
                },
            };
        });
    },

    restoreSelection: (selection) => set((state) => ({
        ...selection,
        directoryScoped: {
            ...state.directoryScoped,
            [state.activeDirectoryKey]: {
                ...(state.directoryScoped[state.activeDirectoryKey] ?? createEmptyDirectoryScopedConfig(state.providers)),
                ...selection,
            },
        },
    })),

    resolveDirectoryDefaultSelection: async (directory) => {
        const runtimeContext = captureConfigRuntimeContext();
        const configDirectory = resolveConfigDirectory(directory);
        if (!configDirectory) return null;
        const directoryKey = toDirectoryKey(configDirectory);
        const source = 'resolveDirectoryDefaultSelection';
        const [, config] = await Promise.all([
            get().loadProviders({ directory: configDirectory, source }).catch(() => undefined),
            getSyncConfig(configDirectory) ?? piClient.getConfig(configDirectory).catch(() => undefined),
        ]);
        if (!isConfigRuntimeContextCurrent(runtimeContext)) return null;

        const state = get();
        const snapshot = state.directoryScoped[directoryKey];
        const isActive = state.activeDirectoryKey === directoryKey;
        const resolved = resolveDefaultModelSelection({
            providers: isActive ? state.providers : (snapshot?.providers ?? []),
            catalogLoaded: hasLiveCatalog(state, directoryKey),
            ...readProjectDefaults(configDirectory),
            settingsDefaultModel: state.settingsDefaultModel,
            settingsDefaultVariant: state.settingsDefaultVariant,
            hostDefaultModel: config ? configModelIdentifier(config.model) : snapshot?.hostDefaultModel,
            allowFallback: state.settingsDefaultsLoaded,
            fallbackPrefs: readFallbackModelPrefs(get().settingsDefaultsLoaded),
        });
        if (!resolved.providerId || !resolved.modelId) return null;
        return {
            providerId: resolved.providerId,
            modelId: resolved.modelId,
            variant: resolved.variant,
        };
    },

    applyHostConfigDefaults: (directory, source = "syncConfig", config) => {
        const eventDirectory = directory ?? fromDirectoryKey(get().activeDirectoryKey);
        const directoryKey = toConfigDirectoryKey(eventDirectory);
        const configDirectory = fromDirectoryKey(directoryKey);
        const syncedConfig = config
            ?? getSyncConfig(eventDirectory ?? undefined)
            ?? getSyncConfig(configDirectory ?? undefined);
        if (!syncedConfig) {
            return;
        }

        const hostDefaultModel = configModelIdentifier(syncedConfig.model);
        const projectDefaults = getProjectDefaultsForConfigDirectory(configDirectory);

        set((state) => {
            const snapshot = state.directoryScoped[directoryKey];
            const isActive = state.activeDirectoryKey === directoryKey;
            const providers = isActive ? state.providers : (snapshot?.providers ?? []);
            const baseSnapshot: DirectoryScopedConfig = snapshot ?? createEmptyDirectoryScopedConfig(providers);
            const defaultsChanged = baseSnapshot.hostDefaultModel !== hostDefaultModel
                || (isActive && state.hostDefaultModel !== hostDefaultModel);
            const defaultsSnapshot: DirectoryScopedConfig = {
                ...baseSnapshot,
                providers,
                hostDefaultModel,
            };
            const nextState: Partial<ConfigStore> = {
                directoryScoped: {
                    ...state.directoryScoped,
                    [directoryKey]: defaultsSnapshot,
                },
            };

            if (isActive) {
                nextState.hostDefaultModel = hostDefaultModel;
            }

            const selectionSource = isActive ? state.selectionSource : (snapshot?.selectionSource ?? "auto");

            if (providers.length === 0) {
                if (!defaultsChanged) {
                    return state;
                }
                return nextState;
            }

            const resolved = resolveDefaultModelSelection({
                providers,
                catalogLoaded: hasLiveCatalog(state, directoryKey),
                projectDefaultModel: projectDefaults.projectDefaultModel,
                projectDefaultVariant: projectDefaults.projectDefaultVariant,
                settingsDefaultModel: state.settingsDefaultModel,
                settingsDefaultVariant: state.settingsDefaultVariant,
                hostDefaultModel,
                allowFallback: state.settingsDefaultsLoaded,
                fallbackPrefs: readFallbackModelPrefs(get().settingsDefaultsLoaded),
            });

            if (!resolved.providerId || !resolved.modelId) {
                if (!defaultsChanged) {
                    return state;
                }
                return nextState;
            }

            const currentProviderId = isActive ? state.currentProviderId : baseSnapshot.currentProviderId;
            const currentModelId = isActive ? state.currentModelId : baseSnapshot.currentModelId;
            const currentVariant = isActive ? state.currentVariant : baseSnapshot.currentVariant;
            const nextSelection = resolveSelectionWithManualGuard({
                currentProviderId,
                currentModelId,
                currentVariant,
                selectionSource,
                resolvedProviderId: resolved.providerId,
                resolvedModelId: resolved.modelId,
                resolvedVariant: resolved.variant,
            });

            const heldVariantSelection = isActive ? state.currentVariantSelection : baseSnapshot.currentVariantSelection;
            const nextVariant = variantAfterResolve(heldVariantSelection, nextSelection.variant);
            const nextSnapshot: DirectoryScopedConfig = {
                ...defaultsSnapshot,
                providers,
                currentVariantSelection: nextSelection.selectionSource === 'manual'
                    || heldVariantSelection?.override !== undefined
                    ? heldVariantSelection
                    : { override: undefined, inherited: nextSelection.variant },
                ...(nextSelection.providerId && nextSelection.modelId
                    ? {
                        currentProviderId: nextSelection.providerId,
                        currentModelId: nextSelection.modelId,
                        currentVariant: nextVariant,
                    }
                    : {}),
                selectionSource: nextSelection.selectionSource,
            };

            const selectionChanged = baseSnapshot.currentProviderId !== nextSnapshot.currentProviderId
                || baseSnapshot.currentModelId !== nextSnapshot.currentModelId
                || baseSnapshot.currentVariant !== nextSnapshot.currentVariant
                || baseSnapshot.selectedProviderId !== nextSnapshot.selectedProviderId
                || (baseSnapshot.selectionSource ?? "auto") !== nextSnapshot.selectionSource
                || (isActive && (
                    state.selectionSource !== nextSelection.selectionSource
                    || (nextSelection.providerId !== undefined && nextSelection.modelId !== undefined && (
                        state.currentProviderId !== nextSelection.providerId
                        || state.currentModelId !== nextSelection.modelId
                        || state.currentVariant !== nextVariant
                    ))
                ));

            if (!defaultsChanged && !selectionChanged) {
                return state;
            }

            nextState.directoryScoped = {
                ...state.directoryScoped,
                [directoryKey]: nextSnapshot,
            };

            if (isActive) {
                nextState.selectionSource = nextSelection.selectionSource;
                if (nextSelection.providerId && nextSelection.modelId) {
                    nextState.currentProviderId = nextSelection.providerId;
                    nextState.currentModelId = nextSelection.modelId;
                    nextState.currentVariant = nextVariant;
                    nextState.currentVariantSelection = nextSnapshot.currentVariantSelection ?? { override: undefined, inherited: nextSelection.variant };
                }
            }

            markStartupTrace('config.hostConfigDefaultsApplied', { directoryKey, eventDirectory, source });
            return nextState;
        });
    },
});
