
import React from 'react';

import { ComposerDictation } from '@/components/dictation/ComposerDictation';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { useUIStore } from '@/stores/useUIStore';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { TooltipLabelWithShortcut } from '@/components/ui/action-toolbar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { useConfigStore } from '@/stores/useConfigStore';
import { isDictationCaptureSupported } from '@/lib/dictation/use-dictation-audio-source';
import { ModelControls } from '../../ModelControls';
import { ComposerActionButtons } from './ComposerActionButtons';
import { ComposerAttachmentControls } from './ComposerAttachmentControls';
import { PermissionAutoAcceptButton } from './PermissionAutoAcceptButton';
import { PlanModeToggleButton } from './PlanModeToggleButton';
import type { PermissionMode } from '@/stores/utils/permissionAutoAccept';
import type { BtwSelection } from '@/stores/useBtwStore';

const MemoModelControls = React.memo(ModelControls);
const MemoComposerDictation = React.memo(ComposerDictation);

interface ComposerFooterProps {
    isMobile: boolean;
    sessionId: string | null;
    directory?: string;
    newSessionDraftOpen: boolean;

    radius: string;
    footerPaddingClass: string;
    footerGapClass: string;
    footerIconButtonClass: string;
    footerTextButtonClass: string;
    iconSizeClass: string;
    sendIconSizeClass: string;
    stopIconSizeClass: string;

    canSend: boolean;
    canAbort: boolean;
    hasContent: boolean;
    permissionMode: PermissionMode;
    isPermissionAutoAcceptInteractive: boolean;
    dictationActive: boolean;

    onOpenSettings?: () => void;
    onPickLocalFiles: () => void;
    onOpenAttachSheet: () => void;
    onSelectPermissionMode: (mode: PermissionMode) => void;
    onPrimaryAction: () => void;
    onAbort: () => void;
    onStartDictation: () => void;
    onDictationInsert: (text: string) => void;
    onDictationInsertAndSend: (text: string) => void;
    onDictationSendStart: () => void;
    onDictationStart: () => void;
    onDictationContentHeightChange: (height: number | null) => void;
    onDictationActiveChange?: (active: boolean) => void;
    isBtw?: boolean;
    escapeStops?: boolean;
    modelSessionId?: string | null;
    btwSelection: BtwSelection;
    btwModelSelectorOpen?: boolean;
    onBtwModelSelectorOpenChange?: (open: boolean) => void;
    pinnedSelection?: BtwSelection | null;
}

function ComposerFooterView(props: ComposerFooterProps) {
    const { t } = useI18n();
    React.useEffect(() => {
        const openModelPicker = () => useUIStore.getState().setModelSelectorOpen(true);
        window.addEventListener('pialo:model-unavailable', openModelPicker);
        return () => window.removeEventListener('pialo:model-unavailable', openModelPicker);
    }, []);
    const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
    const {
        isMobile,
        sessionId: currentSessionId,
        directory: _directory,
        newSessionDraftOpen,
        radius: chatInputRadius,
        footerPaddingClass,
        footerGapClass,
        footerIconButtonClass,
        footerTextButtonClass,
        iconSizeClass,
        sendIconSizeClass,
        stopIconSizeClass,
        canSend,
        canAbort,
        hasContent,
        permissionMode,
        isPermissionAutoAcceptInteractive,
        dictationActive,
        onOpenSettings,
        onPickLocalFiles,
        onOpenAttachSheet,
        onSelectPermissionMode,
        onPrimaryAction,
        onAbort,
        onStartDictation,
        onDictationInsert,
        onDictationInsertAndSend,
        onDictationSendStart,
        onDictationStart,
        onDictationContentHeightChange,
        onDictationActiveChange,
        isBtw = false,
        escapeStops = false,
        modelSessionId,
        btwSelection,
        btwModelSelectorOpen,
        onBtwModelSelectorOpenChange,
        pinnedSelection = null,
    } = props;

    const dictationEnabled = useConfigStore((state) => state.dictationEnabled);
    const [dictationSupported] = React.useState(() => isDictationCaptureSupported());
    const showDictation = dictationEnabled && dictationSupported;

    return (
        <div
            className={cn(
                'bg-transparent flex-shrink-0',
                footerPaddingClass,
                !isMobile && 'pe-2',
                isMobile && 'h-12 pe-3.5',
                isMobile ? 'flex items-center gap-x-1.5' : cn('flex items-center justify-between', footerGapClass)
            )}
            style={{
                borderBottomLeftRadius: chatInputRadius,
                borderBottomRightRadius: chatInputRadius,
            }}
            data-chat-input-footer="true"
            data-dictation-chain={isMobile ? undefined : 'true'}
        >
            {isMobile ? (
                <>
                    <div className="flex w-full items-center justify-between gap-x-1.5">
                        <div className="composer-mobile-actions flex min-w-0 shrink items-center gap-x-2 overflow-hidden ps-1">
                            <ComposerAttachmentControls
                                footerIconButtonClass={footerIconButtonClass}
                                iconSizeClass={iconSizeClass}
                                handlePickLocalFiles={onPickLocalFiles}
                                onOpenSettings={isBtw ? undefined : onOpenSettings}
                                onOpenMobileSheet={onOpenAttachSheet}
                                filesOnly={isBtw}
                            />
                            <PermissionAutoAcceptButton
                                triggerClassName={footerTextButtonClass}
                                isMobile
                                isInteractive={isPermissionAutoAcceptInteractive}
                                permissionMode={permissionMode}
                                onSelectPermissionMode={onSelectPermissionMode}
                            />
                            <PlanModeToggleButton
                                triggerClassName={footerTextButtonClass}
                                isMobile
                                sessionId={currentSessionId}
                                directory={_directory}
                                newSessionDraftOpen={newSessionDraftOpen}
                                isBtw={isBtw}
                            />
                        </div>
                        <div className="flex items-center min-w-0 gap-x-1 justify-end">
                            <div className="flex items-center gap-x-1 flex-shrink-0">
                                {!isBtw && showDictation ? <Tooltip><TooltipTrigger asChild><button
                                    type="button"
                                    className={footerIconButtonClass}
                                    onMouseDown={(event) => event.preventDefault()}
                                    onPointerDownCapture={(event) => {
                                        if (event.pointerType === 'touch') {
                                            event.preventDefault();
                                        }
                                    }}
                                    onClick={onStartDictation}
                                    disabled={dictationActive}
                                    aria-label={t('chat.dictation.start')}
                                >
                                    <Icon name="mic" className={cn(iconSizeClass, 'text-current')} />
                                </button></TooltipTrigger><TooltipContent side="top"><TooltipLabelWithShortcut label={t('chat.dictation.start')} shortcut={formatShortcutForDisplay(getEffectiveShortcutCombo('toggle_dictation', shortcutOverrides), '')} /></TooltipContent></Tooltip> : null}
                                <ComposerActionButtons
                                    isMobile={isMobile}
                                    footerIconButtonClass={footerIconButtonClass}
                                    sendIconSizeClass={sendIconSizeClass}
                                    stopIconSizeClass={stopIconSizeClass}
                                    canSend={canSend}
                                    canAbort={canAbort}
                                    hasContent={hasContent}
                                    currentSessionId={currentSessionId}
                                    newSessionDraftOpen={newSessionDraftOpen}
                                    onPrimaryAction={onPrimaryAction}
                                    onAbort={onAbort}
                                    escapeStops={escapeStops}
                                />
                            </div>
                        </div>
                    </div>
                </>
            ) : (
                <>
                    <div className={cn("flex min-w-0 shrink items-center overflow-hidden", footerGapClass)}>
                        <ComposerAttachmentControls
                            footerIconButtonClass={footerIconButtonClass}
                            iconSizeClass={iconSizeClass}
                            handlePickLocalFiles={onPickLocalFiles}
                            onOpenSettings={isBtw ? undefined : onOpenSettings}
                            filesOnly={isBtw}
                        />
                        <PermissionAutoAcceptButton
                            triggerClassName={footerTextButtonClass}
                            isMobile={false}
                            isInteractive={isPermissionAutoAcceptInteractive}
                            permissionMode={permissionMode}
                            onSelectPermissionMode={onSelectPermissionMode}
                        />
                        <PlanModeToggleButton
                            triggerClassName={footerTextButtonClass}
                            isMobile={false}
                            sessionId={currentSessionId}
                            directory={_directory}
                            newSessionDraftOpen={newSessionDraftOpen}
                            isBtw={isBtw}
                        />
                    </div>
                    <div className="flex min-w-0 flex-1 items-center justify-end gap-x-2" data-dictation-chain="true">
                        {isBtw ? <ModelControls className={cn('flex-1 min-w-0 justify-end')} sessionId={modelSessionId ?? null} selection={btwSelection} rememberVariantPicks={false} modelSelectorOpen={btwModelSelectorOpen} onModelSelectorOpenChange={onBtwModelSelectorOpenChange} /> : pinnedSelection ? <ModelControls className={cn('flex-1 min-w-0 justify-end')} sessionId={currentSessionId} selection={pinnedSelection} rememberVariantPicks /> : <MemoModelControls className={cn('flex-1 min-w-0 justify-end')} />}
                        {!isBtw ? <MemoComposerDictation
                            radius={chatInputRadius}
                            isMobile={isMobile}
                            footerIconButtonClass={footerIconButtonClass}
                            footerPaddingClass={footerPaddingClass}
                            iconSizeClass={iconSizeClass}
                            sendIconSizeClass={sendIconSizeClass}
                            onInsert={onDictationInsert}
                            onInsertAndSend={onDictationInsertAndSend}
                            onSendStart={onDictationSendStart}
                            onStart={onDictationStart}
                            onContentHeightChange={onDictationContentHeightChange}
                            onActiveChange={onDictationActiveChange}
                        /> : null}
                        <ComposerActionButtons
                            isMobile={isMobile}
                            footerIconButtonClass={footerIconButtonClass}
                            sendIconSizeClass={sendIconSizeClass}
                            stopIconSizeClass={stopIconSizeClass}
                            canSend={canSend}
                            canAbort={canAbort}
                            hasContent={hasContent}
                            currentSessionId={currentSessionId}
                            newSessionDraftOpen={newSessionDraftOpen}
                            onPrimaryAction={onPrimaryAction}
                            onAbort={onAbort}
                            escapeStops={escapeStops}
                        />
                    </div>
                </>
            )}
        </div>
    );
}

export const ComposerFooter = React.memo(ComposerFooterView);
