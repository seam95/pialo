import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { SettingsInfoHint } from '@/components/sections/shared/SettingsInfoHint';
import { useI18n } from '@/lib/i18n';

type RevertMessageDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  previewText: string;
  submitting?: boolean;
  onConfirm: () => Promise<void> | void;
};

export function RevertMessageDialog(props: RevertMessageDialogProps) {
  const { t } = useI18n();
  const { open, onOpenChange, previewText, submitting = false, onConfirm } = props;
  const trimmedPreview = previewText.trim();

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!submitting) onOpenChange(nextOpen); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <div className="flex items-center justify-center gap-1.5 sm:justify-start">
            <DialogTitle>{t('chat.messageBody.revertDialog.title')}</DialogTitle>
            <SettingsInfoHint>{t('chat.messageBody.revertDialog.description')}</SettingsInfoHint>
          </div>
          <DialogDescription className="sr-only">{t('chat.messageBody.revertDialog.description')}</DialogDescription>
        </DialogHeader>

        {trimmedPreview ? (
          <p className="line-clamp-2 rounded-md bg-muted/40 px-3 py-2 typography-meta text-muted-foreground" dir="auto">
            {trimmedPreview}
          </p>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            {t('chat.messageBody.revertDialog.actions.cancel')}
          </Button>
          <Button onClick={() => { if (!submitting) void onConfirm(); }} disabled={submitting}>
            {submitting
              ? t('chat.messageBody.revertDialog.actions.confirming')
              : t('chat.messageBody.revertDialog.actions.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
