import React from 'react';

import { useEmojiPicker } from '@/components/emoji/useEmojiPicker';
import { Icon } from '@/components/icon/Icon';
import { useAutoGrowTextarea } from '@/hooks/useAutoGrowTextarea';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/stores/useUIStore';
import { useI18n } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { ButtonTooltip } from '@/components/ui/action-toolbar';

interface CommitInputProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  placeholder?: string;
  disabled?: boolean;
  hasTouchInput?: boolean;
  isMobile?: boolean;
  onGenerate?: () => void;
  isGenerating?: boolean;
  generateDisabled?: boolean;
  generateBlockedHint?: string | null;
}

export const COMMIT_INPUT_MIN_HEIGHT = 38;
const MAX_HEIGHT = 200;

export const CommitInput: React.FC<CommitInputProps> = ({
  value,
  onChange,
  onSubmit,
  placeholder,
  disabled = false,
  hasTouchInput = false,
  isMobile = false,
  onGenerate,
  isGenerating = false,
  generateDisabled = false,
  generateBlockedHint = null,
}) => {
  const { t } = useI18n();
  const generateHintId = React.useId();
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const emojiPicker = useEmojiPicker(textareaRef);
  const inputSpellcheckEnabled = useUIStore((state) => state.inputSpellcheckEnabled);

  useAutoGrowTextarea(textareaRef, value, {
    minHeight: COMMIT_INPUT_MIN_HEIGHT,
    maxHeight: MAX_HEIGHT,
  });

  return (
    <div className="relative min-w-0">
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
            e.preventDefault();
            onSubmit?.();
          }
        }}
        placeholder={placeholder ?? t('gitView.commit.messagePlaceholder')}
        rows={1}
        disabled={disabled}
        autoCorrect={hasTouchInput ? 'on' : 'off'}
        autoCapitalize={hasTouchInput ? 'sentences' : 'off'}
        spellCheck={isMobile || inputSpellcheckEnabled}
        className={cn(
          'tr-raised tr-field block w-full rounded-lg bg-surface-elevated px-3 py-2 typography-ui-label text-foreground placeholder:text-muted-foreground',
          'resize-none outline-none',
          onGenerate && 'pe-10',
          disabled && 'opacity-50'
        )}
        style={{ minHeight: COMMIT_INPUT_MIN_HEIGHT, maxHeight: MAX_HEIGHT }}
      />
      {onGenerate ? (
        <ButtonTooltip
          sideOffset={8}
          label={generateBlockedHint ?? t('gitView.commit.generateAria')}
          className="absolute end-1.5 bottom-1.5"
          triggerTabIndex={generateBlockedHint ? 0 : undefined}
        >
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6"
            onClick={isGenerating ? undefined : onGenerate}
            disabled={generateDisabled && !isGenerating}
            aria-label={t('gitView.commit.generateAria')}
            aria-busy={isGenerating || undefined}
            aria-describedby={generateBlockedHint ? generateHintId : undefined}
          >
            <Icon
              name={isGenerating ? 'loader-4' : 'ai-generate-2'}
              className={cn('size-4', isGenerating && 'animate-spin')}
            />
          </Button>
          {generateBlockedHint ? <span id={generateHintId} className="sr-only">{generateBlockedHint}</span> : null}
        </ButtonTooltip>
      ) : null}
      {emojiPicker}
    </div>
  );
};
