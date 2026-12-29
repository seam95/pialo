
import React from 'react';

import { Icon } from '@/components/icon/Icon';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type ComposerAttachmentControlsProps = {
    footerIconButtonClass: string;
    iconSizeClass: string;
    handlePickLocalFiles: () => void;
    onOpenSettings?: () => void;
    onMenuOpenChange?: (open: boolean) => void;
    onOpenMobileSheet?: () => void;
    filesOnly?: boolean;
};

export const ComposerAttachmentControls = React.memo(function ComposerAttachmentControls(props: ComposerAttachmentControlsProps) {
    const { t } = useI18n();
    const {
        footerIconButtonClass,
        iconSizeClass,
        handlePickLocalFiles,
        onOpenSettings,
        filesOnly = false,
    } = props;

    return (
        <div className="flex shrink-0 items-center gap-x-1.5">
            <div className="relative inline-flex">
                {props.onOpenMobileSheet && !filesOnly ? (
                    <button
                        type="button"
                        className={footerIconButtonClass}
                        onClick={props.onOpenMobileSheet}
                        onMouseDown={(event) => event.preventDefault()}
                        onPointerDownCapture={(event) => {
                            if (event.pointerType === 'touch') {
                                event.preventDefault();
                            }
                        }}
                        title={t('chat.chatInput.actions.addAttachment')}
                        aria-label={t('chat.chatInput.actions.addAttachment')}
                    >
                        <Icon name="add-circle" className={cn(iconSizeClass, 'text-current')} />
                    </button>
                ) : filesOnly ? (
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <button
                                type="button"
                                className={footerIconButtonClass}
                                onClick={handlePickLocalFiles}
                                aria-label={t('chat.chatInput.actions.attachFiles')}
                            >
                                <Icon name="attachment-2" className={cn(iconSizeClass, 'text-current')} />
                            </button>
                        </TooltipTrigger>
                        <TooltipContent side="top" sideOffset={8}>{t('chat.chatInput.actions.attachFiles')}</TooltipContent>
                    </Tooltip>
                ) : (
                    <DropdownMenu onOpenChange={props.onMenuOpenChange}>
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <span className="inline-flex">
                                    <DropdownMenuTrigger asChild>
                                        <button
                                            type="button"
                                            className={footerIconButtonClass}
                                            aria-label={t('chat.chatInput.actions.addAttachment')}
                                        >
                                            <Icon name="add-circle" className={cn(iconSizeClass, 'text-current')} />
                                        </button>
                                    </DropdownMenuTrigger>
                                </span>
                            </TooltipTrigger>
                            <TooltipContent side="top" sideOffset={8}>{t('chat.chatInput.actions.addAttachment')}</TooltipContent>
                        </Tooltip>
                        <DropdownMenuContent side="top" align="start">
                            <DropdownMenuItem
                                onSelect={() => {
                                    requestAnimationFrame(handlePickLocalFiles);
                                }}
                            >
                                <Icon name="attachment-2"/>
                                {t('chat.chatInput.actions.attachFiles')}
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                )}
            </div>

            {onOpenSettings ? (
                <Tooltip>
                    <TooltipTrigger asChild>
                        <button
                            type="button"
                            onClick={onOpenSettings}
                            className={footerIconButtonClass}
                            aria-label={t('chat.chatInput.actions.modelAgentSettings')}
                        >
                            <Icon name="ai-agent" className={cn(iconSizeClass, 'text-current')} />
                        </button>
                    </TooltipTrigger>
                    <TooltipContent side="top" sideOffset={8}>{t('chat.chatInput.actions.modelAgentSettings')}</TooltipContent>
                </Tooltip>
            ) : null}
        </div>
    );
}, (prev, next) => (
    prev.footerIconButtonClass === next.footerIconButtonClass
    && prev.iconSizeClass === next.iconSizeClass
    && prev.onOpenSettings === next.onOpenSettings
    && prev.onMenuOpenChange === next.onMenuOpenChange
    && prev.onOpenMobileSheet === next.onOpenMobileSheet
    && prev.filesOnly === next.filesOnly
));
