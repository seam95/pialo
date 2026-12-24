import React from 'react';
import { cn } from '@/lib/utils';
import { BlockBody } from '../BlockLine';
import type { ToolPart as ToolPartType } from '@/lib/pi/model';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { Icon } from '@/components/icon/Icon';
import { MinDurationShineText } from '../MinDurationShineText';
import { getToolIcon } from '../toolPresentation';
import { HoverTooltip } from '@/components/ui/row-tooltip';
import { useI18n } from '@/lib/i18n';
import { useChatTranscriptDirectory } from '@/components/chat/chatColumnSession';
import { dispatchRowExpand } from '@/components/chat/lib/scroll/timelineScrollIntent';
import { isEditTool, isExecuteTool, isPatchTool, isShellTool, isSubagentTool, subagentAgent, isWriteTool, normalizeToolName, executeNamespace, stripLeadingCdCommand } from '@/lib/pi/tools';
import { ApplyPatchFileButtons } from '../ApplyPatchFileButtons';
import { QuietAction } from '../ToolResultParts';
import { useToolContentCompletion } from '../useToolContentCompletion';
import { DiffCount } from '@/components/ui/diff-count';
import { toolRowStatusKeys, type ToolStateWithMetadata, type ToolPartProps, type ToolRowHeader } from './types';
import { TOOL_ROW_TITLE_CLASS, TOOL_ROW_DESCRIPTION_CLASS, TOOL_ROW_COMMAND_CLASS, TOOL_ROW_ICON_CLASS, TOOL_ERROR_ICON_STYLE, TOOL_NORMAL_ICON_STYLE, TOOL_ERROR_TITLE_STYLE, TOOL_NORMAL_TITLE_STYLE } from './toolRowStyles';
import { LiveDuration } from './LiveDuration';
import { useDeferredExpandedContent } from './deferredExpandedContent';
import { parseDiffStats, parseWriteLineCount } from './toolChangeSummary';
import { getReadLineRange, getToolDescriptionPath, toolDisplayName, getToolDescription } from './toolDescriptions';
import { SubtaskTitle } from './SubtaskTitle';
import { renderAnimatedPathWithIcon } from './toolPathRendering';
import { ToolExpandedContent } from './ToolExpandedContent';
import { useToolRowTiming } from './useToolRowTiming';
import { useToolRowOpenActions } from './useToolRowOpenActions';

export const ToolPartContent: React.FC<ToolPartProps & {
    header?: ToolRowHeader;
    subagentSessionId?: string;
    isPiSubagent?: boolean;
    isPiSubsession?: boolean;
    agentName?: string;
}> = ({
    part,
    isExpanded,
    onToggle: toggleRow,
    isMobile,
    onShowPopup,
    animateTailText = true,
    failureReason,
    header,
    subagentSessionId: taskSessionId,
    isPiSubagent,
    isPiSubsession,
    agentName,
}) => {
    const { t } = useI18n();
    const rowRef = React.useRef<HTMLDivElement>(null);
    const onToggle = (toolId: string) => {
        if (!isExpanded) dispatchRowExpand(rowRef.current);
        toggleRow(toolId);
    };
    const state = part.state;
    const stateWithData = state as ToolStateWithMetadata;
    const metadata = stateWithData.metadata;
    const input = stateWithData.input;
    const currentDirectory = useEffectiveDirectory() ?? '';

    const normalizedPartTool = normalizeToolName(part.tool);
    const isTaskTool = isSubagentTool(normalizedPartTool);

    const status = state?.status as string | undefined;
    const isFinalized = status === 'completed' || status === 'error' || status === 'aborted' || status === 'failed' || status === 'timeout' || status === 'cancelled';
    const locallyStopped = state.status === 'error' && state.errorSource === 'local';
    const isError = (status === 'error' || status === 'failed') && !locallyStopped;

    const { isActive, effectiveTimeStart, effectiveTimeEnd } = useToolRowTiming(part.id, stateWithData.time, isFinalized);

    const expandedContentRef = React.useRef<HTMLDivElement>(null);
    const [headerActionsSlot, setHeaderActionsSlot] = React.useState<HTMLSpanElement | null>(null);

    React.useLayoutEffect(() => {
        const element = expandedContentRef.current;
        if (!element) {
            return;
        }

        element.style.height = isExpanded ? 'auto' : '0px';
        element.style.overflow = isExpanded ? 'visible' : 'hidden';
    }, [isExpanded]);

    const shouldTreatAsFinalized = isFinalized;

    const diffStats = React.useMemo(() => {
        return (isEditTool(normalizedPartTool) || isPatchTool(normalizedPartTool) || isWriteTool(normalizedPartTool))
            ? parseDiffStats(metadata)
            : null;
    }, [metadata, normalizedPartTool]);
    const writeLineCount = React.useMemo(() => {
        return !diffStats && isWriteTool(normalizedPartTool) ? parseWriteLineCount(input) : null;
    }, [diffStats, input, normalizedPartTool]);
    const isMultiFileApplyPatch = isPatchTool(normalizedPartTool) && Array.isArray(metadata?.files) && metadata.files.length > 1;
    const normalizedPart = normalizedPartTool !== part.tool ? ({ ...part, tool: normalizedPartTool } as ToolPartType) : part;
    const descriptionPath = getToolDescriptionPath(normalizedPart, state, currentDirectory);
    const readLineRange = getReadLineRange(normalizedPart, state);
    const scriptNamespace = isExecuteTool(part.tool) ? executeNamespace(metadata) : undefined;
    const plainDescription = header?.command ? stripLeadingCdCommand(header.command) : getToolDescription(normalizedPart, state, currentDirectory, t, scriptNamespace);
    const description = agentName && plainDescription === agentName ? undefined : plainDescription;
    const isCommandRow = Boolean(header?.command)
        || (isShellTool(normalizedPartTool) && !(typeof input?.description === 'string' && input.description.trim().length > 0));
    const rowTool = scriptNamespace ?? (normalizedPartTool || part.tool);
    const displayName = agentName ?? toolDisplayName(rowTool, t);

    const failureDetail = locallyStopped && !isExpanded
        ? t('chat.toolPart.background.stoppedLabel')
        : isError && !isExpanded ? failureReason : undefined;

    const justificationText = React.useMemo(() => {
        if (isShellTool(normalizedPartTool)) {
            return null;
        }
        if (isPatchTool(normalizedPartTool)) {
            return null;
        }
        if (
            descriptionPath
            && (isPatchTool(normalizedPartTool) || isEditTool(normalizedPartTool) || isWriteTool(normalizedPartTool))
        ) {
            return null;
        }
        const inputDesc = input?.description;
        if (typeof inputDesc === 'string' && inputDesc.trim().length > 0) {
            return agentName && inputDesc.trim() === agentName ? null : inputDesc;
        }
        return null;
    }, [agentName, descriptionPath, normalizedPartTool, input]);
    const { handleMainRowClick, handleMainKeyDown, quickOpenTarget, handleQuickOpen } = useToolRowOpenActions({
        part,
        normalizedPartTool,
        input,
        metadata,
        currentDirectory,
        isTaskTool,
        onToggle,
    });

    const iconStyle = isError
        ? TOOL_ERROR_ICON_STYLE
        : isActive
            ? { color: 'var(--status-info)' }
            : TOOL_NORMAL_ICON_STYLE;
    const titleStyle = isError ? TOOL_ERROR_TITLE_STYLE : TOOL_NORMAL_TITLE_STYLE;
    const titleText = (
        <MinDurationShineText
            active={Boolean(isActive && !isError)}
            minDurationMs={300}
            className={cn(TOOL_ROW_TITLE_CLASS, 'flex-shrink-0', agentName && 'block max-w-[10rem] truncate')}
            style={taskSessionId ? undefined : titleStyle}
            title={taskSessionId ? undefined : displayName}
        >
            {displayName}
        </MinDurationShineText>
    );
    const shouldRenderExpandedContent = useDeferredExpandedContent(isExpanded);
    const storeDirectory = useChatTranscriptDirectory();
    const contentCompletion = useToolContentCompletion(
        part,
        shouldRenderExpandedContent,
        storeDirectory ?? undefined,
    );
    const showsDuration = isShellTool(normalizedPartTool) || isTaskTool;

    if (!shouldTreatAsFinalized && !isActive && !isTaskTool) {
        return null;
    }

    return (
        <div ref={rowRef}>
            <div
                data-activity-row-trigger="true"
                className={cn(
                    'group/tool flex gap-1.5 pe-2 py-1 min-h-8 rounded-xl',
                    isMultiFileApplyPatch ? 'flex-wrap items-start cursor-pointer' : 'items-center cursor-pointer',
                )}
                onClick={isMultiFileApplyPatch ? () => onToggle(part.id) : handleMainRowClick}
                onKeyDown={isMultiFileApplyPatch ? (event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    onToggle(part.id);
                } : handleMainKeyDown}
                role="button"
                tabIndex={0}
            >
                <div className={cn('flex gap-1.5', isMultiFileApplyPatch ? 'w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5' : 'items-center flex-shrink-0')}>
                    {isMultiFileApplyPatch ? (
                        <>
                            <div className="flex h-4 flex-shrink-0 items-center gap-1.5">
                                <span
                                    data-activity-row-icon="true"
                                    className="flex h-4 w-3.5 flex-shrink-0 items-center justify-center"
                                    style={iconStyle}
                                >
                                    {getToolIcon(rowTool, TOOL_ROW_ICON_CLASS)}
                                </span>
                                <MinDurationShineText
                                    active={Boolean(isActive && !isError)}
                                    minDurationMs={300}
                                    className={cn(TOOL_ROW_TITLE_CLASS, 'flex-shrink-0')}
                                    style={titleStyle}
                                >
                                    {displayName}
                                </MinDurationShineText>
                            </div>
                            <ApplyPatchFileButtons
                                currentDirectory={currentDirectory}
                                metadata={metadata}
                                animate={animateTailText}
                                textClassName={TOOL_ROW_DESCRIPTION_CLASS}
                            />
                            <Icon
                                name={isExpanded ? 'arrow-down-s' : 'arrow-right-s'}
                                className={cn(
                                    'ms-auto h-3.5 w-3.5 flex-shrink-0 transition-opacity',
                                    isExpanded
                                        ? 'opacity-100'
                                        : 'opacity-0 group-hover/tool:opacity-100 group-focus-visible/tool:opacity-100 group-has-[:focus-visible]/tool:opacity-100 [@media(hover:none)]:opacity-100',
                                )}
                                style={{ color: 'var(--tools-detail)' }}
                            />
                        </>
                    ) : (
                        <>
                            <div
                                data-activity-row-icon="true"
                                className="flex h-4 w-3.5 flex-shrink-0 items-center justify-center"
                                style={iconStyle}
                            >
                                {getToolIcon(rowTool, TOOL_ROW_ICON_CLASS)}
                            </div>
                            <div className={cn('flex items-center min-w-0', quickOpenTarget ? 'gap-1' : 'gap-1.5')}>
                                {taskSessionId ? (
                                    <SubtaskTitle
                                        sessionId={taskSessionId}
                                        parentSessionId={part.sessionID}
                                        isPiSubagent={isPiSubagent}
                                        isPiSubsession={isPiSubsession}
                                        agent={subagentAgent(input)}
                                        isMobile={isMobile}
                                        isError={isError}
                                    >
                                        {titleText}
                                    </SubtaskTitle>
                                ) : titleText}
                                {quickOpenTarget ? (
                                    <HoverTooltip label={t('chat.toolPart.openFile')}>
                                        <button
                                            type="button"
                                            onClick={handleQuickOpen}
                                            className={cn(
                                                'flex-shrink-0 inline-flex h-4 w-4 items-center justify-center rounded transition-opacity',
                                                'opacity-60 hover:opacity-100 focus-visible:opacity-100',
                                            )}
                                            style={{ color: 'var(--tools-icon)' }}
                                            aria-label={t('chat.toolPart.openFile')}
                                        >
                                            <Icon name="external-link" className="h-3 w-3" />
                                        </button>
                                    </HoverTooltip>
                                ) : null}
                            </div>
                        </>
                    )}
                </div>

                {!isMultiFileApplyPatch && (
                    <div className={cn('flex items-center gap-1.5 flex-1 min-w-0', TOOL_ROW_DESCRIPTION_CLASS)} style={{ color: 'var(--tools-description)' }}>
                        <div className="flex items-center gap-1.5 flex-1 min-w-0">
                            {justificationText && (
                                <span
                                    className={cn('min-w-0 truncate', TOOL_ROW_DESCRIPTION_CLASS)}
                                    style={{ color: 'var(--tools-detail)' }}
                                    title={justificationText}
                                >
                                    {justificationText}
                                </span>
                            )}
                            {!justificationText && description && (
                                descriptionPath && description === descriptionPath ? (
                                    renderAnimatedPathWithIcon(descriptionPath, animateTailText, false)
                                ) : (
                                    <Text
                                        variant={animateTailText ? 'generate-effect' : 'static'}
                                        className={isCommandRow
                                            ? cn('min-w-0 truncate', TOOL_ROW_COMMAND_CLASS)
                                            : cn('min-w-0 truncate font-sans', TOOL_ROW_DESCRIPTION_CLASS)}
                                        style={{ color: 'var(--tools-detail)' }}
                                        title={description}
                                    >
                                        {description}
                                    </Text>
                                )
                            )}
                            {readLineRange ? (
                                <span
                                    dir="ltr"
                                    className={cn('flex-shrink-0 font-mono', TOOL_ROW_DESCRIPTION_CLASS)}
                                    style={{ color: 'var(--tools-detail)' }}
                                >
                                    {readLineRange}
                                </span>
                            ) : null}
                            {failureDetail ? (
                                <>
                                    {justificationText || description ? (
                                        <span aria-hidden="true" className="flex-shrink-0 text-muted-foreground/60">·</span>
                                    ) : null}
                                    <span
                                        className={cn('max-w-[50%] flex-shrink-0 truncate', TOOL_ROW_DESCRIPTION_CLASS, locallyStopped ? 'text-muted-foreground' : 'text-[var(--status-error)]')}
                                        title={failureDetail}
                                    >
                                        {failureDetail}
                                    </span>
                                </>
                            ) : null}
                            {diffStats && (
                                <DiffCount added={diffStats.added} removed={diffStats.removed} className="typography-meta" />
                            )}
                            {writeLineCount && (
                                <DiffCount added={writeLineCount} removed={0} hideZero className="typography-meta" />
                            )}
                        </div>
                        {showsDuration && effectiveTimeStart !== undefined && !header?.durationUnknown ? (
                            <LiveDuration
                                start={effectiveTimeStart}
                                end={effectiveTimeEnd}
                                active={Boolean(isActive && effectiveTimeEnd === undefined)}
                                className={cn('flex-shrink-0 tabular-nums text-[var(--tools-detail)]', TOOL_ROW_DESCRIPTION_CLASS)}
                            />
                        ) : null}
                        {header?.label ? (
                            <span className={cn('flex-shrink-0 text-[var(--tools-detail)]', TOOL_ROW_DESCRIPTION_CLASS)}>
                                {t(toolRowStatusKeys[header.label])}
                            </span>
                        ) : null}
                        {header?.stop ? (
                            <HoverTooltip label={header.stop.ariaLabel}>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="xs"
                                    onClick={(event) => { event.stopPropagation(); header.stop?.onStop(); }}
                                    className="-my-0.5 flex-shrink-0 text-[var(--status-error)] hover:text-[var(--status-error)]"
                                    aria-label={header.stop.ariaLabel}
                                    aria-busy={header.stop.pending}
                                    disabled={header.stop.pending}
                                >
                                    <Icon name="stop" className="size-3" />
                                    {header.stop.pending ? t('chat.toolPart.background.stopping') : t('chat.toolPart.background.stopLabel')}
                                </Button>
                            </HoverTooltip>
                        ) : null}
                        <span
                            ref={setHeaderActionsSlot}
                            className="-my-0.5 flex flex-shrink-0 items-center gap-1 opacity-0 transition-opacity empty:hidden group-hover/tool:opacity-100 group-focus-within/tool:opacity-100 [@media(hover:none)]:opacity-100"
                        />
                        <Icon
                            name={isExpanded ? 'arrow-down-s' : 'arrow-right-s'}
                            className={cn(
                                'h-3.5 w-3.5 flex-shrink-0 transition-opacity',
                                isExpanded
                                    ? 'opacity-100'
                                    : 'opacity-0 group-hover/tool:opacity-100 group-focus-visible/tool:opacity-100 group-has-[:focus-visible]/tool:opacity-100 [@media(hover:none)]:opacity-100',
                            )}
                            style={{ color: 'var(--tools-detail)' }}
                        />
                    </div>
                )}
            </div>

            <div
                ref={expandedContentRef}
                aria-hidden={!isExpanded}
                style={{
                    height: isExpanded ? 'auto' : '0px',
                    overflow: isExpanded ? 'visible' : 'hidden',
                    overflowAnchor: 'none',
                }}
            >
                {shouldRenderExpandedContent ? (
                    <BlockBody onToggle={() => onToggle(part.id)}>
                        {contentCompletion.status === 'loading' && !contentCompletion.showProgress ? null : (
                            <div
                                data-tool-expanded-card={
                                    isEditTool(normalizedPartTool) || isWriteTool(normalizedPartTool) || isPatchTool(normalizedPartTool)
                                        ? 'bare'
                                        : 'card'
                                }
                                className="min-w-0"
                            >
                                {contentCompletion.status === 'whole' ? (
                                    <ToolExpandedContent
                                        part={part}
                                        state={state}
                                        currentDirectory={currentDirectory}
                                        isExpanded={isExpanded}
                                        onShowPopup={onShowPopup}
                                        headerActionsSlot={headerActionsSlot}
                                        command={header?.command}
                                        backgroundLog={header?.backgroundLog}
                                    />
                                ) : contentCompletion.status === 'loading' ? (
                                    <div className="typography-meta text-muted-foreground">
                                        {t('chat.toolPart.content.loading')}
                                    </div>
                                ) : (
                                    <div className="typography-meta flex items-center gap-2 text-muted-foreground">
                                        <span>{t('chat.toolPart.content.loadFailed')}</span>
                                        <QuietAction label={t('chat.toolPart.content.retry')} onClick={contentCompletion.retry} />
                                    </div>
                                )}
                            </div>
                        )}
                    </BlockBody>
                ) : null}
            </div>
        </div>
    );
};
