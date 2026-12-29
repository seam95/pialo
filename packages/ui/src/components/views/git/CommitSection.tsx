import React from 'react';
import { Button } from '@/components/ui/button';
import { CommitInput, COMMIT_INPUT_MIN_HEIGHT } from './CommitInput';
import { AIHighlightsBox } from './AIHighlightsBox';
import { ButtonTooltip } from '@/components/ui/action-toolbar';
import { useDeviceInfo } from '@/lib/device';
import { Icon } from "@/components/icon/Icon";
import { useI18n } from '@/lib/i18n';

type CommitAction = 'commit' | null;

interface CommitSectionProps {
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
}

export const CommitSection: React.FC<CommitSectionProps> = ({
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
}) => {
  const { t } = useI18n();
  const hasStagedFiles = stagedCount > 0;
  const canCommit = commitMessage.trim() && hasStagedFiles && commitAction === null && !hasPendingIndexMutation;
  const { isMobile, hasTouchInput } = useDeviceInfo();
  const [formFocused, setFormFocused] = React.useState(false);
  const blockedHintId = React.useId();
  const commitBlockedHint = !hasStagedFiles
    ? t('contextTooltips.git.stageFilesFirst')
    : !commitMessage.trim()
      ? t('contextTooltips.git.writeMessageFirst')
      : null;

  if (isMobile && !formFocused && !hasStagedFiles && !commitMessage.trim() && generatedHighlights.length === 0) {
    return (
      <section className="flex items-baseline gap-2">
        <h3 className="typography-ui-header font-semibold text-foreground">{t('gitView.commit.title')}</h3>
        <span className="min-w-0 truncate typography-meta text-muted-foreground">{t('gitView.commit.stageFilesHint')}</span>
      </section>
    );
  }

  const containerClassName = 'border-0 bg-transparent rounded-none';
  const headerClassName = 'px-0 pt-2 pb-1';
  const contentClassName = 'flex flex-col gap-3 px-0 pt-1 pb-3';

  return (
    <section
      className={containerClassName}
      onFocus={() => setFormFocused(true)}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFormFocused(false); }}
    >
      <div className={headerClassName}>
        <h3 className="typography-ui-header font-semibold text-foreground">{t('gitView.commit.title')}</h3>
      </div>

      <div className={contentClassName}>
        <AIHighlightsBox
          highlights={generatedHighlights}
          onInsert={onInsertHighlights}
        />

        <div className="@container/commit-actions flex items-end gap-2 min-w-0">
          <div className="min-w-0 flex-1">
            <CommitInput
              value={commitMessage}
              onChange={onCommitMessageChange}
              onSubmit={() => {
                if (canCommit && !isGeneratingMessage) onCommit();
              }}
              placeholder={t('gitView.commit.messagePlaceholder')}
              disabled={commitAction !== null}
              hasTouchInput={hasTouchInput}
              isMobile={isMobile}
              onGenerate={onGenerateMessage}
              isGenerating={isGeneratingMessage}
              generateDisabled={!hasStagedFiles || commitAction !== null || hasPendingIndexMutation}
              generateBlockedHint={!hasStagedFiles ? t('contextTooltips.git.stageFilesFirst') : null}
            />
          </div>

          <ButtonTooltip
            sideOffset={8}
            label={commitBlockedHint ?? t('contextTooltips.git.commit')}
            triggerTabIndex={commitBlockedHint ? 0 : undefined}
          >
            <Button
              size="sm"
              variant={canCommit && !isGeneratingMessage ? 'default' : 'outline'}
              onClick={() => onCommit()}
              disabled={!canCommit || isGeneratingMessage}
              className="commit-actions__btn whitespace-nowrap"
              style={{ minHeight: COMMIT_INPUT_MIN_HEIGHT }}
              aria-label={t('gitView.commit.commitAria')}
              aria-describedby={commitBlockedHint ? blockedHintId : undefined}
            >
              {commitAction === 'commit' ? (
                <>
                  <Icon name="loader-4" className="size-4 animate-spin" />
                  <span className="commit-actions__label">{t('gitView.commit.committing')}</span>
                </>
              ) : (
                <>
                  <Icon name="git-commit" className="size-4" />
                  <span className="commit-actions__label">{t('gitView.commit.commit')}</span>
                </>
              )}
            </Button>
          </ButtonTooltip>
        </div>
        {commitBlockedHint ? (
          <span id={blockedHintId} className="sr-only">{commitBlockedHint}</span>
        ) : null}
      </div>
    </section>
  );
};
