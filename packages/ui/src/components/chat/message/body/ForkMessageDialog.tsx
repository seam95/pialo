import React from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { SettingsInfoHint } from '@/components/sections/shared/SettingsInfoHint';
import { useI18n } from '@/lib/i18n';
import { customForkTitle } from './forkDialogTitle';

type ForkMessageDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialTitle: string;
  submitting?: boolean;
  onConfirm: (title: string | undefined) => Promise<void> | void;
};

export function ForkMessageDialog(props: ForkMessageDialogProps) {
  const { t } = useI18n();
  const { open, onOpenChange, initialTitle, submitting = false, onConfirm } = props;
  const titleInputId = React.useId();
  const [title, setTitle] = React.useState(initialTitle);
  const [titleEdited, setTitleEdited] = React.useState(false);
  const [previousOpen, setPreviousOpen] = React.useState(open);

  if (open !== previousOpen) {
    setPreviousOpen(open);
    if (open) {
      setTitle(initialTitle);
      setTitleEdited(false);
    }
  }

  const submit = React.useCallback(() => {
    if (submitting) return;
    void onConfirm(customForkTitle(title, titleEdited));
  }, [onConfirm, submitting, title, titleEdited]);

  const handleKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.key !== 'Enter') return;
    event.preventDefault();
    submit();
  }, [submit]);

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!submitting) onOpenChange(nextOpen); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <div className="flex items-center justify-center gap-1.5 sm:justify-start">
            <DialogTitle>{t('chat.messageBody.forkDialog.title')}</DialogTitle>
            <SettingsInfoHint>{t('chat.messageBody.forkDialog.description')}</SettingsInfoHint>
          </div>
          <DialogDescription className="sr-only">{t('chat.messageBody.forkDialog.description')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5">
          <label htmlFor={titleInputId} className="typography-ui-label font-medium text-foreground">
            {t('chat.messageBody.forkDialog.field.title')}
          </label>
          <Input
            id={titleInputId}
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              setTitleEdited(true);
            }}
            onKeyDown={handleKeyDown}
            placeholder={t('chat.messageBody.forkDialog.field.titlePlaceholder')}
            autoFocus
            disabled={submitting}
          />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            {t('chat.messageBody.forkDialog.actions.cancel')}
          </Button>
          <Button onClick={submit} disabled={submitting}>
            {submitting
              ? t('chat.messageBody.forkDialog.actions.confirming')
              : t('chat.messageBody.forkDialog.actions.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
