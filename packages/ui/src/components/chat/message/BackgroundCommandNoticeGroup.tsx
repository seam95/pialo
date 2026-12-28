import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { useBackgroundCommandOutput } from '@/hooks/useBackgroundCommandOutput';
import type { BackgroundCommandCompletionNotice } from '@/lib/chat/session-notices';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useBackgroundShellsStore } from '@/sync/background-shells';
import { dispatchRowExpand } from '../lib/scroll/timelineScrollIntent';
import type { ToolPopupContent } from './types';
import { BlockBody } from './parts/BlockLine';

const ROW_TEXT_CLASS = '!text-[length:var(--text-meta)] !leading-5 tracking-normal';
const SHORT_COMMAND_ID_PATTERN = /^(bg-[0-9a-f]{6})/i;
const EXIT_CODE_PATTERN = /\bexit code (-?\d+)\b/i;

export type BackgroundCommandNoticeItem = {
    id: string;
    notice: BackgroundCommandCompletionNotice;
};

const shortCommandId = (commandId: string): string => {
    const match = commandId.match(SHORT_COMMAND_ID_PATTERN);
    if (match?.[1]) return match[1];
    return commandId.length > 12 ? commandId.slice(0, 10) : commandId;
};

const firstCommandLine = (command: string | undefined): string => {
    if (!command) return '';
    const line = command.split(/\r?\n/, 1)[0]?.trim() ?? '';
    return line;
};

const extractExitCode = (text: string): number | undefined => {
    const match = text.match(EXIT_CODE_PATTERN);
    if (!match?.[1]) return undefined;
    const parsed = Number.parseInt(match[1], 10);
    return Number.isNaN(parsed) ? undefined : parsed;
};

const formatDurationMs = (startedAt: number | undefined, endedAt: number | undefined): string | null => {
    if (startedAt === undefined || endedAt === undefined) return null;
    const elapsedMs = Math.max(0, endedAt - startedAt);
    if (elapsedMs < 1000) return null;
    if (elapsedMs >= 60_000) {
        const totalSeconds = Math.floor(elapsedMs / 1000);
        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;
        return `${minutes}m ${seconds}s`;
    }
    return `${(elapsedMs / 1000).toFixed(1)}s`;
};

const statusVisual = (status: BackgroundCommandCompletionNotice['status']) => {
    if (status === 'failed') return { icon: 'error-warning' as const, failed: true };
    if (status === 'stopped') return { icon: 'close-circle' as const, failed: false };
    return { icon: 'terminal-box' as const, failed: false };
};

const STATUS_LABEL_KEYS = {
    exited: 'chat.sessionNotice.backgroundCommand.completedUnnamed',
    failed: 'chat.sessionNotice.backgroundCommand.failedUnnamed',
    stopped: 'chat.sessionNotice.backgroundCommand.stoppedUnnamed',
} as const;

type BackgroundCommandNoticeRowProps = {
    notice: BackgroundCommandCompletionNotice;
    blockId: string;
    sessionId?: string | undefined;
    onShowPopup?: ((content: ToolPopupContent) => void) | undefined;
    showStatusPrefix?: boolean;
};

export const BackgroundCommandNoticeRow: React.FC<BackgroundCommandNoticeRowProps> = ({
    notice,
    blockId,
    sessionId,
    onShowPopup,
    showStatusPrefix = true,
}) => {
    const { t } = useI18n();
    const commandId = notice.commandId?.trim() || undefined;
    const running = useBackgroundShellsStore(
        React.useCallback((state) => (commandId ? state.byId.get(commandId) : undefined), [commandId]),
    );
    const ended = useBackgroundShellsStore(
        React.useCallback((state) => (commandId ? state.ended.get(commandId) : undefined), [commandId]),
    );
    const [expanded, setExpanded] = React.useState(false);
    const contentId = React.useId();
    const rowRef = React.useRef<HTMLDivElement>(null);
    const canReadOutput = Boolean(sessionId && commandId);
    const live = useBackgroundCommandOutput(
        sessionId ?? '',
        commandId ?? '',
        expanded && canReadOutput,
    );

    const fullCommand = live.command?.command ?? ended?.command ?? running?.command;
    const commandLine = firstCommandLine(fullCommand);
    const fallbackLabel = commandId ? shortCommandId(commandId) : '';
    const primaryLabel = commandLine || fallbackLabel;
    const statusLabel = t(STATUS_LABEL_KEYS[notice.status]);
    const exitCode = live.command?.exitCode ?? ended?.exit ?? extractExitCode(notice.text);
    const showExitCode = exitCode !== undefined && (notice.status === 'failed' || exitCode !== 0);
    const startedAt = live.command?.startedAt ?? ended?.startedAt ?? running?.startedAt;
    const endedAt = live.command?.endedAt ?? ended?.endedAt;
    const duration = formatDurationMs(startedAt, endedAt);
    const { icon, failed } = statusVisual(notice.status);
    const tooltipText = [fullCommand, commandId].filter(Boolean).join('\n') || statusLabel;

    const metaParts: string[] = [];
    if (showExitCode) metaParts.push(`exit ${exitCode}`);
    if (duration) metaParts.push(duration);
    const metaText = metaParts.join(' · ');

    const handleToggle = React.useCallback(() => {
        if (!expanded) dispatchRowExpand(rowRef.current);
        setExpanded((value) => !value);
    }, [expanded]);

    const handleOpenFullLog = React.useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        if (!onShowPopup || !sessionId || !commandId || !live.page) return;
        onShowPopup({
            open: true,
            title: commandLine || fallbackLabel || statusLabel,
            content: live.output,
            language: 'text',
            backgroundLog: {
                sessionId,
                commandId,
                initialOutput: live.output,
                initialPage: live.page,
            },
        });
    }, [commandId, commandLine, fallbackLabel, live.output, live.page, onShowPopup, sessionId, statusLabel]);

    const hasLiveOutput = live.output.length > 0;
    const confirmedEmpty = live.command !== undefined && live.command.status !== 'running' && !hasLiveOutput && !live.error;
    const fallbackText = notice.text.trim() || statusLabel;
    const canOpenFullLog = Boolean(onShowPopup && sessionId && commandId && live.page);

    return (
        <div
            ref={rowRef}
            data-background-command-notice={blockId}
            className="min-w-0"
        >
            <button
                type="button"
                data-activity-row-trigger="true"
                aria-expanded={expanded}
                aria-controls={contentId}
                aria-label={expanded
                    ? t('chat.sessionNotice.backgroundCommand.hideOutput')
                    : t('chat.sessionNotice.backgroundCommand.showOutput')}
                title={tooltipText}
                onClick={handleToggle}
                className="group/tool flex min-h-8 w-full cursor-pointer items-center gap-1.5 rounded-xl py-1 pe-2 text-start transition-colors hover:bg-interactive-hover/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            >
                <span
                    data-activity-row-icon="true"
                    className={cn(
                        'flex h-4 w-3.5 shrink-0 items-center justify-center',
                        failed && 'text-[var(--status-error)]',
                    )}
                    style={failed ? undefined : { color: 'var(--tools-icon)' }}
                >
                    <Icon name={icon} className="h-3.5 w-3.5" />
                </span>
                {showStatusPrefix || !primaryLabel ? (
                    <span
                        className={cn('typography-meta shrink-0 font-normal', ROW_TEXT_CLASS)}
                        style={{ color: 'var(--tools-description)' }}
                    >
                        {statusLabel}
                    </span>
                ) : null}
                {primaryLabel ? (
                    <span
                        dir="ltr"
                        className="min-w-0 truncate font-mono text-[length:var(--text-code)] leading-5"
                        style={{ color: 'var(--tools-title)' }}
                    >
                        {primaryLabel}
                    </span>
                ) : null}
                {metaText ? (
                    <span
                        dir="ltr"
                        className={cn('typography-meta shrink-0 whitespace-nowrap', ROW_TEXT_CLASS)}
                        style={{ color: 'var(--tools-detail)' }}
                    >
                        · {metaText}
                    </span>
                ) : null}
                <span className="min-w-2 flex-1" />
                <Icon
                    name={expanded ? 'arrow-down-s' : 'arrow-right-s'}
                    className={cn(
                        'h-3.5 w-3.5 shrink-0 transition-opacity',
                        expanded
                            ? 'opacity-100'
                            : 'opacity-0 group-hover/tool:opacity-100 group-focus-visible/tool:opacity-100 [@media(hover:none)]:opacity-100',
                    )}
                    style={{ color: 'var(--tools-detail)' }}
                />
            </button>

            {expanded ? (
                <div id={contentId} className="tr-fold-reveal">
                    <BlockBody onToggle={handleToggle}>
                        <div className="space-y-2 rounded-lg border border-edge-muted p-3">
                            {fullCommand ? (
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge-muted pb-2">
                                    <span
                                        dir="ltr"
                                        className="min-w-0 break-all font-mono text-[length:var(--text-code)] leading-5"
                                        style={{ color: 'var(--tools-title)' }}
                                    >
                                        {fullCommand}
                                    </span>
                                    {metaText ? (
                                        <span
                                            dir="ltr"
                                            className="typography-micro shrink-0 whitespace-nowrap text-muted-foreground"
                                        >
                                            {metaText}
                                        </span>
                                    ) : null}
                                </div>
                            ) : null}

                            {live.error ? (
                                <div className="flex flex-wrap items-center justify-between gap-2 typography-meta text-muted-foreground">
                                    <span>{t('chat.toolPart.background.readFailed')}</span>
                                    <Button type="button" variant="ghost" size="xs" onClick={live.retry}>
                                        {t('chat.toolPart.background.retry')}
                                    </Button>
                                </div>
                            ) : hasLiveOutput ? (
                                <ScrollableOverlay as="div" outerClassName="max-h-60" className="p-0">
                                    <pre
                                        dir="ltr"
                                        className="m-0 whitespace-pre-wrap break-words font-mono text-[length:var(--text-code)] leading-5"
                                        style={{ color: 'var(--tools-description)' }}
                                    >
                                        {live.output}
                                    </pre>
                                </ScrollableOverlay>
                            ) : confirmedEmpty ? (
                                <div className="typography-meta text-muted-foreground">
                                    {t('chat.toolPart.noOutputProduced')}
                                </div>
                            ) : (
                                <div className="whitespace-pre-wrap break-words typography-meta text-muted-foreground">
                                    {fallbackText}
                                </div>
                            )}

                            {commandId || canOpenFullLog ? (
                                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                                    {commandId ? (
                                        <span
                                            dir="ltr"
                                            className="min-w-0 break-all font-mono typography-micro text-muted-foreground"
                                        >
                                            {commandId}
                                        </span>
                                    ) : <span />}
                                    {canOpenFullLog ? (
                                        <Button
                                            type="button"
                                            variant="outline"
                                            size="xs"
                                            onClick={handleOpenFullLog}
                                            className="gap-1 shrink-0"
                                        >
                                            <Icon name="external-link" className="h-3 w-3" />
                                            <span>{t('chat.sessionNotice.backgroundCommand.viewFullLog')}</span>
                                        </Button>
                                    ) : null}
                                </div>
                            ) : null}
                        </div>
                    </BlockBody>
                </div>
            ) : (
                <div id={contentId} hidden />
            )}
        </div>
    );
};

type BackgroundCommandNoticeGroupProps = {
    items: readonly BackgroundCommandNoticeItem[];
    blockId: string;
    sessionId?: string | undefined;
    onShowPopup?: ((content: ToolPopupContent) => void) | undefined;
};

export const BackgroundCommandNoticeGroup: React.FC<BackgroundCommandNoticeGroupProps> = ({
    items,
    blockId,
    sessionId,
    onShowPopup,
}) => {
    const { t } = useI18n();
    const [expanded, setExpanded] = React.useState(false);
    const contentId = React.useId();
    const rowRef = React.useRef<HTMLDivElement>(null);

    const failedCount = items.filter((item) => item.notice.status === 'failed').length;
    const stoppedCount = items.filter((item) => item.notice.status === 'stopped').length;
    const hasFailure = failedCount > 0;
    const allStopped = !hasFailure && stoppedCount === items.length;
    const icon = hasFailure ? 'error-warning' : allStopped ? 'close-circle' : 'terminal-box';
    const summaryLabel = allStopped
        ? t('chat.sessionNotice.backgroundCommand.batchStopped', { count: items.length })
        : t('chat.sessionNotice.backgroundCommand.batchFinished', { count: items.length });
    const failedSuffix = hasFailure
        ? t('chat.sessionNotice.backgroundCommand.batchFailedSuffix', { count: failedCount })
        : null;

    const handleToggle = React.useCallback(() => {
        if (!expanded) dispatchRowExpand(rowRef.current);
        setExpanded((value) => !value);
    }, [expanded]);

    return (
        <div
            ref={rowRef}
            data-background-command-notice-group={blockId}
            className="min-w-0"
        >
            <button
                type="button"
                data-activity-row-trigger="true"
                aria-expanded={expanded}
                aria-controls={contentId}
                onClick={handleToggle}
                className="group/tool flex min-h-8 w-fit max-w-full cursor-pointer items-center gap-1.5 rounded-xl py-1 pe-2 text-start transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            >
                <span
                    data-activity-row-icon="true"
                    className={cn(
                        'flex h-4 w-3.5 shrink-0 items-center justify-center',
                        hasFailure && 'text-[var(--status-error)]',
                    )}
                    style={hasFailure ? undefined : { color: 'var(--tools-icon)' }}
                >
                    <Icon name={icon} className="h-3.5 w-3.5" />
                </span>
                <span
                    className={cn('typography-meta min-w-0 truncate font-normal', ROW_TEXT_CLASS)}
                    style={{ color: 'var(--tools-description)' }}
                >
                    {summaryLabel}
                </span>
                {failedSuffix ? (
                    <span className={cn('typography-meta shrink-0 whitespace-nowrap text-[var(--status-error)]', ROW_TEXT_CLASS)}>
                        · {failedSuffix}
                    </span>
                ) : null}
                <Icon
                    name={expanded ? 'arrow-down-s' : 'arrow-right-s'}
                    className={cn(
                        'h-3.5 w-3.5 shrink-0 transition-opacity',
                        expanded
                            ? 'opacity-100'
                            : 'opacity-0 group-hover/tool:opacity-100 group-focus-visible/tool:opacity-100 [@media(hover:none)]:opacity-100',
                    )}
                    style={{ color: 'var(--tools-detail)' }}
                />
            </button>

            {expanded ? (
                <div id={contentId} className="tr-fold-reveal">
                    <BlockBody onToggle={handleToggle}>
                        <div className="space-y-0.5">
                            {items.map((item) => (
                                <BackgroundCommandNoticeRow
                                    key={item.id}
                                    notice={item.notice}
                                    blockId={item.id}
                                    sessionId={sessionId}
                                    onShowPopup={onShowPopup}
                                    showStatusPrefix={false}
                                />
                            ))}
                        </div>
                    </BlockBody>
                </div>
            ) : (
                <div id={contentId} hidden />
            )}
        </div>
    );
};
