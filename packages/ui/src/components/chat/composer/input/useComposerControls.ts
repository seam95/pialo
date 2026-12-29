import type { useI18n } from '@/lib/i18n';
import type { useComposerSessionScope } from './useComposerSessionScope';
import type { useComposerPreferences } from './useComposerPreferences';
import type { useComposerPermissionSettings } from './useComposerPermissionSettings';
import type { useComposerMobileShell } from './useComposerMobileShell';
import type { useComposerMobilePanels } from './useComposerMobilePanels';
import type { useComposerExpansion } from './useComposerExpansion';
import type { useComposerEditorState } from './useComposerEditorState';
import type { useComposerDraftText } from './useComposerDraftText';
import type { useComposerDraftHistory } from './useComposerDraftHistory';
import { useChatSurfaceMode } from '../../useChatSurfaceMode';
import { abortShortcutReachesComposer, isTouchOnlyInput } from '../../composer/state/abortShortcutReach';
import React from 'react';
import { useUIStore } from '@/stores/useUIStore';
import { useBtwStore } from '@/stores/useBtwStore';
import { cn } from '@/lib/utils';
import { toast } from '@/components/ui';
import { usePermissionStore } from '@/stores/permissionStore';
import { usePlanModeStore } from '@/stores/usePlanModeStore';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { shouldShowPlanModeEntry } from '@/sync/plan-mode-draft';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { applyPermissionMode } from '../../permissionAutoAccept';
import { displayedPermissionMode, nextPermissionMode, type PermissionMode } from '@/stores/utils/permissionAutoAccept';
import { useKeybind } from '@/hooks/useKeybind';
import { useComposerTextValue } from '../../composer/state/composerText';
import { useMobileViewportPin } from '../../composer/state/useMobileViewportPin';

type Dependencies = {
    editorState: Pick<ReturnType<typeof useComposerEditorState>, 'composerFormRef' | 'composerRef'>;
    mobilePanels: Pick<ReturnType<typeof useComposerMobilePanels>, 'setMobileAttachMenuOpen'>;
    draftText: Pick<ReturnType<typeof useComposerDraftText>, 'composerText'>;
    i18n: Pick<ReturnType<typeof useI18n>, 't'>;
    preferences: Pick<ReturnType<typeof useComposerPreferences>, 'isMobile'>;
    expansion: Pick<ReturnType<typeof useComposerExpansion>, 'isMobileExpanded'>;
    permissionSettings: Pick<ReturnType<typeof useComposerPermissionSettings>, 'pendingBtwPermissionMode' | 'setSessionMode'>;
    sessionScope: Pick<ReturnType<typeof useComposerSessionScope>, 'newSessionDraftOpen' | 'isBtwActive' | 'btwSessionId' | 'btwPanelSessionId' | 'currentSessionId' | 'currentManagementSessionId' | 'draftPermissionMode' | 'setDraftPermissionMode' | 'abortPromptSessionId' | 'acknowledgeSessionAbort'>;
    mobileShell: Pick<ReturnType<typeof useComposerMobileShell>, 'mobileTextareaFocused' | 'mobileComposerExpanded'>;
    draftHistory: Pick<ReturnType<typeof useComposerDraftHistory>, 'isPromptHistorySearchOpen'>;
};

export function useComposerControls({
    editorState, mobilePanels, draftText, i18n, preferences, expansion, permissionSettings,
    sessionScope, mobileShell, draftHistory,
}: Dependencies) {
    const { composerFormRef, composerRef } = editorState;
    const { setMobileAttachMenuOpen } = mobilePanels;
    const { composerText } = draftText;
    const { t } = i18n;
    const { isMobile } = preferences;
    const { isMobileExpanded } = expansion;
    const { pendingBtwPermissionMode, setSessionMode } = permissionSettings;
    const {
        newSessionDraftOpen, isBtwActive, btwSessionId, btwPanelSessionId, currentSessionId, currentManagementSessionId,
        draftPermissionMode, setDraftPermissionMode, abortPromptSessionId, acknowledgeSessionAbort,
    } = sessionScope;
    const { mobileTextareaFocused, mobileComposerExpanded } = mobileShell;
    const { isPromptHistorySearchOpen } = draftHistory;

    const toggleDictation = React.useCallback(() => {
        window.dispatchEvent(new CustomEvent('pialo:dictation-toggle', {
            detail: { composer: composerFormRef.current },
        }));
    }, [composerFormRef]);

    const openMobileAttachSheet = React.useCallback(() => {
        setMobileAttachMenuOpen(true);
        composerRef.current?.blur();
    }, [composerRef, setMobileAttachMenuOpen]);

    useMobileViewportPin({
        isMobile,
        isFullscreen: isMobileExpanded,
        isDraftScreen: newSessionDraftOpen,
        isFocused: mobileTextareaFocused,
        formRef: composerFormRef,
        editorRef: composerRef,
    });

    const [desktopDictating, setDesktopDictating] = React.useState(false);

    const pillText = useComposerTextValue(composerText, (text) => (isMobile && !mobileComposerExpanded ? text : ''));


    const footerGapClass = 'gap-x-1.5 gap-y-0';

    const footerPaddingClass = isMobile ? 'px-1.5 py-1.5' : 'px-2.5 py-1.5';

    const footerTextButtonClass = cn(
        'group inline-flex w-fit min-w-0 shrink cursor-pointer items-center gap-1 overflow-hidden rounded-md whitespace-nowrap select-none',
        'transition-colors duration-120 ease-out',
        'hover:bg-interactive-hover data-[popup-open]:bg-interactive-hover active:bg-interactive-active',
        'disabled:cursor-not-allowed',
        isMobile
            ? 'h-8 px-1.5 typography-micro font-medium'
            : 'h-7 px-1.5 typography-meta font-medium',
    );

    const buttonSizeClass = isMobile ? 'h-8 w-8' : 'h-6 w-6';

    const sendIconSizeClass = 'h-4 w-4';

    const stopIconSizeClass = 'h-4 w-4';

    const iconSizeClass = isMobile ? 'h-[18px] w-[18px]' : 'h-4 w-4';

    const iconButtonBaseClass = 'flex cursor-pointer items-center justify-center text-foreground transition-none outline-none focus:outline-none flex-shrink-0 disabled:cursor-not-allowed';

    const footerIconButtonClass = cn(iconButtonBaseClass, buttonSizeClass);

    const permissionScopeSessionId = isBtwActive ? btwSessionId : currentSessionId ?? currentManagementSessionId;

    const safetyNetAvailable = false;

    const defaultPermissionMode = useUIStore((state) => state.permissionDefaultMode);

    const permissionMode = usePermissionStore((state) => {
        if (isBtwActive && !btwSessionId) return pendingBtwPermissionMode ?? defaultPermissionMode;
        if (!permissionScopeSessionId) {
            return draftPermissionMode ?? defaultPermissionMode;
        }
        return state.getSessionMode(permissionScopeSessionId);
    });

    const shownPermissionMode = displayedPermissionMode(permissionMode, safetyNetAvailable);

    const isPermissionAutoAcceptInteractive = Boolean(permissionScopeSessionId || newSessionDraftOpen);

    const handlePermissionModeSelect = React.useCallback((mode: PermissionMode) => {
        if (isBtwActive && !btwSessionId && btwPanelSessionId) {
            useBtwStore.getState().setPanelState(btwPanelSessionId, {
                pendingPermissionMode: mode,
            });
            return;
        }
        applyPermissionMode({
            permissionScopeSessionId,
            newSessionDraftOpen,
            setDraftPermissionMode,
            setSessionMode,
            onOpenSessionFirst: () => toast.error(t('chat.chatInput.toast.openSessionFirst')),
            onToggleFailed: () => toast.error(t('chat.chatInput.toast.togglePermissionAutoAcceptFailed')),
        }, mode);
    }, [
        newSessionDraftOpen,
        permissionScopeSessionId,
        isBtwActive,
        btwSessionId,
        btwPanelSessionId,
        setDraftPermissionMode,
        setSessionMode,
        t,
    ]);

    const handlePermissionModeCycle = React.useCallback(() => {
        handlePermissionModeSelect(nextPermissionMode(permissionMode, safetyNetAvailable));
    }, [handlePermissionModeSelect, permissionMode, safetyNetAvailable]);

    useKeybind('toggle_permission_auto_accept', () => {
        if (!isPermissionAutoAcceptInteractive || isPromptHistorySearchOpen) return false;
        handlePermissionModeCycle();
    });

    useKeybind('toggle_plan_mode', () => {
        if (isPromptHistorySearchOpen || isBtwActive) return false;
        const ui = useUIStore.getState();
        const sessionState = useSessionUIStore.getState();
        const runtimeKey = getRuntimeKey();
        const planStore = usePlanModeStore.getState();
        const slice = planStore.getRuntimeSlice(runtimeKey);
        const sessionPlan = currentSessionId ? slice.bySessionId[currentSessionId] ?? null : null;
        if (!shouldShowPlanModeEntry({
            isBtw: isBtwActive,
            runtimeSupported: slice.supported,
            pluginEnabled: ui.agentPlanModeEnabled,
            status: sessionPlan?.status ?? null,
            reviewRunning: sessionPlan?.review?.status === 'running',
        })) {
            return false;
        }
        if (!currentSessionId && newSessionDraftOpen) {
            const draftId = sessionState.newSessionDraft.draftId;
            planStore.setDraftPlanMode(draftId, !planStore.getDraftPlanMode(draftId));
            return;
        }
        if (!currentSessionId) return false;
        const active = sessionPlan?.status === 'planning';
        const directory = sessionState.getDirectoryForSession(currentSessionId) ?? undefined;
        void planStore.setSessionPlanMode(currentSessionId, !active, directory, runtimeKey).catch((error: unknown) => {
            const message = error instanceof Error && error.message.trim().length > 0
                ? error.message
                : t('chat.planMode.toggleFailed');
            toast.error(message);
        });
    });

    const chatSurfaceMode = useChatSurfaceMode();

    const abortShortcutReaches = abortShortcutReachesComposer({
        surface: isBtwActive ? 'btw' : chatSurfaceMode === 'default' ? 'main' : 'unknown',
        touch: isMobile || isTouchOnlyInput(),
    });

    const prevWasAbortedRef = React.useRef(false);

    React.useEffect(() => {
        const pendingAbort = Boolean(abortPromptSessionId) && abortPromptSessionId === currentSessionId;
        if (!prevWasAbortedRef.current && pendingAbort && currentSessionId) {
            acknowledgeSessionAbort(currentSessionId);
        }
        prevWasAbortedRef.current = pendingAbort;
    }, [abortPromptSessionId, acknowledgeSessionAbort, currentSessionId, prevWasAbortedRef]);

    return {
        pillText, footerIconButtonClass, footerTextButtonClass, iconSizeClass, sendIconSizeClass, stopIconSizeClass,
        openMobileAttachSheet, toggleDictation, desktopDictating, iconButtonBaseClass,
        footerPaddingClass, footerGapClass, abortShortcutReaches, shownPermissionMode,
        isPermissionAutoAcceptInteractive, handlePermissionModeSelect, setDesktopDictating,
    };
}
