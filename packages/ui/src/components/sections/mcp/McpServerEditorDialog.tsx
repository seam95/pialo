import React from 'react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useI18n } from '@/lib/i18n';
import { McpServerForm, type McpServerSavePayload } from './McpServerForm';

interface McpServerEditorDialogProps {
  open: boolean;
  directory: string | null;
  onOpenChange: (open: boolean) => void;
  onSave: (input: McpServerSavePayload) => Promise<void>;
}

export const McpServerEditorDialog: React.FC<McpServerEditorDialogProps> = ({
  open,
  directory,
  onOpenChange,
  onSave,
}) => {
  const { t } = useI18n();
  const abortRef = React.useRef(false);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) abortRef.current = true;
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t('settings.mcp.workbench.editor.createTitle')}</DialogTitle>
          <DialogDescription>{t('settings.mcp.workbench.editor.description')}</DialogDescription>
        </DialogHeader>
        <McpServerForm
          mode="create"
          directory={directory}
          abortRef={abortRef}
          bodyClassName="max-h-[60vh] space-y-4 overflow-y-auto pe-1"
          footerClassName="flex flex-wrap items-center justify-end gap-2 pt-2"
          onCancel={() => onOpenChange(false)}
          onSaved={() => onOpenChange(false)}
          onSave={onSave}
        />
      </DialogContent>
    </Dialog>
  );
};
