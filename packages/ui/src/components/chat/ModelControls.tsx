import React from 'react';
import { useChatColumnActions, useChatSessionSelection } from './chatColumnSession';
import { MobileModelButton } from './MobileModelButton';
import { EffortSlider } from './EffortSlider';
import { useModelMissingFromCatalog } from './agentAvailability';
import type { ModelMetadata } from '@/types';
import { findCatalogModel } from '@/lib/pi/model';
import { useSessionComposerModel } from './useSessionComposerModel';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { CopyModelIdButton } from './CopyModelIdButton';
import { MobileOverlayPanel } from '@/components/ui/MobileOverlayPanel';
import { MobileSheetRow } from '@/components/ui/MobileSheetList';
import { ProviderLogo } from '@/components/ui/ProviderLogo';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Icon } from "@/components/icon/Icon";
import { Spinner } from "@/components/ui/spinner";
import type { IconName } from "@/components/icon/icons";
import { ModelPickerCardBody, ModelPickerList, type ModelPickerEntry } from '@/components/model-picker/ModelPickerList';
import { isDesktopShell } from '@/lib/desktop';
import { useDeviceInfo } from '@/lib/device';
import { mergeModelMetadataWithLiveModel } from '@/lib/modelMetadata';
import { getModelDisplayName as getSharedModelDisplayName } from '@/lib/modelDisplay';
import { formatCompactNumber } from '@/lib/numberFormat';
import { cn } from '@/lib/utils';
import { usePopupSideOnOpen } from '@/components/ui/popup-side';
import { useWidthMorph } from '@/lib/motion/useSizeMorph';
import { useContextStore } from '@/stores/contextStore';
import { useConfigStore, selectKnownCatalogModel, selectProvidersForDirectory } from '@/stores/useConfigStore';
import { useSelectionStore } from '@/sync/selection-store';
import { useUIStore } from '@/stores/useUIStore';
import { useModelLists } from '@/hooks/useModelLists';
import { useIsTextTruncated } from '@/hooks/useIsTextTruncated';
import { formatEffortLabel, getEffortTone, getEffortToneClass, type MobileControlsPanel } from './mobileControlsUtils';
import { getCurrentIntlLocale, isRightToLeft, useI18n } from '@/lib/i18n';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { TooltipLabelWithShortcut } from '@/components/ui/action-toolbar';
import { markStartupTrace } from '@/lib/startupTrace';
import type { BtwSelection } from '@/stores/useBtwStore';
import { listModelVariantIds } from '@/lib/modelVariants';
import { effortMemoryKey, rememberEffort, resolveEffortChoice, resolveEffortForModelSelection } from '@/lib/modelEfforts';

type IconComponent = IconName;

type ProviderModel = Record<string, unknown> & { id?: string; name?: string };


const buildModelRefKey = (providerID: string, modelID: string) => `${providerID}:${modelID}`;


interface CapabilityDefinition {
    key: 'tool_call' | 'reasoning';
    icon: IconComponent;
    label: string;
    isActive: (metadata?: ModelMetadata) => boolean;
}

const CAPABILITY_DEFINITIONS: CapabilityDefinition[] = [
    {
        key: 'tool_call',
        icon: "tools",
        label: 'Tool calling',
        isActive: (metadata) => metadata?.tool_call === true,
    },
    {
        key: 'reasoning',
        icon: "brain-ai-3",
        label: 'Reasoning',
        isActive: (metadata) => metadata?.reasoning === true,
    },
];

interface ModalityIconDefinition {
    icon: IconComponent;
    label: string;
}

type ModalityIcon = {
    key: string;
    icon: IconComponent;
    label: string;
};

type ModelApplyResult = 'applied' | 'provider-missing' | 'model-missing';

const MODALITY_ICON_MAP: Record<string, ModalityIconDefinition> = {
    text: { icon: "text", label: 'Text' },
    image: { icon: "file-image", label: 'Image' },
    video: { icon: "file-video", label: 'Video' },
    audio: { icon: "file-music", label: 'Audio' },
    pdf: { icon: "file-pdf", label: 'PDF' },
};

const normalizeModality = (value: string) => value.trim().toLowerCase();

const getModalityIcons = (metadata: ModelMetadata | undefined, direction: 'input' | 'output'): ModalityIcon[] => {
    const modalityList = direction === 'input' ? metadata?.modalities?.input : metadata?.modalities?.output;
    if (!Array.isArray(modalityList) || modalityList.length === 0) {
        return [];
    }

    const uniqueValues = Array.from(new Set(modalityList.map((item) => normalizeModality(item))));

    const result: ModalityIcon[] = [];
    for (const modality of uniqueValues) {
        const definition = MODALITY_ICON_MAP[modality];
        if (!definition) {
            continue;
        }
        result.push({
            key: modality,
            icon: definition.icon,
            label: definition.label,
        });
    }
    return result;
};

const formatUsdCurrency = (value: number) => new Intl.NumberFormat(getCurrentIntlLocale(), {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 4,
    minimumFractionDigits: 2,
}).format(value);

const formatKnowledgeDate = (value: Date) => new Intl.DateTimeFormat(getCurrentIntlLocale(), { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(value);

const formatReleaseDate = (value: Date, timeZone?: string) => new Intl.DateTimeFormat(getCurrentIntlLocale(), {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone,
}).format(value);


const IconBadge: React.FC<{ iconName: IconComponent; label: string }> = ({ iconName, label }) => (
    <span
        className="flex size-5 items-center justify-center rounded-xl bg-muted/60 text-muted-foreground"
        title={label}
        aria-label={label}
        role="img"
    >
        <Icon name={iconName} className="size-3.5" />
    </span>
);

const formatTokens = (value?: number | null) => {
    if (typeof value !== 'number' || Number.isNaN(value)) {
        return '—';
    }

    if (value === 0) {
        return '0';
    }

    const formatted = formatCompactNumber(value);
    return formatted.endsWith('.0') ? formatted.slice(0, -2) : formatted;
};

const formatCost = (value?: number | null) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        return '—';
    }

    return formatUsdCurrency(value);
};

const getCapabilityIcons = (metadata?: ModelMetadata) => {
    const result: { key: string; icon: IconComponent; label: string }[] = [];
    for (const definition of CAPABILITY_DEFINITIONS) {
        if (definition.isActive(metadata)) {
            result.push({ key: definition.key, icon: definition.icon, label: definition.label });
        }
    }
    return result;
};

const formatKnowledge = (knowledge?: string) => {
    if (!knowledge) {
        return '—';
    }

    const match = knowledge.match(/^(\d{4})-(\d{2})$/);
    if (match) {
        const year = Number.parseInt(match[1], 10);
        const monthIndex = Number.parseInt(match[2], 10) - 1;
        const knowledgeDate = new Date(Date.UTC(year, monthIndex, 1));
        if (!Number.isNaN(knowledgeDate.getTime())) {
            return formatKnowledgeDate(knowledgeDate);
        }
    }

    return knowledge;
};

const formatDate = (value?: string) => {
    if (!value) {
        return '—';
    }

    const parsedDate = new Date(value);
    if (Number.isNaN(parsedDate.getTime())) {
        return value;
    }

    return formatReleaseDate(parsedDate, /^\d{4}-\d{2}-\d{2}$/.test(value) ? 'UTC' : undefined);
};

type ModelControlsProps = {
    className?: string;
    mobilePanel?: MobileControlsPanel;
    onMobilePanelChange?: (panel: MobileControlsPanel) => void;
    rememberVariantPicks?: boolean;
} & (
    | { selection?: never; sessionId?: never; modelSelectorOpen?: never; onModelSelectorOpenChange?: never }
    | {
        selection: BtwSelection;
        sessionId: string | null;
        modelSelectorOpen?: boolean;
        onModelSelectorOpenChange?: (open: boolean) => void;
    }
);

const ReadinessMark: React.FC<{ unavailable: boolean; className: string }> = ({ unavailable, className }) => (
    unavailable ? <Icon name="error-warning" className={className} /> : <Spinner className={className} />
);

export const ModelControls: React.FC<ModelControlsProps> = ({
    className,
    mobilePanel,
    onMobilePanelChange,
    selection,
    sessionId: controlledSessionId,
    rememberVariantPicks = true,
    modelSelectorOpen: controlledModelSelectorOpen,
    onModelSelectorOpenChange,
}) => {
    const { t } = useI18n();
    const { focusInput: focusColumnInput } = useChatColumnActions();
    const { directory: columnDirectory, sessionId: columnSessionId } = useChatSessionSelection();
    const currentSessionId = selection ? null : columnSessionId;
    const catalogDirectory = selection || currentSessionId ? columnDirectory ?? undefined : undefined;
    const sessionModel = useSessionComposerModel(currentSessionId, catalogDirectory);
    const isReady = useConfigStore((state) => state.isConnected);
    const isUnavailable = false;
    const readinessLabel = isUnavailable ? t('common.unavailable') : t('common.loading');
    const providers = useConfigStore((state) => selectProvidersForDirectory(state, catalogDirectory));
    const loadCatalogProviders = useConfigStore((state) => state.loadProviders);
    React.useEffect(() => {
        if (!catalogDirectory) return;
        if (!isReady) void loadCatalogProviders({ directory: catalogDirectory, source: 'ModelControls:column' });
    }, [catalogDirectory, isReady, loadCatalogProviders]);
    const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
    const answersModelShortcuts = !selection || onModelSelectorOpenChange !== undefined;
    const modelShortcut = answersModelShortcuts ? formatShortcutForDisplay(getEffectiveShortcutCombo('open_model_selector', shortcutOverrides), '') : undefined;
    const thinkingShortcut = answersModelShortcuts ? formatShortcutForDisplay(getEffectiveShortcutCombo('cycle_thinking_variant', shortcutOverrides), '') : undefined;
    const currentProviderId = useConfigStore((state) => selection ? selection.model?.providerId ?? ''
        : currentSessionId ? sessionModel?.providerId ?? '' : state.currentProviderId);
    const currentModelId = useConfigStore((state) => selection ? selection.model?.modelId ?? ''
        : currentSessionId ? sessionModel?.modelId ?? '' : state.currentModelId);
    const effectiveCurrentVariant = useConfigStore((state) => state.currentVariant);
    const currentVariantSelection = useConfigStore((state) => state.currentVariantSelection);
    let currentVariant = currentVariantSelection.override === null
        ? undefined
        : currentVariantSelection.override ?? effectiveCurrentVariant;
    if (selection) currentVariant = selection.variant ?? undefined;
    else if (currentSessionId) currentVariant = sessionModel?.variant ?? undefined;
    const settingsDefaultModel = useConfigStore((state) => state.settingsDefaultModel);
    const settingsDefaultVariant = useConfigStore((state) => state.settingsDefaultVariant);
    const getDefaultVariantForModel = useConfigStore((state) => state.getDefaultVariantForModel);
    const defaultsLoaded = useConfigStore((state) => state.settingsDefaultsLoaded);
    const providersResolved = useConfigStore((state) => state.providersLoaded);
    const modelSelectionReady = Boolean(currentModelId) || (selection ? isReady : defaultsLoaded && providersResolved);
    const setProvider = useConfigStore((state) => state.setProvider);
    const requestProviderConnect = useUIStore((state) => state.setSettingsProvidersConnectRequested);
    const setModel = useConfigStore((state) => state.setModel);
    const setCurrentVariant = useConfigStore((state) => state.setCurrentVariant);
    const setCurrentVariantOverride = useConfigStore((state) => state.setCurrentVariantOverride);
    const getModelMetadata = useConfigStore((state) => state.getModelMetadata);
    const tracedReadyRef = React.useRef(false);

    React.useEffect(() => {
        if (selection || tracedReadyRef.current || !isReady) return;
        tracedReadyRef.current = true;
        markStartupTrace('ModelControls:ready', {
            providers: providers.length,
            currentProviderId,
            currentModelId,
        });
    }, [currentModelId, currentProviderId, isReady, providers.length, selection]);

    const saveSessionModelSelection = useSelectionStore((state) => state.saveSessionModelSelection);

    const contextHydrated = useContextStore((state) => state.hasHydrated);

    const toggleFavoriteModel = useUIStore((state) => state.toggleFavoriteModel);
    const reorderFavoriteModel = useUIStore((state) => state.reorderFavoriteModel);
    const providerOrder = useUIStore((state) => state.providerOrder);
    const setProviderOrder = useUIStore((state) => state.setProviderOrder);
    const isFavoriteModel = useUIStore((state) => state.isFavoriteModel);
    const addRecentModel = useUIStore((state) => state.addRecentModel);
    const setLastSelectedModel = useUIStore((state) => state.setLastSelectedModel);
    const addRecentEffort = useUIStore((state) => state.addRecentEffort);
    const lastUsedEfforts = useUIStore((state) => state.lastUsedEfforts);
    const globalModelSelectorOpen = useUIStore((state) => !selection && state.isModelSelectorOpen);
    const [localModelSelectorOpen, setLocalModelSelectorOpen] = React.useState(false);
    const isModelSelectorOpen = selection ? controlledModelSelectorOpen ?? localModelSelectorOpen : globalModelSelectorOpen;
    const setModelSelectorOpen = useUIStore((state) => state.setModelSelectorOpen);
    const setSettingsDialogOpen = useUIStore((state) => state.setSettingsDialogOpen);
    const setSettingsPage = useUIStore((state) => state.setSettingsPage);
    const hiddenModels = useUIStore((state) => state.hiddenModels);

    const { favoriteModelsList, recentModelsList } = useModelLists(catalogDirectory);
    const autoEntry: ModelPickerEntry | null = null;
    const isAutoSelected = false;
    const modelUnavailable = useModelMissingFromCatalog(catalogDirectory, currentProviderId, currentModelId);

    const { isMobile: deviceIsMobile } = useDeviceInfo();
    const uiIsMobile = useUIStore((state) => state.isMobile);
    const isMobile = deviceIsMobile || uiIsMobile;
    const isDesktop = React.useMemo(() => isDesktopShell(), []);
    const isCompact = isMobile;
    const [localMobilePanel, setLocalMobilePanel] = React.useState<MobileControlsPanel>(null);
    const usingExternalMobilePanel = mobilePanel !== undefined && typeof onMobilePanelChange === 'function';
    const activeMobilePanel = usingExternalMobilePanel ? mobilePanel : localMobilePanel;
    const setActiveMobilePanel = usingExternalMobilePanel ? onMobilePanelChange : setLocalMobilePanel;
    const [mobileTooltipOpen, setMobileTooltipOpen] = React.useState<'model' | null>(null);
    const [mobileModelQuery, setMobileModelQuery] = React.useState('');
    const [mobileDetailsEntry, setMobileDetailsEntry] = React.useState<ModelPickerEntry | null>(null);
    const manualVariantSelectionRef = React.useRef(false);
    const closeMobilePanel = React.useCallback(() => setActiveMobilePanel(null), [setActiveMobilePanel]);
    const closeMobileTooltip = React.useCallback(() => setMobileTooltipOpen(null), []);
    const longPressTimerRef = React.useRef<NodeJS.Timeout | undefined>(undefined);
    const agentMenuOpen = isModelSelectorOpen;
    const modelTriggerRef = React.useRef<HTMLDivElement>(null);
    const modelMenuSide = usePopupSideOnOpen(agentMenuOpen, modelTriggerRef, 'top');
    useWidthMorph(modelTriggerRef);
    const setAgentMenuOpen = selection ? onModelSelectorOpenChange ?? setLocalModelSelectorOpen : setModelSelectorOpen;
    const openAddProviderSettings = React.useCallback(() => {
        requestProviderConnect(true);
        setSettingsPage('providers');
        setSettingsDialogOpen(true);
        setAgentMenuOpen(false);
        closeMobilePanel();
    }, [requestProviderConnect, setSettingsPage, setSettingsDialogOpen, setAgentMenuOpen, closeMobilePanel]);
    const [desktopModelQuery, setDesktopModelQuery] = React.useState('');
    const keyboardOwnsModelSelectionRef = React.useRef(false);
    const lastModelPointerPositionRef = React.useRef<{ x: number; y: number } | null>(null);
    const activeModelPickerEntryRef = React.useRef<ModelPickerEntry | undefined>(undefined);
    const [pendingThinkingVariants, setPendingThinkingVariants] = React.useState<Map<string, string | undefined>>(new Map());
    const [adjustedThinkingModels, setAdjustedThinkingModels] = React.useState<Set<string>>(new Set());
    const [modelPickerRenderVersion, setModelPickerRenderVersion] = React.useState(0);

    React.useEffect(() => {
        if (activeMobilePanel !== 'model') {
            setMobileModelQuery('');
        }
    }, [activeMobilePanel]);

    const prevModelSelectorOpenRef = React.useRef(isModelSelectorOpen);
    React.useEffect(() => {
        const wasOpen = prevModelSelectorOpenRef.current;
        prevModelSelectorOpenRef.current = isModelSelectorOpen;

        if (!isModelSelectorOpen) {
            setDesktopModelQuery('');
            keyboardOwnsModelSelectionRef.current = false;
            lastModelPointerPositionRef.current = null;
            setPendingThinkingVariants(new Map());
            setAdjustedThinkingModels(new Set());

            if (wasOpen && !isCompact) {
                requestAnimationFrame(focusColumnInput);
            }
        }
    }, [focusColumnInput, isModelSelectorOpen, isCompact]);

    const buttonHeight = isMobile ? 'h-9' : 'h-8';
    const controlIconSize = isMobile ? 'size-5' : 'size-4';
    const providerLogoSize = isMobile ? 'size-[21px]' : 'size-[17px]';
    const controlTextSize = isCompact ? 'typography-micro' : 'typography-meta';
    const inlineGapClass = isMobile ? 'gap-x-1' : 'gap-x-4';

    const currentProvider = providers.find((provider) => provider.id === currentProviderId);
    const currentModelForMetadata = findCatalogModel(currentProvider?.models, currentModelId);
    const knownCurrentModel = useConfigStore((state) => (
        currentModelForMetadata ? undefined : selectKnownCatalogModel(state, currentProviderId, currentModelId)
    ));
    const displayCurrentModel = currentModelForMetadata ?? knownCurrentModel;
    const currentMetadata = currentProviderId && currentModelId && currentModelForMetadata
        ? mergeModelMetadataWithLiveModel(currentProviderId, currentModelForMetadata, getModelMetadata(currentProviderId, currentModelId))
        : currentProviderId && currentModelId
            ? getModelMetadata(currentProviderId, currentModelId)
            : undefined;
    const localizeMetaLabel = React.useCallback((label: string) => {
        if (label === 'Tool calling') return t('chat.modelControls.capability.toolCalling');
        if (label === 'Reasoning') return t('chat.modelControls.capability.reasoning');
        if (label === 'Text') return t('chat.modelControls.modality.text');
        if (label === 'Image') return t('chat.modelControls.modality.image');
        if (label === 'Video') return t('chat.modelControls.modality.video');
        if (label === 'Audio') return t('chat.modelControls.modality.audio');
        if (label === 'PDF') return t('chat.modelControls.modality.pdf');
        return label;
    }, [t]);

    const currentCapabilityIcons = React.useMemo(
        () => getCapabilityIcons(currentMetadata).map((icon) => ({ ...icon, label: localizeMetaLabel(icon.label) })),
        [currentMetadata, localizeMetaLabel],
    );
    const inputModalityIcons = React.useMemo(
        () => getModalityIcons(currentMetadata, 'input').map((icon) => ({ ...icon, label: localizeMetaLabel(icon.label) })),
        [currentMetadata, localizeMetaLabel],
    );
    const outputModalityIcons = React.useMemo(
        () => getModalityIcons(currentMetadata, 'output').map((icon) => ({ ...icon, label: localizeMetaLabel(icon.label) })),
        [currentMetadata, localizeMetaLabel],
    );

    const rawAvailableVariants = listModelVariantIds(currentModelForMetadata?.variants);
    const availableVariantsKey = rawAvailableVariants.join('\u0000');
    const availableVariants = React.useMemo(
        () => (availableVariantsKey ? availableVariantsKey.split('\u0000') : []),
        [availableVariantsKey],
    );
    const displayVariants = React.useMemo(
        () => (availableVariants.length > 0 || !knownCurrentModel
            ? availableVariants
            : listModelVariantIds(knownCurrentModel.variants)),
        [availableVariants, knownCurrentModel],
    );
    const hasVariants = displayVariants.length > 0;
    const showsVariant = isReady && hasVariants && !isAutoSelected;
    const displayVariant = currentVariant ? formatEffortLabel(currentVariant) : t('chat.modelControls.default');
    const effortIsAdjustable = !selection || rememberVariantPicks;
    const isInherited = !selection && !!currentVariant
        && (currentSessionId ? sessionModel?.effortOverride : currentVariantSelection.override) === undefined;
    const hasConfiguredInherited = hasVariants
        && [getDefaultVariantForModel(currentProviderId, currentModelId, catalogDirectory)]
            .some((candidate) => candidate !== undefined && displayVariants.includes(candidate));
    const isRemembered = isInherited
        && currentVariant === lastUsedEfforts?.[effortMemoryKey(currentProviderId, currentModelId)]
        && !hasConfiguredInherited;
    const variantTooltipText = isRemembered
        ? t('chat.modelControls.rememberedVariantTooltip', { variant: displayVariant })
        : isInherited
            ? t('chat.modelControls.inheritedVariantTooltip', { variant: displayVariant })
            : `${t('chat.modelControls.thinking')}: ${displayVariant}`;

    const costRows = [
        { label: 'Input', value: formatCost(currentMetadata?.cost?.input) },
        { label: 'Output', value: formatCost(currentMetadata?.cost?.output) },
        { label: 'Cache read', value: formatCost(currentMetadata?.cost?.cache_read) },
        { label: 'Cache write', value: formatCost(currentMetadata?.cost?.cache_write) },
    ];

    const limitRows = [
        { label: 'Context', value: formatTokens(currentMetadata?.limit?.context) },
        { label: 'Output', value: formatTokens(currentMetadata?.limit?.output) },
    ];

    const tryApplyModelSelection = React.useCallback(
        (providerId: string, modelId: string): ModelApplyResult => {
            if (selection) {
                if (controlledSessionId) {
                    saveSessionModelSelection(controlledSessionId, providerId, modelId);
                }
                return 'applied';
            }
            if (!providerId || !modelId) {
                return 'model-missing';
            }

            const provider = providers.find(p => p.id === providerId);
            if (!provider) {
                return 'provider-missing';
            }

            if (!findCatalogModel(provider.models, modelId)) {
                return 'model-missing';
            }

            const modelChanged = currentProviderId !== providerId || currentModelId !== modelId;
            if (currentSessionId) {
                if (modelChanged) useSelectionStore.getState().setSessionModelEffort(currentSessionId, providerId, modelId, undefined);
                saveSessionModelSelection(currentSessionId, providerId, modelId);
            } else if (modelChanged) {
                setProvider(providerId);
                setModel(modelId);
            }
            return 'applied';
        },
        [providers, currentProviderId, currentModelId, setProvider, setModel, currentSessionId, saveSessionModelSelection, controlledSessionId, selection],
    );

    const getModelVariantOptions = React.useCallback((providerId: string, modelId: string) => {
        const provider = providers.find((entry) => entry.id === providerId);
        const model = findCatalogModel(provider?.models, modelId);
        return listModelVariantIds(model?.variants);
    }, [providers]);

    const resolveInheritedVariantForModel = React.useCallback((providerId: string, modelId: string) => {
        const variantOptions = getModelVariantOptions(providerId, modelId);
        if (variantOptions.length === 0) return undefined;

        let currentInherited: string | null | undefined;
        if (currentProviderId === providerId && currentModelId === modelId) {
            currentInherited = currentVariantSelection.inherited !== undefined
                ? currentVariantSelection.inherited
                : (currentVariantSelection.override === null || currentVariantSelection.override === undefined
                    ? effectiveCurrentVariant
                    : undefined);
        }

        return resolveEffortChoice(
            [resolveEffortForModelSelection({
                providerID: providerId, modelID: modelId, variants: variantOptions,
                configuredVariant: getDefaultVariantForModel(providerId, modelId, catalogDirectory),
                rememberedEffort: lastUsedEfforts?.[effortMemoryKey(providerId, modelId)],
            }), currentInherited],
            variantOptions,
        );
    }, [catalogDirectory, currentModelId, currentProviderId, currentVariantSelection, effectiveCurrentVariant, getDefaultVariantForModel, getModelVariantOptions, lastUsedEfforts]);

    const resolveModelVariantSelection = React.useCallback((
        providerId: string,
        modelId: string,
    ): string | null | undefined => {
        const variantOptions = getModelVariantOptions(providerId, modelId);
        if (variantOptions.length === 0) {
            return undefined;
        }

        if (currentProviderId === providerId && currentModelId === modelId) {
            if (selection) return selection.variant ?? null;
            if (currentSessionId && sessionModel?.variant === null) return null;
            if (currentVariant && variantOptions.includes(currentVariant)) return currentVariant;
        }

        return resolveEffortForModelSelection({
            providerID: providerId, modelID: modelId, variants: variantOptions,
            configuredVariant: getDefaultVariantForModel(providerId, modelId, catalogDirectory),
            rememberedEffort: lastUsedEfforts?.[effortMemoryKey(providerId, modelId)],
        });
    }, [
        catalogDirectory,
        currentModelId,
        currentProviderId,
        currentSessionId,
        currentVariant,
        getDefaultVariantForModel,
        sessionModel?.variant,
        getModelVariantOptions,
        lastUsedEfforts,
        selection,
    ]);

    const rememberVariantForModel = React.useCallback((providerId: string, modelId: string, variant: string | null | undefined) => {
        if (!rememberVariantPicks) return;
        rememberEffort(providerId, modelId, variant ?? null);
    }, [rememberVariantPicks]);

    const commitVariantSelectionForModel = React.useCallback((providerId: string, modelId: string, variant: string | null | undefined) => {
        if (selection && !rememberVariantPicks) return;
        const variantOptions = getModelVariantOptions(providerId, modelId);
        const sessionId = selection ? controlledSessionId : currentSessionId;
        if (sessionId) {
            if (variantOptions.length > 0) {
                useSelectionStore.getState().setSessionModelEffort(sessionId, providerId, modelId, variant);
                addRecentEffort(providerId, modelId, variant ?? undefined);
            }
            return;
        }
        if (selection) return;
        if (variantOptions.length === 0) {
            manualVariantSelectionRef.current = false;
            setCurrentVariant(undefined);
            return;
        }

        manualVariantSelectionRef.current = true;
        setCurrentVariantOverride(
            variant,
            resolveInheritedVariantForModel(providerId, modelId),
        );
        addRecentEffort(providerId, modelId, variant ?? undefined);
    }, [
        addRecentEffort,
        controlledSessionId,
        currentSessionId,
        getModelVariantOptions,
        rememberVariantPicks,
        resolveInheritedVariantForModel,
        setCurrentVariant,
        setCurrentVariantOverride,
        selection,
    ]);

    const applyModelSelectionWithVariant = React.useCallback((providerId: string, modelId: string, variant: string | null | undefined) => {
        const result = tryApplyModelSelection(providerId, modelId);
        if (result !== 'applied') {
            return result;
        }

        if (!selection) addRecentModel(providerId, modelId);
        commitVariantSelectionForModel(providerId, modelId, variant);
        return 'applied';
    }, [addRecentModel, commitVariantSelectionForModel, tryApplyModelSelection, selection]);

    React.useEffect(() => {
        manualVariantSelectionRef.current = false;
    }, [currentProviderId, currentModelId]);

    React.useEffect(() => {
        if (selection || currentSessionId) return;
        if (!contextHydrated || (currentModelId && !currentModelForMetadata)) return;

        if (!currentProviderId || !currentModelId) {
            if (!providersResolved) return;
            manualVariantSelectionRef.current = false;
            setCurrentVariant(undefined);
            return;
        }

        if (availableVariants.length === 0) {
            manualVariantSelectionRef.current = false;
            setCurrentVariant(undefined);
            return;
        }

        if (currentVariant && !availableVariants.includes(currentVariant)) {
            setCurrentVariantOverride(undefined, resolveInheritedVariantForModel(currentProviderId, currentModelId));
            return;
        }

        if (currentVariantSelection.override === undefined && !manualVariantSelectionRef.current) {
            const desired = resolveInheritedVariantForModel(currentProviderId, currentModelId);
            setCurrentVariantOverride(undefined, desired);
        }
    }, [
        availableVariants,
        currentModelForMetadata,
        contextHydrated,
        currentSessionId,
        currentProviderId,
        currentModelId,
        currentVariant,
        currentVariantSelection.override,
        effectiveCurrentVariant,
        providersResolved,
        resolveInheritedVariantForModel,
        setCurrentVariant,
        setCurrentVariantOverride,
        settingsDefaultModel,
        settingsDefaultVariant,
        selection,
    ]);

    const handleVariantSelect = React.useCallback((variant: string | undefined) => {
        if (currentProviderId && currentModelId) {
            commitVariantSelectionForModel(currentProviderId, currentModelId, variant ?? null);
            rememberVariantForModel(currentProviderId, currentModelId, variant ?? null);
        }
    }, [commitVariantSelectionForModel, currentModelId, currentProviderId, rememberVariantForModel]);

    const handleProviderAndModelChange = (
        providerId: string,
        modelId: string,
        options?: { applyVariant?: boolean; variant?: string | undefined },
    ) => {
        try {
            const result = options?.applyVariant
                ? applyModelSelectionWithVariant(providerId, modelId, options.variant ?? null)
                : selection
                    ? applyModelSelectionWithVariant(providerId, modelId, resolveModelVariantSelection(providerId, modelId) ?? null)
                    : tryApplyModelSelection(providerId, modelId);
            if (result !== 'applied') {
                if (result === 'provider-missing') {
                    console.error('[ModelControls] Provider not available for selection:', providerId);
                } else if (result === 'model-missing') {
                    console.error('[ModelControls] Model not available for selection:', { providerId, modelId });
                }
                return;
            }
            if (options?.applyVariant) {
                rememberVariantForModel(providerId, modelId, options.variant ?? null);
            }
            const pickedSessionId = selection ? controlledSessionId : currentSessionId;
            if (pickedSessionId) useSelectionStore.getState().pickSessionModel(pickedSessionId, providerId, modelId);
            if (!selection && !options?.applyVariant) {
                addRecentModel(providerId, modelId);
            }
            if (!selection) {
                setLastSelectedModel(providerId, modelId);
            }
            setAgentMenuOpen(false);
            if (isCompact) {
                closeMobilePanel();
            }
            requestAnimationFrame(focusColumnInput);
        } catch (error) {
            console.error('[ModelControls] Handle model change error:', error);
        }
    };

    const getModelDisplayName = (model: ProviderModel | undefined, fallbackModelId?: string) => {
        return getSharedModelDisplayName(model, fallbackModelId, { maxLength: 40 });
    };

    const getProviderDisplayName = () => {
        const provider = providers.find(p => p.id === currentProviderId);
        return provider?.name || currentProviderId;
    };

    const getCurrentModelDisplayName = () => {
        if (!currentModelId) return t('chat.modelControls.selectModel');
        if (isAutoSelected) return t('chat.modelControls.autoModel');
        return getModelDisplayName(displayCurrentModel, currentModelId) || t('chat.modelControls.selectModel');
    };

    const currentModelDisplayName = getCurrentModelDisplayName();
    const modelUnavailableText = modelUnavailable
        ? t('chat.modelControls.modelUnavailable', { model: currentModelDisplayName })
        : undefined;
    const modelLabelRef = React.useRef<HTMLSpanElement>(null);
    const isModelLabelTruncated = useIsTextTruncated(modelLabelRef, [currentModelDisplayName, isCompact]);


    const handleLongPressStart = React.useCallback((type: 'model') => {
        if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
        }
        longPressTimerRef.current = setTimeout(() => {
            setMobileTooltipOpen(type);
        }, 500);
    }, []);

    const handleLongPressEnd = React.useCallback(() => {
        if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
        }
    }, []);

    React.useEffect(() => {
        return () => {
            if (longPressTimerRef.current) {
                clearTimeout(longPressTimerRef.current);
            }
        };
    }, []);

    const modelPickerLabels = {
        searchPlaceholder: t('chat.modelControls.searchModels'),
        list: t('chat.modelControls.modelListAria'),
        noResults: t('chat.modelControls.noModelsFound'),
        favorites: t('chat.modelControls.favorites'),
        recent: t('chat.modelControls.recent'),
        keyboardHint: t('chat.modelControls.keyboardHintNavigate'),
        favorite: t('chat.modelControls.favoriteAria'),
        unfavorite: t('chat.modelControls.unfavoriteAria'),
        provider: t('chat.modelControls.provider'),
        capabilities: t('chat.modelControls.capabilities'),
        capabilityToolCalling: t('chat.modelControls.capability.toolCalling'),
        capabilityReasoning: t('chat.modelControls.capability.reasoning'),
        input: t('chat.modelControls.input'),
        output: t('chat.modelControls.output'),
        costPerMillion: t('chat.modelControls.costPerMillion'),
    };

    const renderMobileModelTooltip = () => {
        if (!isCompact || mobileTooltipOpen !== 'model') return null;

        return (
            <MobileOverlayPanel
                open={true}
                onClose={closeMobileTooltip}
                title={currentMetadata?.name || getCurrentModelDisplayName()}
            >
                <div className="flex flex-col gap-1.5">
                    {}
                    <div className="tr-tile rounded-lg px-3 py-2">
                            <div className="typography-micro text-muted-foreground mb-0.5">{t('chat.modelControls.provider')}</div>
                        <div className="typography-meta text-foreground font-medium">{getProviderDisplayName()}</div>
                    </div>

                    {}
                    {currentCapabilityIcons.length > 0 && (
                        <div className="tr-tile rounded-lg px-3 py-2">
                            <div className="typography-micro text-muted-foreground mb-1">{t('chat.modelControls.capabilities')}</div>
                            <div className="flex flex-wrap gap-1.5">
                                {currentCapabilityIcons.map(({ key, icon, label }) => (
                                    <div key={key} className="flex items-center gap-1.5">
                                        <IconBadge key={`cap-${key}`} iconName={icon} label={label} />
                                        <span className="typography-meta text-foreground">{label}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {}
                    {(inputModalityIcons.length > 0 || outputModalityIcons.length > 0) && (
                        <div className="tr-tile rounded-lg px-3 py-2">
                            <div className="typography-micro text-muted-foreground mb-1">{t('chat.modelControls.modalities')}</div>
                            <div className="flex flex-col gap-1">
                                {inputModalityIcons.length > 0 && (
                                    <div className="flex items-center gap-2">
                                        <span className="typography-meta text-muted-foreground w-12">{t('chat.modelControls.input')}</span>
                                        <div className="flex gap-1">
                                            {inputModalityIcons.map(({ key, icon, label }) => <IconBadge key={`input-${key}`} iconName={icon} label={`${label} input`} />)}
                                        </div>
                                    </div>
                                )}
                                {outputModalityIcons.length > 0 && (
                                    <div className="flex items-center gap-2">
                                        <span className="typography-meta text-muted-foreground w-12">{t('chat.modelControls.output')}</span>
                                        <div className="flex gap-1">
                                            {outputModalityIcons.map(({ key, icon, label }) => <IconBadge key={`output-${key}`} iconName={icon} label={`${label} output`} />)}
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {}
                    <div className="tr-tile rounded-lg px-3 py-2">
                        <div className="typography-micro text-muted-foreground mb-1">{t('chat.modelControls.limits')}</div>
                        <div className="flex flex-col gap-0.5">
                            <div className="flex items-center justify-between">
                                <span className="typography-meta text-muted-foreground">{t('chat.modelControls.context')}</span>
                                <span className="typography-meta font-medium text-foreground">{formatTokens(currentMetadata?.limit?.context)}</span>
                            </div>
                            <div className="flex items-center justify-between">
                                <span className="typography-meta text-muted-foreground">{t('chat.modelControls.output')}</span>
                                <span className="typography-meta font-medium text-foreground">{formatTokens(currentMetadata?.limit?.output)}</span>
                            </div>
                        </div>
                    </div>

                    {}
                    <div className="tr-tile rounded-lg px-3 py-2">
                        <div className="typography-micro text-muted-foreground mb-1">{t('chat.modelControls.metadata')}</div>
                        <div className="flex flex-col gap-0.5">
                            <div className="flex items-center justify-between">
                                <span className="typography-meta text-muted-foreground">{t('chat.modelControls.knowledge')}</span>
                                <span className="typography-meta font-medium text-foreground">{formatKnowledge(currentMetadata?.knowledge)}</span>
                            </div>
                            <div className="flex items-center justify-between">
                                <span className="typography-meta text-muted-foreground">{t('chat.modelControls.release')}</span>
                                <span className="typography-meta font-medium text-foreground">{formatDate(currentMetadata?.release_date)}</span>
                            </div>
                        </div>
                    </div>
                </div>
            </MobileOverlayPanel>
        );
    };

    const handleMobileModelApply = (providerId: string, modelId: string) => {
        const result = selection
            ? applyModelSelectionWithVariant(providerId, modelId, resolveModelVariantSelection(providerId, modelId) ?? null)
            : tryApplyModelSelection(providerId, modelId);
        if (result !== 'applied') {
            if (result === 'provider-missing') {
                console.error('[ModelControls] Provider not available for selection:', providerId);
            } else if (result === 'model-missing') {
                console.error('[ModelControls] Model not available for selection:', { providerId, modelId });
            }
            return;
        }
        const pickedSessionId = selection ? controlledSessionId : currentSessionId;
        if (pickedSessionId) useSelectionStore.getState().pickSessionModel(pickedSessionId, providerId, modelId);
        if (!selection) setLastSelectedModel(providerId, modelId);
        setMobileDetailsEntry(null);
        closeMobilePanel();
        requestAnimationFrame(focusColumnInput);
    };

    const renderMobileModelPanel = () => {
        if (!isCompact) return null;

        return (
            <MobileOverlayPanel
                open={activeMobilePanel === 'model'}
                onClose={closeMobilePanel}
                title={t('chat.modelControls.selectModel')}
                scrollContent={false}
            >
                <ModelPickerList
                    providers={providers}
                    providerOrder={providerOrder}
                    favoriteModels={favoriteModelsList}
                    recentModels={recentModelsList}
                    hiddenModels={hiddenModels}
                    searchQuery={mobileModelQuery}
                    onSearchQueryChange={setMobileModelQuery}
                    onSelect={(entry) => handleMobileModelApply(entry.providerID, entry.modelID)}
                    labels={modelPickerLabels}
                    selectedModel={currentProviderId && currentModelId ? { providerID: currentProviderId, modelID: currentModelId } : null}
                    leadingEntry={autoEntry}
                    searchAction={selection ? null : { label: t('chat.modelControls.addNewProvider'), icon: 'add', onSelect: openAddProviderSettings }}
                    isFavorite={(entry) => isFavoriteModel(entry.providerID, entry.modelID)}
                    onToggleFavorite={(entry) => toggleFavoriteModel(entry.providerID, entry.modelID)}
                    onEntryDetails={(entry) => {
                        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
                        setMobileDetailsEntry(entry);
                    }}
                    providersStartCollapsed
                    sheetCaptions
                    autoFocus={false}
                    tooltipsEnabled={false}
                    maxHeightClassName="min-h-0 flex-1"
                    showKeyboardHints={false}
                    onEscape={() => {
                        if (mobileDetailsEntry) setMobileDetailsEntry(null);
                        else closeMobilePanel();
                    }}
                />
            </MobileOverlayPanel>
        );
    };

    const renderMobileModelDetails = () => {
        if (!isCompact || !mobileDetailsEntry) return null;
        const { providerID, modelID, model } = mobileDetailsEntry;
        const auto = false;
        const favorite = isFavoriteModel(providerID, modelID);
        const metadata = mergeModelMetadataWithLiveModel(providerID, model, getModelMetadata(providerID, modelID));
        const providerName = auto ? null : providers.find((provider) => provider.id === providerID)?.name || providerID;
        return (
            <MobileOverlayPanel
                open
                onClose={() => setMobileDetailsEntry(null)}
                title={getModelDisplayName(model)}
                footer={(
                    <div className="flex flex-col gap-2">
                        <Button size="lg" className="w-full" onClick={() => handleMobileModelApply(providerID, modelID)}>
                            {t('chat.modelControls.useModel')}
                        </Button>
                        {!auto ? (
                            <Button variant="outline" size="lg" className="w-full gap-1.5" onClick={() => toggleFavoriteModel(providerID, modelID)}>
                                <Icon name={favorite ? 'star-fill' : 'star'} className={cn('size-4', favorite && 'text-primary')} />
                                {favorite ? t('chat.modelControls.removeFromFavorites') : t('chat.modelControls.addToFavorites')}
                            </Button>
                        ) : null}
                    </div>
                )}
            >
                <div className="px-1 py-1">
                    <ModelPickerCardBody metadata={metadata} providerName={providerName} labels={modelPickerLabels} />
                </div>
            </MobileOverlayPanel>
        );
    };

    const renderMobileVariantPanel = () => {
        if (!isCompact) return null;

        const targetProviderId = currentProviderId;
        const targetModelId = currentModelId;
        if (!targetProviderId || !targetModelId) return null;

        const targetVariants = getModelVariantOptions(targetProviderId, targetModelId);
        if (targetVariants.length === 0) return null;

        const selectedVariant = resolveModelVariantSelection(targetProviderId, targetModelId);
        const isDefault = !selectedVariant;

        const handleSelect = (variant: string | undefined) => {
            const result = applyModelSelectionWithVariant(targetProviderId, targetModelId, variant ?? null);
            if (result !== 'applied') {
                return;
            }

            rememberVariantForModel(targetProviderId, targetModelId, variant ?? null);
            closeMobilePanel();
            requestAnimationFrame(focusColumnInput);
        };

        return (
            <MobileOverlayPanel
                open={activeMobilePanel === 'variant'}
                onClose={closeMobilePanel}
                title={t('chat.modelControls.thinking')}
            >
                <MobileSheetRow selected={isDefault} onClick={() => handleSelect(undefined)}>
                    {t('chat.modelControls.default')}
                </MobileSheetRow>
                {targetVariants.map((variant) => (
                    <MobileSheetRow key={variant} selected={selectedVariant === variant} onClick={() => handleSelect(variant)}>
                        {formatEffortLabel(variant)}
                    </MobileSheetRow>
                ))}
            </MobileOverlayPanel>
        );
    };

    const renderModelTooltipContent = () => modelUnavailableText ? (
        <TooltipContent align="start" sideOffset={8} className="max-w-[280px]">
            <div className="min-w-[200px] typography-meta text-foreground">
                <TooltipLabelWithShortcut label={modelUnavailableText} shortcut={modelShortcut} />
            </div>
        </TooltipContent>
    ) : (
        <TooltipContent align="start" sideOffset={8} className="max-w-[320px]">
            {currentMetadata ? (
                <div className="flex min-w-[240px] flex-col gap-3">
                    <div className="flex flex-col gap-0.5">
                        <span className="typography-micro font-semibold text-foreground">
                            <TooltipLabelWithShortcut label={currentMetadata.name || getCurrentModelDisplayName()} shortcut={modelShortcut} />
                        </span>
                        <span className="typography-meta text-muted-foreground">{getProviderDisplayName()}</span>
                        {showsVariant && isInherited ? <span className="typography-meta text-muted-foreground">{variantTooltipText}</span> : null}
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <span className="typography-meta font-semibold uppercase tracking-wide text-muted-foreground">{t('chat.modelControls.capabilities')}</span>
                        <div className="flex flex-wrap items-center gap-1.5">
                            {currentCapabilityIcons.length > 0 ? (
                                currentCapabilityIcons.map(({ key, icon, label }) =>
                                    <IconBadge key={`cap-${key}`} iconName={icon} label={label} />
                                )
                            ) : (
                                <span className="typography-meta text-muted-foreground">{t('chat.modelControls.modeValue.none')}</span>
                            )}
                        </div>
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <span className="typography-meta font-semibold uppercase tracking-wide text-muted-foreground">{t('chat.modelControls.modalities')}</span>
                        <div className="flex flex-col gap-1">
                            <div className="flex items-center justify-between gap-3">
                                <span className="typography-meta font-medium text-muted-foreground">{t('chat.modelControls.input')}</span>
                                <div className="flex items-center gap-1.5">
                                    {inputModalityIcons.length > 0
                                        ? inputModalityIcons.map(({ key, icon, label }) =>
                                              <IconBadge key={`input-${key}`} iconName={icon} label={`${label} input`} />
                                          )
                                        : <span className="typography-meta text-muted-foreground">-</span>}
                                </div>
                            </div>
                            <div className="flex items-center justify-between gap-3">
                                <span className="typography-meta font-medium text-muted-foreground">{t('chat.modelControls.output')}</span>
                                <div className="flex items-center gap-1.5">
                                    {outputModalityIcons.length > 0
                                        ? outputModalityIcons.map(({ key, icon, label }) =>
                                              <IconBadge key={`output-${key}`} iconName={icon} label={`${label} output`} />
                                          )
                                        : <span className="typography-meta text-muted-foreground">-</span>}
                                </div>
                            </div>
                        </div>
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <span className="typography-meta font-semibold uppercase tracking-wide text-muted-foreground">{t('chat.modelControls.costPerMillion')}</span>
                        {costRows.map((row) => (
                            <div key={row.label} className="flex items-center justify-between gap-3">
                                <span className="typography-meta font-medium text-muted-foreground">{row.label}</span>
                                <span className="typography-meta font-medium text-foreground">{row.value}</span>
                            </div>
                        ))}
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <span className="typography-meta font-semibold uppercase tracking-wide text-muted-foreground">{t('chat.modelControls.limits')}</span>
                        {limitRows.map((row) => (
                            <div key={row.label} className="flex items-center justify-between gap-3">
                                <span className="typography-meta font-medium text-muted-foreground">{row.label}</span>
                                <span className="typography-meta font-medium text-foreground">{row.value}</span>
                            </div>
                        ))}
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <span className="typography-meta font-semibold uppercase tracking-wide text-muted-foreground">{t('chat.modelControls.metadata')}</span>
                        <div className="flex items-center justify-between gap-3">
                            <span className="typography-meta font-medium text-muted-foreground">{t('chat.modelControls.knowledge')}</span>
                            <span className="typography-meta font-medium text-foreground">{formatKnowledge(currentMetadata.knowledge)}</span>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                            <span className="typography-meta font-medium text-muted-foreground">{t('chat.modelControls.release')}</span>
                            <span className="typography-meta font-medium text-foreground">{formatDate(currentMetadata.release_date)}</span>
                        </div>
                    </div>
                </div>
            ) : (
                <div className="min-w-[200px] typography-meta text-muted-foreground"><TooltipLabelWithShortcut label={t('chat.modelControls.metadataUnavailable')} shortcut={modelShortcut} /></div>
            )}
        </TooltipContent>
    );

    const renderModelSelector = () => {
        if (isCompact && selection) {
            return <MobileModelButton
                model={selection.model}
                onOpenModel={() => setActiveMobilePanel('model')}
                className="model-controls__model-trigger min-w-0"
            />;
        }
        const handleThinkingVariantKey = (e: React.KeyboardEvent, selectedItem: ModelPickerEntry) => {
            keyboardOwnsModelSelectionRef.current = true;
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return false;

            const { providerID, modelID } = selectedItem;
            const variantKeys = getModelVariantOptions(providerID, modelID);
            if (variantKeys.length === 0) return false;

            e.preventDefault();
            e.stopPropagation();

            const mapKey = buildModelRefKey(providerID, modelID);
            const hasPendingVariant = pendingThinkingVariants.has(mapKey);
            const currentPending = pendingThinkingVariants.get(mapKey);
            const activeModelVariant = hasPendingVariant
                ? currentPending
                : resolveModelVariantSelection(providerID, modelID) ?? undefined;

            const variantsWithDefault: Array<string | undefined> = [undefined, ...variantKeys];
            const currentVariantIndex = variantsWithDefault.indexOf(activeModelVariant);
            const safeCurrentIndex = currentVariantIndex >= 0 ? currentVariantIndex : 0;
            const forwardKey = isRightToLeft(e.currentTarget) ? 'ArrowLeft' : 'ArrowRight';
            const direction = e.key === forwardKey ? 1 : -1;
            const nextVariantIndex = (safeCurrentIndex + direction + variantsWithDefault.length) % variantsWithDefault.length;
            const nextVariant = variantsWithDefault[nextVariantIndex];

            setPendingThinkingVariants((prev) => {
                const next = new Map(prev);
                next.set(mapKey, nextVariant);
                return next;
            });
            setAdjustedThinkingModels((prev) => {
                const next = new Set(prev);
                next.add(mapKey);
                return next;
            });
            rememberVariantForModel(providerID, modelID, nextVariant ?? null);
            setModelPickerRenderVersion((version) => version + 1);
            return true;
        };

        const handleModelPickerKeyDown = (e: React.KeyboardEvent, selectedItem: ModelPickerEntry | undefined) => {
            if (selectedItem) handleThinkingVariantKey(e, selectedItem);
        };

        const handleSharedModelSelect = (entry: ModelPickerEntry) => {
            const mapKey = buildModelRefKey(entry.providerID, entry.modelID);
            const pendingVariant = pendingThinkingVariants.get(mapKey);
            const wasAdjusted = adjustedThinkingModels.has(mapKey);
            handleProviderAndModelChange(entry.providerID, entry.modelID, wasAdjusted
                ? { applyVariant: true, variant: pendingVariant }
                : {});
        };

        const handleModelMenuOpenChange = (nextOpen: boolean) => setAgentMenuOpen(nextOpen);
        const renderModelActions = (entry: ModelPickerEntry, { isHighlighted, isSelected }: { isHighlighted: boolean; isSelected: boolean }) => {
            if (!isHighlighted && !isSelected) return null;
            const hasThinkingVariants = getModelVariantOptions(entry.providerID, entry.modelID).length > 0;
            const mapKey = buildModelRefKey(entry.providerID, entry.modelID);
            const wasAdjusted = adjustedThinkingModels.has(mapKey);
            const effectiveVariant = pendingThinkingVariants.has(mapKey)
                ? pendingThinkingVariants.get(mapKey)
                : resolveModelVariantSelection(entry.providerID, entry.modelID) ?? undefined;
            const displayLabel = effectiveVariant ? formatEffortLabel(effectiveVariant) : t('chat.modelControls.default');
            const thinking = hasThinkingVariants ? (
                <span className={cn(
                    'typography-micro whitespace-nowrap lowercase',
                    isHighlighted ? (wasAdjusted ? 'text-interactive-selection-foreground' : 'text-interactive-selection-foreground/70')
                        : (wasAdjusted ? 'text-foreground' : 'text-muted-foreground'),
                )}>
                    <span aria-hidden="true" className="opacity-60">/ </span>{displayLabel}
                </span>
            ) : null;
            if (!isHighlighted) return thinking;
            return <span className="flex items-center gap-2">{thinking}<CopyModelIdButton entry={entry} variant={hasThinkingVariants ? effectiveVariant : undefined} isSelected={isSelected} /></span>;
        };

        return (
            <Tooltip delayDuration={600}>
                {!isCompact ? (
                    <DropdownMenu open={isReady && agentMenuOpen} onOpenChange={isReady ? handleModelMenuOpenChange : undefined}>
                        <TooltipTrigger asChild>
                            <DropdownMenuTrigger asChild nativeButton={false}>
                                <div
                                    ref={modelTriggerRef}
                                    aria-label={modelUnavailableText}
                                    className={cn(
                                        'model-controls__model-trigger flex items-center gap-1.5 cursor-pointer select-none hover:bg-transparent hover:opacity-70 min-w-0 overflow-hidden',
                                        buttonHeight
                                    )}
                                >
                                    {!modelSelectionReady ? (
                                        <>
                                            <ReadinessMark unavailable={isUnavailable} className={cn(controlIconSize, 'text-muted-foreground flex-shrink-0')} />
                                            <span className={cn(
                                                'model-controls__model-label',
                                                controlTextSize,
                                                'font-medium whitespace-nowrap text-muted-foreground min-w-0'
                                            )}>
                                                {readinessLabel}
                                            </span>
                                        </>
                                    ) : isAutoSelected ? (
                                        <Icon name="pialo" className={cn(controlIconSize, 'flex-shrink-0')} />
                                    ) : modelUnavailable ? (
                                        <Icon name="error-warning" className={cn(controlIconSize, 'flex-shrink-0 text-[var(--status-warning)]')} />
                                    ) : currentProviderId ? (
                                        <>
                                            <ProviderLogo
                                                providerId={currentProviderId}
                                                className={cn(providerLogoSize, 'flex-shrink-0')}
                                            />
                                            <Icon name="pencil-ai" className={cn(controlIconSize, 'text-primary/60 hidden')} />
                                        </>
                                    ) : (
                                        <Icon name="pencil-ai" className={cn(controlIconSize, 'text-muted-foreground')} />
                                    )}
                                    {modelSelectionReady && (
                                        <span
                                            ref={modelLabelRef}
                                            key={`${currentProviderId}-${currentModelId}`}
                                            className={cn(
                                                'model-controls__model-label overflow-hidden text-ellipsis',
                                                controlTextSize,
                                                'font-medium whitespace-nowrap text-foreground min-w-0',
                                                'max-w-[260px]'
                                            )}
                                        >
                                            <span className={cn('marquee-text', isModelLabelTruncated && 'marquee-text--active')}>
                                                {currentModelDisplayName}
                                            </span>
                                        </span>
                                    )}
                                    {renderVariantText()}
                                </div>
                            </DropdownMenuTrigger>
                        </TooltipTrigger>
                        <DropdownMenuContent
                            side={modelMenuSide}
                            className="w-[min(380px,calc(100vw-2rem))] p-0 flex flex-col overflow-hidden"
                            align="end"
                            alignOffset={-40}
                            constrainToMain
                            collisionAvoidance={{ side: 'none', align: 'shift' }}
                        >
                            <ModelPickerList
                                providers={providers}
                                favoriteModels={favoriteModelsList}
                                recentModels={recentModelsList}
                                searchQuery={desktopModelQuery}
                                onSearchQueryChange={setDesktopModelQuery}
                                onSelect={handleSharedModelSelect}
                                labels={modelPickerLabels}
                                selectedModel={currentProviderId && currentModelId ? { providerID: currentProviderId, modelID: currentModelId } : null}
                                leadingEntry={autoEntry}
                                searchAction={selection ? null : { label: t('chat.modelControls.addNewProvider'), icon: 'add', onSelect: openAddProviderSettings }}
                                hiddenModels={hiddenModels}
                                onActiveKeyDown={handleModelPickerKeyDown}
                                onActiveEntryChange={(entry) => { activeModelPickerEntryRef.current = entry; }}
                                onVariantKey={handleThinkingVariantKey}
                                isFavorite={(entry) => isFavoriteModel(entry.providerID, entry.modelID)}
                                onToggleFavorite={(entry) => toggleFavoriteModel(entry.providerID, entry.modelID)}
                                renderRowEnd={renderModelActions}
                                renderVersion={modelPickerRenderVersion}
                                onReorderFavorite={(active, over) => reorderFavoriteModel(
                                    active.providerID,
                                    active.modelID,
                                    over.providerID,
                                    over.modelID,
                                )}
                                providerOrder={providerOrder}
                                onReorderProvider={setProviderOrder}
                                reorderProviderTitle={t('chat.modelControls.reorderProviderTitle')}
                                footerContent={(activeEntry) => {
                                    const activeHasThinkingVariants = activeEntry
                                        ? getModelVariantOptions(activeEntry.providerID, activeEntry.modelID).length > 0
                                        : false;

                                    return (
                                        <div className="flex flex-col gap-y-1">
                                            {showsVariant && effortIsAdjustable ? (
                                                <div className="pt-1">
                                                    <EffortSlider
                                                        levels={displayVariants}
                                                        value={currentVariant}
                                                        onSelect={handleVariantSelect}
                                                        labels={{ title: t('chat.modelControls.thinkingLevel'), default: t('chat.modelControls.default') }}
                                                    />
                                                </div>
                                            ) : null}
                                            <div className="flex items-center gap-x-4 overflow-hidden whitespace-nowrap [@media(pointer:coarse)]:hidden">
                                                <span>{t('chat.modelControls.keyboardHintNavigate')}</span>
                                                {activeHasThinkingVariants ? <span>{t('chat.modelControls.keyboardHintThinking')}</span> : null}
                                                {showsVariant && thinkingShortcut ? <span>{t('chat.modelControls.keyboardHintSwitchThinking', { shortcut: thinkingShortcut })}</span> : null}
                                            </div>
                                        </div>
                                    );
                                }}
                                maxHeightClassName={cn(
                                    'flex-1',
                                    showsVariant && effortIsAdjustable
                                        ? 'max-h-[min(400px,calc(var(--available-height)-9rem))]'
                                        : 'max-h-[min(400px,calc(var(--available-height)-4rem))]',
                                )}
                                tooltipsEnabled={agentMenuOpen}
                                onEscape={() => setAgentMenuOpen(false)}
                            />
                        </DropdownMenuContent>
                    </DropdownMenu>
                ) : (
                    <button
                        type="button"
                        onClick={isReady ? () => setActiveMobilePanel('model') : undefined}
                        onTouchStart={isReady ? () => handleLongPressStart('model') : undefined}
                        onTouchEnd={isReady ? handleLongPressEnd : undefined}
                        onTouchCancel={isReady ? handleLongPressEnd : undefined}
                        disabled={!isReady}
                        aria-label={modelUnavailableText}
                        className={cn(
                            'model-controls__model-trigger flex items-center gap-1.5 min-w-0 focus:outline-none',
                            isReady ? 'cursor-pointer hover:bg-transparent hover:opacity-70' : 'opacity-60 cursor-not-allowed',
                            buttonHeight
                        )}
                    >
                        {!modelSelectionReady ? (
                            <>
                                <ReadinessMark unavailable={isUnavailable} className={cn(controlIconSize, 'text-muted-foreground flex-shrink-0')} />
                                <span className="typography-micro font-medium text-muted-foreground min-w-0">
                                    {readinessLabel}
                                </span>
                            </>
                        ) : (
                            <>
                                {isAutoSelected ? (
                                    <Icon name="pialo" className={cn(controlIconSize, 'flex-shrink-0')} />
                                ) : modelUnavailable ? (
                                    <Icon name="error-warning" className={cn(controlIconSize, 'flex-shrink-0 text-[var(--status-warning)]')} />
                                ) : currentProviderId ? (
                                    <ProviderLogo
                                        providerId={currentProviderId}
                                        className={cn(controlIconSize, 'flex-shrink-0')}
                                    />
                                ) : (
                                    <Icon name="pencil-ai" className={cn(controlIconSize, 'text-muted-foreground')} />
                                )}
                                <span
                                    ref={modelLabelRef}
                                    className={cn(
                                        'model-controls__model-label typography-micro font-medium overflow-hidden text-ellipsis whitespace-nowrap min-w-0',
                                        isMobile ? 'max-w-[120px]' : 'max-w-[220px]',
                                    )}
                                >
                                    <span className={cn('marquee-text', isModelLabelTruncated && 'marquee-text--active')}>
                                        {currentModelDisplayName}
                                    </span>
                                </span>
                            </>
                        )}
                    </button>
                )}
                {renderModelTooltipContent()}
            </Tooltip>
        );
    };

    const renderVariantText = () => {
        if (!showsVariant) return null;

        return (
            <span className="model-controls__variant flex flex-shrink-0 items-center gap-1">
                <span aria-hidden="true" className={cn('model-controls__variant-slash text-muted-foreground/60', controlTextSize)}>/</span>
                <span className={cn('model-controls__variant-label', controlTextSize, 'font-medium lowercase', getEffortToneClass(currentVariant))}>
                    {displayVariant}
                </span>
            </span>
        );
    };

    const renderMobileVariantTrigger = () => {
        if (!isCompact || !showsVariant) return null;

        return (
            <button
                type="button"
                onClick={() => setActiveMobilePanel('variant')}
                onMouseDown={(event) => event.preventDefault()}
                onPointerDownCapture={(event) => {
                    if (event.pointerType === 'touch') event.preventDefault();
                }}
                aria-label={variantTooltipText}
                className={cn(
                    'model-controls__variant group -my-[5px] flex flex-shrink-0 items-center gap-1 px-1.5 focus:outline-none',
                    buttonHeight,
                    'cursor-pointer hover:bg-transparent',
                )}
            >
                <span aria-hidden="true" className={cn('model-controls__variant-slash text-muted-foreground/60', controlTextSize)}>/</span>
                <span
                    className={cn(
                        'model-controls__variant-label',
                        controlTextSize,
                        'font-medium min-w-0 truncate lowercase',
                        getEffortToneClass(currentVariant),
                        getEffortTone(currentVariant) === 'default' ? 'group-hover:text-foreground' : 'group-hover:opacity-100',
                        isMobile && 'max-w-[60px]',
                        isDesktop && 'max-w-[180px]',
                    )}
                >
                    {displayVariant}
                </span>
            </button>
        );
    };

    const inlineMobileSelection = isMobile && Boolean(selection);
    const inlineClassName = cn(
        'flex items-center min-w-0',
        !isMobile && '@container/model-controls',
        isMobile && 'w-full',
        className,
    );

    return (
        <>
            <div className={inlineClassName}>
                <div
                    className={cn(
                        'flex items-center min-w-0 flex-1',
                        inlineMobileSelection ? 'justify-between' : 'justify-end',
                        inlineGapClass,
                        !isMobile && 'model-controls__row pe-3',
                    )}
                >
                    <div className={cn('flex items-center min-w-0', isMobile ? 'gap-x-0.5' : 'gap-x-1.5')}>
                        {renderModelSelector()}
                        {renderMobileVariantTrigger()}
                    </div>
                </div>
            </div>

            {renderMobileModelPanel()}
            {renderMobileModelDetails()}
            {renderMobileVariantPanel()}
            {renderMobileModelTooltip()}
        </>
    );

};
