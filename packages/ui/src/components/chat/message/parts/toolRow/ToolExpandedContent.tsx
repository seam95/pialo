import React from 'react';
import { useMobileAppActions } from '@/apps/mobileAppContext';
import { SimpleMarkdownRenderer } from '../../../MarkdownRenderer';
import { FormMarkdown } from '../../../FormMarkdown';
import { MessageFilesDisplay } from '../../../FileAttachment';
import type { ToolPart as ToolPartType, ToolState as ToolStateUnion } from '@/lib/pi/model';
import { HighlightedCode } from '@/components/code/HighlightedCode';
import { useUIStore } from '@/stores/useUIStore';
import { Button } from '@/components/ui/button';
import type { ToolPopupContent } from '../../types';
import { PlainDiffFallback } from '../PlainDiffFallback';
import { formatInputForDisplay, coerceToText } from '../../toolRenderers';
import { Icon } from '@/components/icon/Icon';
import { DiffViewToggle, type DiffViewMode } from '../../DiffViewToggle';
import { useDefaultDiffViewMode } from '../../useDefaultDiffViewMode';
import { prepareTaskToolOutput } from '../taskToolModel';
import { HoverTooltip } from '@/components/ui/row-tooltip';
import { useI18n } from '@/lib/i18n';
import { extractFirstChangedLineFromDiff, getDiffPatchEntries, getToolFallbackDiff, type DiffPatchEntry } from '../toolDiffUtils';
import { getToolDiffPreviewText, isToolDiffPreviewOversized } from '../toolDiffPreview';
import { useStreamingTextThrottle } from '../../../hooks/useStreamingTextThrottle';
import { getToolOutput } from '../toolOutput';
import { toAbsoluteFilePath } from '@/lib/path-utils';
import { executeOutputTruncation, executeScript, executeToolCalls, isEditTool, isExecuteTool, isFileChangeTool, isPatchTool, isQuestionTool, isShellTool, isSubagentTool, isTodoWriteTool, isWebSearchTool, todoWriteItems, isWriteTool, isPialoTool, normalizeToolName, toolFileDiffs } from '@/lib/pi/tools';
import { parseWebSearchOutput, webSearchProviderOf } from '@/lib/chat/websearch';
import { WebSearchResults } from '../WebSearchResults';
import { TodoWriteList } from '../TodoWriteList';
import { createPortal } from 'react-dom';
import type { BackgroundLogControls, ToolStateWithMetadata } from './types';
import { formatBackgroundLogIssue } from './formatBackgroundLogIssue';
import { TOOL_COLLAPSED_CUSTOM_STYLE, CODE_TAG_PROPS, TOOL_ERROR_TITLE_STYLE } from './toolRowStyles';
import { getRelativePath } from './toolPaths';
import { buildWritePreviewPatch } from './toolChangeSummary';
import { getToolDiagnosticSection } from './toolDiagnostics';
import { parseQuestionOutput } from './questionOutput';
import { ToolScrollableSection } from './ToolScrollableSection';
import { useInsideActivityScrollBox } from '@/components/chat/components/activityScrollContext';
import { toolDisplayName } from './toolDescriptions';
import { getToolOutputLanguage } from './toolOutputText';

import { ToolScrollableTextOutput } from './ToolScrollableTextOutput';
import { renderPathLikeGitChanges } from './toolPathRendering';
import { DiffPreview } from './DiffPreview';

const OVERSIZED_PATCH_HUNK = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/m;

interface ToolExpandedContentProps {
    part: ToolPartType;
    state: ToolStateUnion;
    currentDirectory: string;
    isExpanded: boolean;
    onShowPopup?: (content: ToolPopupContent) => void;
    headerActionsSlot: HTMLElement | null;
    command?: string;
    backgroundLog?: BackgroundLogControls;
}

export const ToolExpandedContent: React.FC<ToolExpandedContentProps> = React.memo(({
    part,
    state,
    currentDirectory,
    isExpanded,
    onShowPopup,
    headerActionsSlot,
    command,
    backgroundLog,
}) => {
    const { t } = useI18n();
    const insideActivityScrollBox = useInsideActivityScrollBox();
    const mobileActions = useMobileAppActions();
    const defaultDiffViewMode = useDefaultDiffViewMode();
    const [diffViewMode, setDiffViewMode] = React.useState<DiffViewMode>(defaultDiffViewMode);
    const stateWithData = state as ToolStateWithMetadata;
    const metadata = stateWithData.metadata;
    const input = stateWithData.input;
    const rawOutput = getToolOutput(part.tool, stateWithData.output, metadata?.output, state.status);
    const hasStringOutput = typeof rawOutput === 'string' && rawOutput.length > 0;
    const rawOutputString = typeof rawOutput === 'string' ? rawOutput : '';
    const isStreamingBash = isShellTool(part.tool) && state.status === 'running';
    const throttledOutputString = useStreamingTextThrottle({
        text: rawOutputString,
        isStreaming: isStreamingBash,
        identityKey: part.id,
        allowTextReplacement: isStreamingBash,
    });
    const outputString = isStreamingBash ? throttledOutputString : rawOutputString;
    const isSubagentOutput = isSubagentTool(part.tool);
    const subagentOutput = React.useMemo(
        () => (isSubagentOutput ? prepareTaskToolOutput(outputString) : outputString),
        [isSubagentOutput, outputString],
    );
    const _isMobile = useUIStore((store) => store.isMobile);
    const attachments = stateWithData.attachments;
    const diffContent = getToolFallbackDiff(metadata) ?? null;
    const diffEntries = React.useMemo(
        () => getDiffPatchEntries(metadata, diffContent ?? undefined, (path) => getRelativePath(path, currentDirectory)),
        [currentDirectory, diffContent, metadata]
    );
    const todoItems = React.useMemo(
        () => (isTodoWriteTool(part.tool) && state.status === 'completed' ? todoWriteItems(input) : null),
        [input, part.tool, state.status],
    );
    const showTodoList = todoItems !== null && todoItems.length > 0;
    const hideToolInputPreview = isPialoTool(part.tool)
        || showTodoList
        || isPatchTool(part.tool)
        || isEditTool(part.tool)
        || isExecuteTool(part.tool);
    const isExecute = isExecuteTool(part.tool);
    const executeCode = React.useMemo(() => (isExecute ? executeScript(input) : undefined), [input, isExecute]);
    const executeCalls = React.useMemo(() => (isExecute ? executeToolCalls(metadata) : []), [isExecute, metadata]);
    const executeTruncation = React.useMemo(
        () => (isExecute ? executeOutputTruncation(metadata) : null),
        [isExecute, metadata],
    );
    const diagnosticSection = React.useMemo(
        () => getToolDiagnosticSection(part.tool, input, metadata, currentDirectory),
        [currentDirectory, input, metadata, part.tool],
    );

    const inputTextContent = React.useMemo(() => {
        if (command !== undefined) return command;
        if (!input || typeof input !== 'object' || Object.keys(input).length === 0) {
            return '';
        }

        if ('command' in input && typeof input.command === 'string' && isShellTool(part.tool)) {
            return formatInputForDisplay(input, part.tool);
        }

        if (typeof (input as { content?: unknown }).content === 'string') {
            return (input as { content?: string }).content ?? '';
        }

        return formatInputForDisplay(input, part.tool);
    }, [command, input, part.tool]);
    const hasInputText = !hideToolInputPreview && inputTextContent.trim().length > 0;
    const webSearchOutput = React.useMemo(
        () => (isWebSearchTool(part.tool) && state.status === 'completed' && hasStringOutput ? parseWebSearchOutput(outputString) : null),
        [hasStringOutput, outputString, part.tool, state.status],
    );
    const isWriteLikeTool = isWriteTool(part.tool);
    const writeLikeInputPatch = React.useMemo(() => {
        if (!isWriteLikeTool || !hasInputText) {
            return undefined;
        }
        const filePath = typeof input?.filePath === 'string'
            ? input.filePath
            : typeof input?.file_path === 'string'
                ? input.file_path
                : typeof input?.path === 'string'
                    ? input.path
                    : undefined;
        return buildWritePreviewPatch(filePath, inputTextContent);
    }, [hasInputText, input?.filePath, input?.file_path, input?.path, inputTextContent, isWriteLikeTool]);

    React.useEffect(() => {
        setDiffViewMode(defaultDiffViewMode);
    }, [defaultDiffViewMode, part.id]);

    const renderScrollableBlock = (
        content: React.ReactNode,
        options?: { maxHeightClass?: string; className?: string; disableHorizontal?: boolean; outerClassName?: string; followKey?: string }
    ) => (
        <ToolScrollableSection
            maxHeightClass={options?.maxHeightClass}
            className={options?.className}
            disableHorizontal={options?.disableHorizontal}
            outerClassName={options?.outerClassName}
            followKey={options?.followKey}
        >
            {content}
        </ToolScrollableSection>
    );

    const renderResultContent = () => {
        const getEntryAbsolutePath = (entry: DiffPatchEntry) => toAbsoluteFilePath(currentDirectory, entry.filePath ?? entry.title);
        const openEntryFile = (entry: DiffPatchEntry, event: React.MouseEvent<HTMLButtonElement>) => {
            event.stopPropagation();
            const line = extractFirstChangedLineFromDiff(entry.patch);
            const absolutePath = getEntryAbsolutePath(entry);
            useUIStore.getState().openContextFileAtLine(currentDirectory, absolutePath, line ?? 1, 1);
            mobileActions?.openFiles();
        };
        const openEntryDiff = (entry: DiffPatchEntry, event: React.MouseEvent<HTMLButtonElement>) => {
            event.stopPropagation();
            const absolutePath = getEntryAbsolutePath(entry);
            const store = useUIStore.getState();
            const relativePath = getRelativePath(absolutePath, currentDirectory);
            if (store.isMobile) {
                store.navigateToDiff(relativePath);
                return;
            }
            store.openContextDiff(currentDirectory, relativePath);
        };
        const renderDiagnosticsSection = () => {
            if (!diagnosticSection) {
                return null;
            }

            return (
                <div
                    className="tool-output-surface rounded-xl p-2 space-y-2"
                    style={{
                        backgroundColor: 'var(--status-error-background)',
                    }}
                >
                    <div className="typography-meta font-medium" style={{ color: 'var(--status-error)' }}>
                        {t('chat.toolPart.lspErrors')}
                    </div>
                    <div className="space-y-1">
                        <div className="flex items-center gap-1 min-w-0">
                            {renderPathLikeGitChanges(diagnosticSection.displayPath, false)}
                        </div>
                        <div className="space-y-1">
                            {diagnosticSection.diagnostics.map((diagnostic, index) => (
                                <div key={`${diagnosticSection.displayPath}:${diagnostic.line}:${diagnostic.character}:${index}`} className="tr-tile-inset rounded-md px-2 py-1">
                                    <div className="flex items-start gap-2 min-w-0">
                                        <span className="typography-micro shrink-0" style={{ color: 'var(--status-error)' }}>
                                            [{diagnostic.line}:{diagnostic.character}]
                                        </span>
                                        <span className="typography-meta text-foreground whitespace-pre-wrap break-words">
                                            {diagnostic.message}
                                        </span>
                                    </div>
                                </div>
                            ))}
                        </div>
                        {diagnosticSection.remaining > 0 ? (
                            <div className="typography-micro text-muted-foreground">
                                {t('chat.toolPart.moreErrors', { count: diagnosticSection.remaining })}
                            </div>
                        ) : null}
                    </div>
                </div>
            );
        };

        if (isQuestionTool(part.tool)) {
            if (state.status === 'completed' && hasStringOutput) {
                const parsedQA = parseQuestionOutput(outputString);
                if (parsedQA && parsedQA.length > 0) {
                    return renderScrollableBlock(
                        <div className="space-y-2">
                            {parsedQA.map((qa, index) => (
                                <div key={index} className="space-y-0.5">
                                    <FormMarkdown content={qa.question} size="micro" className="text-muted-foreground" />
                                    <div dir="auto" className="typography-meta text-foreground whitespace-pre-wrap">{qa.answer}</div>
                                </div>
                            ))}
                        </div>,
                        { maxHeightClass: 'max-h-[40vh]' }
                    );
                }
            }

            if (state.status === 'error' && state.errorSource !== 'local' && 'error' in state) {
                return (
                    <div>
                        <div className="typography-meta font-medium text-muted-foreground mb-1">{t('chat.toolPart.error')}</div>
                        <div className="typography-meta p-2 rounded-xl" style={{
                            backgroundColor: 'var(--status-error-background)',
                            color: 'var(--status-error)',
                        }}>
                            {coerceToText(state.error)}
                        </div>
                    </div>
                );
            }

            const questionInput = input as { questions?: Array<{ question?: string; header?: string; options?: Array<{ label: string; description: string }>; multiple?: boolean }> } | undefined;
            if (questionInput?.questions && Array.isArray(questionInput.questions) && questionInput.questions.length > 0) {
                return renderScrollableBlock(
                    <div className="space-y-2">
                        {questionInput.questions.map((q, index) => (
                            <div key={index} className="space-y-0.5">
                                {q.header ? (
                                    <div dir="auto" className="typography-micro text-muted-foreground">{coerceToText(q.header)}</div>
                                ) : null}
                                <FormMarkdown content={coerceToText(q.question)} size="meta" className="text-foreground" />
                                {Array.isArray(q.options) && q.options.length > 0 ? (
                                    <div className="flex flex-wrap gap-1 mt-0.5">
                                        {q.options.map((opt) => (
                                            <span key={coerceToText(opt.label)} dir="auto" className="typography-micro px-1.5 py-0.5 rounded tr-tile-inset text-muted-foreground">
                                                {coerceToText(opt.label)}
                                            </span>
                                        ))}
                                    </div>
                                ) : null}
                            </div>
                        ))}
                    </div>,
                    { maxHeightClass: 'max-h-[40vh]' }
                );
            }

            return <div className="typography-meta text-muted-foreground">{t('chat.toolPart.awaitingResponse')}</div>;
        }

        if (isSubagentTool(part.tool) && hasStringOutput) {
            return renderScrollableBlock(
                <div className="w-full min-w-0">
                    <SimpleMarkdownRenderer content={subagentOutput} singleTilde={false} variant="tool" onShowPopup={onShowPopup} />
                </div>
            );
        }

        if (isFileChangeTool(part.tool) && (diffEntries.length > 0 || !!diagnosticSection)) {
            const renderEntryActions = (entry: DiffPatchEntry) => (
                <>
                                {entry.renderMode === 'diff' ? (
                                    <DiffViewToggle
                                        mode={diffViewMode}
                                        onModeChange={setDiffViewMode}
                                        iconClassName="size-3.5"
                                    />
                                ) : null}
                                <HoverTooltip label={t('chat.toolPart.openFileAtFirstChange')}>
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        className="h-6 w-6 shrink-0 text-muted-foreground hover:text-foreground"
                                        onClick={(event) => openEntryFile(entry, event)}
                                        aria-label={t('chat.toolPart.openFileAtFirstChange')}
                                    >
                                        <Icon name="file-edit" className="size-3.5" />
                                    </Button>
                                </HoverTooltip>
                                <HoverTooltip label={t('chat.toolPart.openFileDiff')}>
                                    <Button
                                        variant="ghost"
                                        size="icon"
                                        className="h-6 w-6 shrink-0 text-muted-foreground hover:text-foreground"
                                        onClick={(event) => openEntryDiff(entry, event)}
                                        aria-label={t('chat.toolPart.openFileDiff')}
                                    >
                                        <Icon name="git-pull-request" className="size-3.5" />
                                    </Button>
                                </HoverTooltip>
                </>
            );
            const singleEntry = diffEntries.length === 1 && headerActionsSlot ? diffEntries[0] : null;
            return renderScrollableBlock(
                <div className="space-y-3">
                    {singleEntry && isExpanded && headerActionsSlot ? createPortal(renderEntryActions(singleEntry), headerActionsSlot) : null}
                    {diffEntries.map((entry) => (
                        <div key={entry.id} className="w-full min-w-0">
                            {singleEntry ? null : (
                                <div className="mb-1 flex min-w-0 items-center gap-1 py-1">
                                    <div className="min-w-0 flex-1 typography-meta font-medium text-muted-foreground">
                                        {renderPathLikeGitChanges(entry.title)}
                                    </div>
                                    {renderEntryActions(entry)}
                                </div>
                            )}
                            {entry.renderMode === 'diff' ? (
                                <DiffPreview
                                    diff={entry.patch}
                                    diffViewMode={diffViewMode}
                                />
                            ) : (
                                <PlainDiffFallback diff={entry.patch} />
                            )}
                        </div>
                    ))}
                    {renderDiagnosticsSection()}
                </div>,
                { outerClassName: 'w-[calc(100%+0.375rem)]' },
            );
        }

        if (part.tool === 'write' && diagnosticSection) {
            return renderScrollableBlock(
                <div className="space-y-3">
                    {renderDiagnosticsSection()}
                </div>
            );
        }

        if (isWriteLikeTool) {
            return null;
        }

        if (showTodoList && todoItems) {
            return renderScrollableBlock(<TodoWriteList items={todoItems} />, { maxHeightClass: 'max-h-[40vh]', disableHorizontal: true });
        }

        if (webSearchOutput) {
            return renderScrollableBlock(
                <WebSearchResults output={webSearchOutput} providerId={webSearchProviderOf(metadata)} />,
                { maxHeightClass: 'max-h-[50vh]' }
            );
        }

        if (hasStringOutput && outputString.trim()) {
            const output = (
                <ToolScrollableTextOutput
                    output={coerceToText(outputString)}
                    part={part}
                    metadata={metadata}
                    input={input}
                    isStreaming={isStreamingBash}
                />
            );

            return renderScrollableBlock(
                output,
                {
                    maxHeightClass: isShellTool(part.tool) || normalizeToolName(part.tool) === 'background_command'
                        ? 'max-h-[46vh]'
                        : undefined,
                    followKey: isStreamingBash ? outputString : undefined,
                }
            );
        }

        return renderScrollableBlock(
            <div className="typography-meta text-muted-foreground">{t('chat.toolPart.noOutputProduced')}</div>,
            { maxHeightClass: 'max-h-60' }
        );
    };

    const hasVisibleOutput = outputString.trim().length > 0;
    const shouldRenderResult = (state.status === 'completed' && 'output' in state)
        || ((isShellTool(part.tool) || normalizeToolName(part.tool) === 'background_command') && hasVisibleOutput);
    const resultDrawsReportedPatch = isFileChangeTool(part.tool)
        && diffEntries.some((entry) => entry.renderMode === 'diff' || (isToolDiffPreviewOversized(entry.patch) && OVERSIZED_PATCH_HUNK.test(getToolDiffPreviewText(entry.patch))));
    const writeReportedNoPatchDiff = isWriteLikeTool && shouldRenderResult && !resultDrawsReportedPatch && toolFileDiffs(metadata).length > 0;
    const hidesWriteInputPreview = isWriteLikeTool && shouldRenderResult && resultDrawsReportedPatch;
    const patchDiffText = isFileChangeTool(part.tool)
        ? (diffContent ?? diffEntries.filter((entry) => entry.renderMode === 'diff').map((entry) => entry.patch).filter(Boolean).join('\n\n'))
        : '';
    const errorText = state.status === 'error' && state.errorSource !== 'local' && 'error' in state
        ? coerceToText(state.error)
        : '';
    const popupText = patchDiffText
        || (hasVisibleOutput ? outputString : '')
        || (isExecute && executeCode ? executeCode : '')
        || (hasInputText ? inputTextContent : '')
        || errorText;
    const hasMoreBackgroundLog = Boolean(backgroundLog?.page?.hasMoreBefore || backgroundLog?.page?.issue);
    const handleOpenFullOutput = React.useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        if (!onShowPopup || !popupText) return;
        const popup: Parameters<typeof onShowPopup>[0] = {
            open: true,
            title: toolDisplayName(part.tool, t),
            content: popupText,
            language: patchDiffText ? 'diff' : getToolOutputLanguage(popupText, part, metadata, input),
            isDiff: patchDiffText ? true : undefined,
            metadata: {
                ...(metadata ?? {}),
                tool: normalizeToolName(part.tool),
                input,
            },
        };
        if (backgroundLog?.page) {
            popup.backgroundLog = {
                sessionId: backgroundLog.sessionId,
                commandId: backgroundLog.commandId,
                initialOutput: outputString,
                initialPage: backgroundLog.page,
            };
        }
        onShowPopup(popup);
    }, [backgroundLog, input, metadata, onShowPopup, outputString, part, patchDiffText, popupText, t]);

    return (
        <div className="relative space-y-2">
            {(insideActivityScrollBox || hasMoreBackgroundLog) && onShowPopup && popupText ? (
                <div className="flex justify-end">
                    <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={handleOpenFullOutput}
                        className="gap-1 typography-micro text-muted-foreground hover:text-foreground"
                    >
                        <Icon name="fullscreen" className="size-3" />
                        <span>{t('chat.toolPart.viewFullOutput')}</span>
                    </Button>
                </div>
            ) : null}
            {isQuestionTool(part.tool) ? (
                renderResultContent()
            ) : (
                <>
                    {isExecute ? (
                        <div className="space-y-2">
                            {executeCode ? renderScrollableBlock(
                                <HighlightedCode
                                    language="javascript"
                                    code={executeCode}
                                    style={TOOL_COLLAPSED_CUSTOM_STYLE}
                                    codeStyle={CODE_TAG_PROPS.style}
                                    wrap
                                />,
                                { maxHeightClass: 'max-h-60', className: 'tool-input-surface' },
                            ) : null}
                            {executeCalls.length > 0 ? (
                                <div>
                                    <div className="typography-meta font-medium text-muted-foreground mb-1">
                                        {t('chat.toolPart.scriptCalls')}
                                    </div>
                                    <ul className="space-y-0.5">
                                        {executeCalls.map((call, index) => (
                                            <li key={`${call.tool}-${index}`} className="flex min-w-0 items-baseline gap-2">
                                                <span
                                                    className="typography-code flex-shrink-0"
                                                    style={call.status === 'error' ? TOOL_ERROR_TITLE_STYLE : undefined}
                                                >
                                                    {call.tool}
                                                </span>
                                                {call.status && call.status !== 'error' && call.status !== 'completed' ? (
                                                    <span className="typography-micro flex-shrink-0 text-muted-foreground">
                                                        {call.status}
                                                    </span>
                                                ) : null}
                                                {call.input ? (
                                                    <span className="typography-meta truncate text-muted-foreground">
                                                        {call.input}
                                                    </span>
                                                ) : null}
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            ) : null}
                        </div>
                    ) : null}

                    {hasInputText && !hidesWriteInputPreview ? renderScrollableBlock(
                        isWriteLikeTool && writeLikeInputPatch && !writeReportedNoPatchDiff ? (
                            <DiffPreview
                                diff={writeLikeInputPatch}
                                diffViewMode={diffViewMode}
                            />
                        ) : isSubagentTool(part.tool) ? (
                            <div className="tool-input-text tool-prose-text whitespace-pre-wrap break-words text-muted-foreground">
                                {inputTextContent}
                            </div>
                        ) : (
                            <pre
                                className="tool-input-text whitespace-pre-wrap break-words text-muted-foreground m-0"
                                style={TOOL_COLLAPSED_CUSTOM_STYLE}
                            >
                                {inputTextContent}
                            </pre>
                        ),
                        {
                            maxHeightClass: isWriteLikeTool && writeLikeInputPatch && !writeReportedNoPatchDiff && isExpanded ? 'max-h-[50vh]' : 'max-h-60',
                            className: 'tool-input-surface',
                        }
                    ) : null}

                    {backgroundLog ? (
                        <div className="flex flex-wrap items-center gap-2 typography-meta text-muted-foreground">
                            {backgroundLog.page?.hasMoreBefore && !backgroundLog.atCardLimit ? (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="xs"
                                    disabled={backgroundLog.loadingEarlier}
                                    onClick={backgroundLog.onLoadEarlier}
                                >
                                    {backgroundLog.loadingEarlier
                                        ? t('chat.toolPart.background.loadingEarlier')
                                        : t('chat.toolPart.background.loadEarlier')}
                                </Button>
                            ) : null}
                            {!backgroundLog.following ? (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="xs"
                                    onClick={backgroundLog.onFollowLatest}
                                >
                                    {t('chat.toolPart.background.jumpToLatest')}
                                </Button>
                            ) : null}
                            {backgroundLog.error ? (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="xs"
                                    onClick={backgroundLog.onRetry}
                                >
                                    {t('chat.toolPart.background.retry')}
                                </Button>
                            ) : null}
                            {backgroundLog.page && backgroundLog.page.totalLines > 0 && backgroundLog.page.truncated ? (
                                <span>
                                    {t('chat.toolPart.background.rangeSummary', {
                                        start: backgroundLog.page.startLine,
                                        end: backgroundLog.page.endLine,
                                        total: backgroundLog.page.totalLines,
                                    })}
                                </span>
                            ) : null}
                            {backgroundLog.atCardLimit ? (
                                <span>{t('chat.toolPart.background.cardLimitHint')}</span>
                            ) : null}
                            {backgroundLog.legacyTruncated ? (
                                <span>{t('chat.toolPart.background.previewLimited')}</span>
                            ) : null}
                            {backgroundLog.page?.issue ? (
                                <span>{formatBackgroundLogIssue(t, backgroundLog.page.issue, backgroundLog.page.retainedEndLine)}</span>
                            ) : null}
                            {backgroundLog.error ? (
                                <span>{t('chat.toolPart.background.readFailed')}</span>
                            ) : null}
                        </div>
                    ) : null}

                    {shouldRenderResult && (
                        <div>
                            {renderResultContent()}
                            {executeTruncation ? (
                                <div className="typography-meta mt-1 text-muted-foreground">
                                    {t('chat.toolPart.outputTruncated')}
                                    {executeTruncation.outputPath ? ` \u2014 ${executeTruncation.outputPath}` : ''}
                                </div>
                            ) : null}
                        </div>
                    )}

                    {state.status === 'error' && state.errorSource !== 'local' && 'error' in state && (
                        <div>
                            <div className="typography-meta font-medium text-muted-foreground mb-1">{t('chat.toolPart.error')}</div>
                            <div className="typography-meta p-2 rounded-xl" style={{
                                backgroundColor: 'var(--status-error-background)',
                                color: 'var(--status-error)',
                            }}>
                                {coerceToText(state.error)}
                            </div>
                        </div>
                    )}
                </>
            )}

            {Array.isArray(attachments) && attachments.length > 0 ? (
                <MessageFilesDisplay files={attachments} onShowPopup={onShowPopup} compact />
            ) : null}
        </div>
    );
});

ToolExpandedContent.displayName = 'ToolExpandedContent';
