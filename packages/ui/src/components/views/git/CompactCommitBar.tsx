import React from 'react';
import { Button } from '@/components/ui/button';
import { ButtonTooltip } from '@/components/ui/action-toolbar';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { CommitSection } from './CommitSection';
import type { CommitAction } from './useGitWorkspaceController';

interface CompactCommitBarProps {
  stagedCount: number;
  commitMessage: string;
  onCommitMessageChange: (value: string) => void;
  generatedHighlights: string[];
  onInsertHighlights: (highlights: string[]) => void;
  onGenerateMessage: () => void;
  isGeneratingMessage: boolean;
  onCommit: () => void;
  commitAction: CommitAction;
  hasPendingIndexMutation?: boolean;
  collapseNonce?: number;
}

export const CompactCommitBar: React.FC<CompactCommitBarProps> = ({
  stagedCount,
  commitMessage,
  onCommitMessageChange,
  generatedHighlights,
  onInsertHighlights,
  onGenerateMessage,
  isGeneratingMessage,
  onCommit,
  commitAction,
  hasPendingIndexMutation = false,
  collapseNonce = 0,
}) => {
  const { t } = useI18n();
  const [expanded, setExpanded] = React.useState(false);
  const lastCollapseNonceRef = React.useRef(collapseNonce);

  React.useEffect(() => {
    if (collapseNonce !== lastCollapseNonceRef.current) {
      lastCollapseNonceRef.current = collapseNonce;
      setExpanded(false);
    }
  }, [collapseNonce]);

  const forceExpanded = isGeneratingMessage || commitAction !== null;
  const isOpen = expanded || forceExpanded;
  const hasStagedFiles = stagedCount > 0;
  const generateDisabled = !hasStagedFiles || commitAction !== null || hasPendingIndexMutation;

  const triggerText = stagedCount === 0
    ? t('gitView.commit.compactTriggerEmpty')
    : stagedCount === 1
      ? t('gitView.commit.compactTriggerSingle', { count: stagedCount })
      : t('gitView.commit.compactTriggerPlural', { count: stagedCount });

  if (!isOpen) {
    return (
      <div className="shrink-0 border-t border-edge-muted bg-background px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setExpanded(true)}
            aria-expanded={false}
            aria-label={t('gitView.commit.expandAria')}
            className={cn(
              'tr-raised tr-field flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg bg-surface-elevated px-2.5 text-start typography-ui-label transition-colors',
              hasStagedFiles ? 'text-foreground' : 'text-muted-foreground',
              'hover:bg-interactive-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            )}
          >
            <Icon name="git-commit" className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">
              {commitMessage.trim() ? commitMessage.trim() : triggerText}
            </span>
            {hasStagedFiles ? (
              <span className="tr-tile-inset shrink-0 rounded-full px-1.5 py-0.5 typography-micro tabular-nums text-foreground">
                {stagedCount}
              </span>
            ) : null}
            <Icon name="arrow-up-s" className="size-4 shrink-0 text-muted-foreground" />
          </button>

          <ButtonTooltip
            sideOffset={8}
            label={!hasStagedFiles ? t('contextTooltips.git.stageFilesFirst') : t('gitView.commit.generateAria')}
            triggerTabIndex={!hasStagedFiles ? 0 : undefined}
          >
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="w-8 px-0 shrink-0"
              disabled={generateDisabled}
              onClick={() => {
                setExpanded(true);
                onGenerateMessage();
              }}
              aria-label={t('gitView.commit.generateAria')}
            >
              <Icon name="ai-generate-2" className="size-4" />
            </Button>
          </ButtonTooltip>
        </div>
      </div>
    );
  }

  return (
    <div className="shrink-0 border-t border-edge-muted bg-background px-3 pt-1 pb-1">
      <div className="relative">
        <div className="absolute end-0 top-1.5 z-10">
          <ButtonTooltip sideOffset={8} label={t('gitView.commit.collapseAria')}>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="h-6 w-6 px-0 text-muted-foreground hover:text-foreground"
              disabled={forceExpanded}
              onClick={() => setExpanded(false)}
              aria-label={t('gitView.commit.collapseAria')}
            >
              <Icon name="arrow-down-s" className="size-4" />
            </Button>
          </ButtonTooltip>
        </div>
        <div className="[&>section>div:first-child]:pe-7">
          <CommitSection
            stagedCount={stagedCount}
            commitMessage={commitMessage}
            onCommitMessageChange={onCommitMessageChange}
            generatedHighlights={generatedHighlights}
            onInsertHighlights={onInsertHighlights}
            onGenerateMessage={onGenerateMessage}
            isGeneratingMessage={isGeneratingMessage}
            onCommit={onCommit}
            commitAction={commitAction}
            hasPendingIndexMutation={hasPendingIndexMutation}
          />
        </div>
      </div>
    </div>
  );
};
