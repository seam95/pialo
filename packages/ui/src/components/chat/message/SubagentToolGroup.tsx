import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { dispatchRowExpand } from '@/components/chat/lib/scroll/timelineScrollIntent';
import { useI18n } from '@/lib/i18n';
import type { ToolPart as ToolPartType } from '@/lib/pi/model';
import { cn } from '@/lib/utils';
import { SubagentStatusGlyph, type SubagentVisualState } from '../subagents/SubagentStatusGlyph';
import { BlockBody } from './parts/BlockLine';
import ToolPart from './parts/ToolPart';
import type { ToolPopupContent } from './types';

const ROW_TEXT_CLASS = '!text-[length:var(--text-meta)] !leading-5 tracking-normal';

export type SubagentToolGroupProps = {
  parts: readonly ToolPartType[];
  groupId: string;
  expandedTools: ReadonlySet<string>;
  onToggleTool: (toolId: string) => void;
  isMobile: boolean;
  alwaysShowActions: boolean;
  onShowPopup: (content: ToolPopupContent) => void;
};

const summarizeGroupState = (parts: readonly ToolPartType[]) => {
  let runningCount = 0;
  let failedCount = 0;
  let completedCount = 0;
  let queuedCount = 0;
  for (const part of parts) {
    const status = part.state.status;
    if (status === 'running') runningCount += 1;
    else if (status === 'pending') queuedCount += 1;
    else if (status === 'error') failedCount += 1;
    else if (status === 'completed') completedCount += 1;
  }
  const activeCount = runningCount + queuedCount;
  const visualState: SubagentVisualState = runningCount > 0
    ? 'running'
    : queuedCount > 0
      ? 'queued'
      : failedCount > 0
        ? 'failed'
        : completedCount === parts.length
          ? 'completed'
          : 'stopped';
  return { runningCount: activeCount, failedCount, visualState };
};

export const SubagentToolGroup: React.FC<SubagentToolGroupProps> = ({
  parts,
  groupId,
  expandedTools,
  onToggleTool,
  isMobile,
  alwaysShowActions,
  onShowPopup,
}) => {
  const { t } = useI18n();
  const { runningCount, failedCount, visualState } = summarizeGroupState(parts);
  const defaultExpanded = runningCount > 0 || failedCount > 0;
  const [userExpanded, setUserExpanded] = React.useState<boolean | null>(null);
  const expanded = userExpanded ?? defaultExpanded;
  const contentId = React.useId();
  const rowRef = React.useRef<HTMLDivElement>(null);

  const handleToggle = React.useCallback(() => {
    if (!expanded) dispatchRowExpand(rowRef.current);
    setUserExpanded(!expanded);
  }, [expanded]);

  const titleLabel = t('chat.toolPart.subagentGroup.title', { count: parts.length });
  const runningLabel = runningCount > 0
    ? t('chat.toolPart.subagentGroup.runningSuffix', { count: runningCount })
    : null;
  const failedLabel = failedCount > 0
    ? t('chat.toolPart.subagentGroup.failedSuffix', { count: failedCount })
    : null;

  return (
    <div
      ref={rowRef}
      data-subagent-tool-group={groupId}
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
        <span data-activity-row-icon="true" className="flex h-4 w-3.5 shrink-0 items-center justify-center">
          <SubagentStatusGlyph
            status={visualState}
            active={visualState === 'running'}
          />
        </span>
        <span
          className={cn('typography-meta min-w-0 truncate font-normal', ROW_TEXT_CLASS)}
          style={{ color: 'var(--tools-description)' }}
        >
          {titleLabel}
        </span>
        {runningLabel ? (
          <span className={cn('typography-meta shrink-0 whitespace-nowrap text-[var(--status-info-text)]', ROW_TEXT_CLASS)}>
            · {runningLabel}
          </span>
        ) : null}
        {failedLabel ? (
          <span className={cn('typography-meta shrink-0 whitespace-nowrap text-[var(--status-error-text)]', ROW_TEXT_CLASS)}>
            · {failedLabel}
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
              {parts.map((part) => (
                <ToolPart
                  key={part.id}
                  part={part}
                  isExpanded={expandedTools.has(part.id)}
                  onToggle={onToggleTool}
                  isMobile={isMobile}
                  alwaysShowActions={alwaysShowActions}
                  onShowPopup={onShowPopup}
                  animateTailText={false}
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
