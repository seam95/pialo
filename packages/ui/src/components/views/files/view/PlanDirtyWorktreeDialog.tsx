import React from 'react';
import type { PlanDirtyPolicy } from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useI18n } from '@/lib/i18n';

export interface PlanDirtyWorktreeDialogProps {
  open: boolean;
  dirtyFiles: readonly string[];
  totalDirtyFiles: number;
  submitting: boolean;
  onCancel: () => void;
  onSelect: (policy: PlanDirtyPolicy) => void;
}

export const PlanDirtyWorktreeDialog: React.FC<PlanDirtyWorktreeDialogProps> = ({
  open,
  dirtyFiles,
  totalDirtyFiles,
  submitting,
  onCancel,
  onSelect,
}) => {
  const { t } = useI18n();
  const remainingCount = Math.max(0, totalDirtyFiles - dirtyFiles.length);

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !submitting) onCancel();
      }}
    >
      <DialogContent className="max-w-lg" data-testid="plan-dirty-worktree-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Icon name="error-warning" className="size-4 shrink-0 text-[var(--status-warning-text)]" />
            <span>{t('files.plan.dirtyDialog.title')}</span>
          </DialogTitle>
          <DialogDescription>{t('files.plan.dirtyDialog.description')}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          {dirtyFiles.length > 0 ? (
            <div className="rounded-md border border-edge-muted bg-[var(--surface-muted)] p-2.5">
              <ul className="max-h-40 space-y-1 overflow-y-auto font-mono typography-meta text-foreground" dir="ltr">
                {dirtyFiles.map((filePath) => (
                  <li key={filePath} className="truncate">
                    {filePath}
                  </li>
                ))}
              </ul>
              {remainingCount > 0 ? (
                <p className="mt-1.5 typography-meta text-muted-foreground">
                  {t('files.plan.dirtyDialog.moreFiles', { count: remainingCount })}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="flex items-start gap-2 rounded-md border border-edge-muted bg-status-warning/10 px-3 py-2 typography-meta text-[var(--status-warning-text)]">
            <Icon name="alert" className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0 flex-1">{t('files.plan.dirtyDialog.carryAllWarning')}</span>
          </div>
        </div>

        <DialogFooter className="flex-wrap gap-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={submitting}
            onClick={onCancel}
            data-testid="plan-dirty-cancel"
          >
            {t('files.plan.dirtyDialog.cancel')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={() => onSelect('plan_only')}
            data-testid="plan-dirty-plan-only"
          >
            {t('files.plan.dirtyDialog.planOnly')}
          </Button>
          <Button
            variant="default"
            size="sm"
            disabled={submitting}
            onClick={() => onSelect('carry_all')}
            data-testid="plan-dirty-carry-all"
          >
            {t('files.plan.dirtyDialog.carryAll')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
