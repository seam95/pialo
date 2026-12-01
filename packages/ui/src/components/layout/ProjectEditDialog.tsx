import React from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  ProjectAppearancePicker,
  ProjectIconPreview,
} from '@/components/sections/projects/ProjectSettingsHeader';
import { SettingsInlineLink } from '@/components/sections/shared/SettingsInlineLink';
import {
  useProjectIdentityForm,
  type ProjectIdentitySaveData,
} from '@/components/sections/projects/useProjectIdentityForm';
import type { ProjectEntry } from '@/lib/api/types';
import { useI18n } from '@/lib/i18n';
import { useUIStore } from '@/stores/useUIStore';

interface ProjectEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project: ProjectEntry | null;
  onSave: (data: ProjectIdentitySaveData) => void | Promise<void>;
}

const ProjectEditDialogBody: React.FC<{
  project: ProjectEntry;
  onOpenChange: (open: boolean) => void;
  onSave: (data: ProjectIdentitySaveData) => void | Promise<void>;
}> = ({ project, onOpenChange, onSave }) => {
  const { t } = useI18n();
  const form = useProjectIdentityForm(project);
  const [saving, setSaving] = React.useState(false);

  const handleSave = async () => {
    if (saving || !form.name.trim()) return;
    setSaving(true);
    try {
      const data = await form.prepareSaveData({ silent: true });
      if (!data) return;
      await onSave(data);
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  const handleOpenFullSettings = () => {
    useUIStore.getState().setSettingsProjectsSelectedId(project.id);
    onOpenChange(false);
    useUIStore.getState().openSettingsAt('projects');
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('projectEditDialog.title')}</DialogTitle>
      </DialogHeader>

      <input
        ref={form.fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/svg+xml,.png,.jpg,.jpeg,.svg"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0] ?? null;
          form.handleUploadIcon(file);
          event.currentTarget.value = '';
        }}
      />

      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center tr-tile-inset rounded-xl">
            <ProjectIconPreview form={form} className="h-6 w-6" />
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <Input
              value={form.name}
              autoFocus
              onChange={(event) => form.setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void handleSave();
                }
              }}
              placeholder={t('projectEditDialog.field.namePlaceholder')}
              aria-label={t('projectEditDialog.field.name')}
            />
            <p className="truncate typography-meta text-muted-foreground" title={project.path}>
              {project.path}
            </p>
          </div>
        </div>

        <ProjectAppearancePicker form={form} onUploadClick={() => form.fileInputRef.current?.click()} />
      </div>

      <DialogFooter className="sm:items-center sm:justify-between">
        <span className="typography-meta">
          <SettingsInlineLink onClick={handleOpenFullSettings}>
            {t('settings.projects.quickEdit.openFullSettings')}
          </SettingsInlineLink>
        </span>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" size="sm" variant="outline" onClick={() => onOpenChange(false)}>
            {t('dialog.common.actions.cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={saving || !form.name.trim() || form.isUploadingIcon || form.isRemovingCustomIcon}
            onClick={() => void handleSave()}
          >
            {t('projectEditDialog.actions.save')}
          </Button>
        </div>
      </DialogFooter>
    </>
  );
};

export const ProjectEditDialog: React.FC<ProjectEditDialogProps> = ({
  open,
  onOpenChange,
  project,
  onSave,
}) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-w-md">
      {open && project ? (
        <ProjectEditDialogBody
          key={project.id}
          project={project}
          onOpenChange={onOpenChange}
          onSave={onSave}
        />
      ) : null}
    </DialogContent>
  </Dialog>
);
