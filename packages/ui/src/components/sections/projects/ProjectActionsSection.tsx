import React from 'react';
import { toast } from '@/components/ui';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu';
import { SettingsCardPill, type SettingsCardAction } from '@/components/sections/shared/SettingsCards';
import { cn } from '@/lib/utils';
import { SettingsSection } from '@/components/sections/shared/SettingsSection';
import type { ProjectSetup } from '@/lib/pialoConfig';
import { useI18n } from '@/lib/i18n';
import { ProjectActionEditorDialog, type ProjectActionEditorTarget } from './ProjectActionEditorDialog';
import { ProjectTeamChip } from './ProjectSettingsBits';
import {
  PROJECT_ACTION_PLATFORMS,
  projectActionIconName,
  canWriteShared,
  deleteProjectAction,
  listProjectActions,
  saveProjectAction,
  setSharedActionHidden,
  type ProjectActionEntry,
} from './projectSetupModel';
import type { ProjectSetupState } from './useProjectSetup';

const ActionsGrid: React.FC<{ setup: ProjectSetup; setupState: ProjectSetupState }> = ({ setup, setupState }) => {
  const { t } = useI18n();
  const { write, reload } = setupState;
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const [editing, setEditing] = React.useState<{ target: ProjectActionEditorTarget; entry: ProjectActionEntry | null } | null>(null);
  const entries = listProjectActions(setup);
  const shareable = canWriteShared(setup);

  const settle = async (ok: boolean): Promise<boolean> => {
    if (!ok) toast.error(t('settings.projects.actions.toast.saveFailed'));
    await reload();
    return ok;
  };

  const remove = async (entry: ProjectActionEntry): Promise<boolean> => {
    const confirmed = await confirm({
      title: t('settings.projects.actions.confirmDelete.title', { name: entry.action.name }),
      message: t('settings.projects.actions.confirmDelete.message'),
      action: entry.source === 'shared'
        ? t('settings.projects.actions.menu.deleteForEveryone')
        : t('settings.projects.actions.menu.delete'),
      destructive: true,
    });
    if (!confirmed) return false;
    return settle(await deleteProjectAction(setup, write, entry));
  };

  const menuFor = (entry: ProjectActionEntry): SettingsCardAction[] => {
    if (entry.source === 'personal') {
      return [{ label: t('settings.projects.actions.menu.delete'), icon: 'delete-bin', destructive: true, onSelect: () => void remove(entry) }];
    }
    const items: SettingsCardAction[] = [{
      label: entry.hidden ? t('settings.projects.actions.menu.show') : t('settings.projects.shared.actions.hide'),
      icon: entry.hidden ? 'eye' : 'eye-off',
      onSelect: () => void setSharedActionHidden(setup, write, entry.action.id, !entry.hidden).then(settle),
    }];
    if (shareable) {
      items.push({ label: t('settings.projects.actions.menu.deleteForEveryone'), icon: 'delete-bin', destructive: true, onSelect: () => void remove(entry) });
    }
    return items;
  };

  return (
    <>
      <div className="max-w-[40rem] space-y-2">
        {entries.length > 0 ? (
          <ul className="space-y-2">
            {entries.map((entry) => {
              const platforms = entry.action.platforms ?? [];
              const menu = menuFor(entry);
              return (
                <ContextMenu key={`${entry.source}:${entry.action.id}`}>
                  <ContextMenuTrigger render={<li className="tr-tile tr-tile-hover flex items-center gap-2 rounded-lg pe-2 transition-colors" />}>
                    <button
                      type="button"
                      onClick={() => setEditing({ target: { action: entry.action, source: entry.source }, entry })}
                      className="flex min-w-0 flex-1 items-center gap-3 rounded-md py-2.5 ps-3.5 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)]"
                    >
                      <Icon name={projectActionIconName(entry.action.icon)} className="size-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1">
                        <span dir="auto" className={cn('tr-ui-start-align block truncate typography-ui-label font-medium', entry.hidden ? 'text-muted-foreground' : 'text-foreground')}>{entry.action.name}</span>
                        <span dir="ltr" className="tr-ui-start-align block truncate font-mono typography-micro text-muted-foreground" title={entry.action.command}>{entry.action.command}</span>
                      </span>
                      {platforms.length > 0 ? (
                        <span className="hidden shrink-0 typography-micro text-muted-foreground @xl:inline">
                          {platforms.map((value) => PROJECT_ACTION_PLATFORMS.find((platform) => platform.value === value)?.label ?? value).join(', ')}
                        </span>
                      ) : null}
                      {entry.hidden ? <SettingsCardPill tone="neutral">{t('settings.projects.actions.hiddenBadge')}</SettingsCardPill> : null}
                      {entry.source === 'shared' ? <ProjectTeamChip /> : null}
                    </button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-muted-foreground" aria-label={t('settings.projects.actions.menuAria')}>
                          <Icon name="more" className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-fit min-w-40">
                        {menu.map((item) => (
                          <DropdownMenuItem key={item.label} variant={item.destructive ? 'destructive' : 'default'} onClick={item.onSelect}>
                            {item.icon ? <Icon name={item.icon} className="size-4" /> : null}
                            {item.label}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </ContextMenuTrigger>
                  <ContextMenuContent className="w-fit min-w-40">
                    {menu.map((item) => (
                      <ContextMenuItem key={item.label} className={item.destructive ? 'text-destructive focus:text-destructive' : undefined} onClick={item.onSelect}>
                        {item.icon ? <Icon name={item.icon} className="size-4" /> : null}
                        {item.label}
                      </ContextMenuItem>
                    ))}
                  </ContextMenuContent>
                </ContextMenu>
              );
            })}
          </ul>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setEditing({ target: { action: null, source: 'personal' }, entry: null })}
        >
          <Icon name="add" className="size-3.5" />
          {t('settings.projects.actions.new')}
        </Button>
      </div>
      <ProjectActionEditorDialog
        target={editing?.target ?? null}
        canShare={shareable}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        onSave={async (action, to) => settle(await saveProjectAction(setup, write, action, editing?.entry?.source ?? null, to))}
        onDelete={async () => (editing?.entry ? remove(editing.entry) : false)}
      />
      {confirmDialog}
    </>
  );
};

export const ProjectActionsSection: React.FC<{
  setup: ProjectSetup;
  setupState: ProjectSetupState;
}> = ({ setup, setupState }) => {
  const { t } = useI18n();
  return (
    <SettingsSection
      title={t('settings.projects.actions.title')}
      info={t('settings.projects.actions.info')}
      settingsItem="projects.actions"
    >
      <ActionsGrid setup={setup} setupState={setupState} />
    </SettingsSection>
  );
};
