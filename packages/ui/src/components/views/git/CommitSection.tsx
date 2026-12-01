import React from 'react';
import { Button } from '@/components/ui/button';
import { CommitInput } from './CommitInput';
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
  onOpenGitmojiPicker: () => void;
}

export const CommitSection: React.FC<CommitSectionProps> = ({
  stagedCount,
  commitMessage,
  onCommitMessageChange,
  generatedHighlights,
  onInsertHighlights,
  isGeneratingMessage,
  onCommit,
  commitAction,
  hasPendingIndexMutation = false,
  onOpenGitmojiPicker,
}) => {
  const { t } = useI18n();
  const hasStagedFiles = stagedCount > 0;
  const canCommit = commitMessage.trim() && hasStagedFiles && commitAction === null && !hasPendingIndexMutation;
  const { isMobile, hasTouchInput } = useDeviceInfo();
  const [formFocused, setFormFocused] = React.useState(false);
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
  const headerClassName = 'flex w-full items-baseline gap-2 px-0 pt-2 pb-1';
  const contentClassName = 'flex flex-col gap-3 px-0 pt-1 pb-3';

  return (
    <section
      className={containerClassName}
      onFocus={() => setFormFocused(true)}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFormFocused(false); }}
    >
      <div className={headerClassName}>
        <h3 className="typography-ui-header font-semibold text-foreground">{t('gitView.commit.title')}</h3>
        {!hasStagedFiles ? (
          <span className="min-w-0 truncate typography-meta text-muted-foreground">
            {t('gitView.commit.stageFilesHint')}
          </span>
        ) : null}
      </div>

      <div className={contentClassName}>
        <AIHighlightsBox
          highlights={generatedHighlights}
          onInsert={onInsertHighlights}
        />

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
        />

        <ButtonTooltip sideOffset={8} label={t('contextTooltips.git.addGitmoji')} className="w-fit">
          <Button
            variant="outline"
            size="sm"
            onClick={onOpenGitmojiPicker}
            className="w-fit"
            type="button"
          >
            <Icon name="emotion-happy" className="size-4" />
            {t('gitView.commit.addGitmoji')}
          </Button>
        </ButtonTooltip>

        <div className="@container/commit-actions flex items-center gap-2 min-w-0">
          <div className="flex-1" />

          <ButtonTooltip sideOffset={8} label={commitBlockedHint ?? t('contextTooltips.git.commit')}>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onCommit()}
              disabled={!canCommit || isGeneratingMessage}
              className="commit-actions__btn whitespace-nowrap"
              aria-label={t('gitView.commit.commitAria')}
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
      </div>
    </section>
  );
};
