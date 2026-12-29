import React from 'react';
import type { SubagentStatus, TranscriptMessage } from '@pialo/contracts';

import { ChatTranscriptDirectoryContext } from '@/components/chat/chatColumnSession';
import { SimpleMarkdownRenderer } from '@/components/chat/MarkdownRenderer';
import { filterVisibleParts } from '@/components/chat/message/partUtils';
import AssistantTextPart from '@/components/chat/message/parts/AssistantTextPart';
import ReasoningPart from '@/components/chat/message/parts/ReasoningPart';
import ToolPart from '@/components/chat/message/parts/ToolPart';
import type { ToolPopupContent } from '@/components/chat/message/types';
import { Icon } from '@/components/icon/Icon';
import { lazyWithChunkRecovery } from '@/lib/chunkLoadRecovery';
import { useDeviceInfo } from '@/lib/device';
import { useI18n } from '@/lib/i18n';
import type { ProjectedRecord } from '@/lib/pi/projection';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/stores/useUIStore';

import {
  extractUserRecordText,
  projectSubagentTranscript,
  shellMessageToToolPart,
} from './piSubagentTranscriptModel';
import { visualizationRefOffsets } from '../message/visualizationRefOffsets';

const ToolOutputDialog = lazyWithChunkRecovery(() => import('@/components/chat/message/ToolOutputDialog'));

const EMPTY_POPUP: ToolPopupContent = {
  open: false,
  title: '',
  content: '',
};

const SubagentTaskBlock: React.FC<{
  text: string;
  defaultOpen: boolean;
}> = ({ text, defaultOpen }) => {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(defaultOpen);
  const preview = React.useMemo(() => text.replace(/\s+/g, ' ').trim(), [text]);

  return (
    <div className="tr-tile rounded-md px-2.5 py-1.5">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 text-start typography-meta text-muted-foreground transition-colors hover:text-foreground"
      >
        <Icon
          name="arrow-right-s"
          className={cn(
            'size-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none',
            open && 'rotate-90 rtl:-rotate-90',
          )}
        />
        <span className="shrink-0 font-medium">{t('subagents.panel.task')}</span>
        {!open && preview ? (
          <span dir="auto" className="min-w-0 flex-1 truncate text-muted-foreground">
            {preview}
          </span>
        ) : null}
      </button>
      <div
        className="tr-collapse"
        data-open={open ? 'true' : 'false'}
        aria-hidden={!open}
        inert={!open}
      >
        <div className="tr-collapse-inner">
          <div className="mt-1.5 ps-5">
            <SimpleMarkdownRenderer
              content={text}
              singleTilde={false}
              className="typography-markdown-body"
              enableFileReferences={false}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

const SubagentAssistantEntry: React.FC<{
  record: ProjectedRecord;
  sessionId: string;
  showReasoningTraces: boolean;
  isLive: boolean;
  expandedTools: ReadonlySet<string>;
  onToggleTool: (toolId: string) => void;
  onShowPopup: (content: ToolPopupContent) => void;
  isMobile: boolean;
  alwaysShowActions: boolean;
}> = ({
  record,
  sessionId,
  showReasoningTraces,
  isLive,
  expandedTools,
  onToggleTool,
  onShowPopup,
  isMobile,
  alwaysShowActions,
}) => {
  const visibleParts = React.useMemo(
    () => filterVisibleParts(record.parts, { includeReasoning: showReasoningTraces }),
    [record.parts, showReasoningTraces],
  );
  const errorMessage = record.info.role === 'assistant' ? record.info.error?.message : undefined;
  const streamPhase = isLive ? 'streaming' : 'completed';
  const refOffsets = React.useMemo(() => visualizationRefOffsets(record.parts), [record.parts]);

  if (visibleParts.length === 0 && !errorMessage) return null;

  const nodes: React.ReactNode[] = [];
  let index = 0;
  while (index < visibleParts.length) {
    const part = visibleParts[index];
    if (part.type === 'reasoning') {
      nodes.push(
        <ReasoningPart
          key={part.id || `${record.info.id}-reasoning-${index}`}
          part={part}
          messageId={record.info.id}
          streamPhase={streamPhase}
        />,
      );
      index += 1;
      continue;
    }
    if (part.type === 'tool') {
      const run: typeof part[] = [part];
      let nextIndex = index + 1;
      while (nextIndex < visibleParts.length && visibleParts[nextIndex].type === 'tool') {
        const candidate = visibleParts[nextIndex];
        if (candidate.type === 'tool') run.push(candidate);
        nextIndex += 1;
      }
      if (run.length > 1) {
        nodes.push(
          <div
            key={`${record.info.id}-tool-rail-${index}`}
            className="flex flex-col border-s border-edge-muted ps-2"
          >
            {run.map((toolPart, offset) => (
              <ToolPart
                key={toolPart.id || `${record.info.id}-tool-${index + offset}`}
                part={toolPart}
                isExpanded={expandedTools.has(toolPart.id)}
                onToggle={onToggleTool}
                isMobile={isMobile}
                alwaysShowActions={alwaysShowActions}
                onShowPopup={onShowPopup}
                animateTailText={false}
              />
            ))}
          </div>,
        );
      } else {
        nodes.push(
          <ToolPart
            key={part.id || `${record.info.id}-tool-${index}`}
            part={part}
            isExpanded={expandedTools.has(part.id)}
            onToggle={onToggleTool}
            isMobile={isMobile}
            alwaysShowActions={alwaysShowActions}
            onShowPopup={onShowPopup}
            animateTailText={false}
          />,
        );
      }
      index = nextIndex;
      continue;
    }
    if (part.type === 'text') {
      nodes.push(
        <AssistantTextPart
          key={part.id || `${record.info.id}-text-${index}`}
          part={part}
          sessionId={sessionId}
          entryId={record.info.entryID}
          messageId={record.info.id}
          streamPhase={streamPhase}
          onShowPopup={onShowPopup}
          vizRefOffset={refOffsets.get(part.id) ?? 0}
          readOnly
        />,
      );
    }
    index += 1;
  }

  return (
    <div className="flex flex-col">
      {nodes}
      {errorMessage ? (
        <p className="mt-1 typography-meta text-[var(--status-error)]">{errorMessage}</p>
      ) : null}
    </div>
  );
};

export interface PiSubagentTranscriptViewProps {
  messages: TranscriptMessage[] | null | undefined;
  childSessionId?: string;
  status?: SubagentStatus;
  directory?: string | null;
}

export const PiSubagentTranscriptView: React.FC<PiSubagentTranscriptViewProps> = ({
  messages,
  childSessionId = 'subagent',
  status,
  directory = null,
}) => {
  const { t } = useI18n();
  const { isMobile, isTablet } = useDeviceInfo();
  const showReasoningTraces = useUIStore((state) => state.showReasoningTraces);
  const [expandedTools, setExpandedTools] = React.useState<ReadonlySet<string>>(() => new Set());
  const [popupContent, setPopupContent] = React.useState<ToolPopupContent>(EMPTY_POPUP);
  const interruptedLabel = t('chat.toolPart.background.stoppedLabel');

  const records = React.useMemo(
    () => (messages ? projectSubagentTranscript(messages, childSessionId, status, interruptedLabel) : []),
    [childSessionId, interruptedLabel, messages, status],
  );

  const hasAssistantActivity = React.useMemo(
    () => records.some((record) => record.info.role === 'assistant' || record.info.role === 'shell'),
    [records],
  );

  const handleToggleTool = React.useCallback((toolId: string) => {
    setExpandedTools((current) => {
      const next = new Set(current);
      if (next.has(toolId)) next.delete(toolId);
      else next.add(toolId);
      return next;
    });
  }, []);

  const handleShowPopup = React.useCallback((content: ToolPopupContent) => {
    setPopupContent(content);
  }, []);

  const handlePopupOpenChange = React.useCallback((open: boolean) => {
    if (!open) setPopupContent(EMPTY_POPUP);
  }, []);

  if (messages === undefined) {
    return <p className="typography-meta text-muted-foreground">{t('common.loading')}</p>;
  }
  if (messages === null) {
    return <p className="typography-meta text-muted-foreground">{t('chat.container.sessionLoadError.title')}</p>;
  }
  if (records.length === 0) {
    return <p className="typography-meta text-muted-foreground">{t('chat.timeline.empty.session')}</p>;
  }

  const isRunning = status === 'running' || status === 'queued';

  return (
    <ChatTranscriptDirectoryContext.Provider value={directory}>
      <div className="flex flex-col gap-1">
        {records.map((record, index) => {
          const key = record.info.entryID ?? `${record.info.id}:${index}`;
          if (record.info.role === 'user') {
            const prompt = extractUserRecordText(record.parts);
            if (!prompt) return null;
            return (
              <SubagentTaskBlock
                key={key}
                text={prompt}
                defaultOpen={!hasAssistantActivity}
              />
            );
          }
          if (record.info.role === 'assistant') {
            return (
              <SubagentAssistantEntry
                key={key}
                record={record}
                sessionId={childSessionId}
                showReasoningTraces={showReasoningTraces}
                isLive={isRunning && index === records.length - 1}
                expandedTools={expandedTools}
                onToggleTool={handleToggleTool}
                onShowPopup={handleShowPopup}
                isMobile={isMobile}
                alwaysShowActions={isMobile || isTablet}
              />
            );
          }
          if (record.info.role === 'shell') {
            const shellTool = shellMessageToToolPart(record.info);
            return (
              <ToolPart
                key={key}
                part={shellTool}
                isExpanded={expandedTools.has(shellTool.id)}
                onToggle={handleToggleTool}
                isMobile={isMobile}
                alwaysShowActions={isMobile || isTablet}
                onShowPopup={handleShowPopup}
                animateTailText={false}
              />
            );
          }
          if (record.info.role === 'compaction') {
            if (!record.info.summary.trim()) return null;
            return (
              <div key={key} className="py-1">
                <SimpleMarkdownRenderer
                  content={record.info.summary}
                  singleTilde={false}
                  className="typography-markdown-body text-muted-foreground"
                  enableFileReferences={false}
                />
              </div>
            );
          }
          return null;
        })}
      </div>
      {popupContent.open ? (
        <React.Suspense fallback={null}>
          <ToolOutputDialog
            popup={popupContent}
            onOpenChange={handlePopupOpenChange}
            isMobile={isMobile}
          />
        </React.Suspense>
      ) : null}
    </ChatTranscriptDirectoryContext.Provider>
  );
};
