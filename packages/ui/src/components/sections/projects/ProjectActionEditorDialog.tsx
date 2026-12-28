import React from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Icon } from '@/components/icon/Icon';
import {
  SettingsCheckboxRow,
  SettingsChip,
  SettingsChipGroup,
  SettingsChipTrack,
  SettingsStackedField,
  SETTINGS_HELPER_CLASS,
} from '@/components/sections/shared/SettingsSection';
import { useDesktopSshStore } from '@/stores/useDesktopSshStore';
import { isDesktopShell } from '@/lib/desktop';
import {
  buildProjectActionDesktopForwardOptions,
  PROJECT_ACTION_ICONS,
} from '@/lib/projectActions';
import type { PialoProjectAction, ProjectSetupSource } from '@/lib/pialoConfig';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { PROJECT_ACTION_PLATFORMS as PLATFORMS, projectActionIconName, type ProjectActionPlatform as Platform } from './projectSetupModel';

const NO_SSH_FORWARD = '__none__';

const createActionId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `action_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
};

export type ProjectActionEditorTarget = {
  action: PialoProjectAction | null;
  source: ProjectSetupSource;
};

export const ProjectActionEditorDialog: React.FC<{
  target: ProjectActionEditorTarget | null;
  canShare: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (action: PialoProjectAction, to: ProjectSetupSource) => Promise<boolean>;
  onDelete: () => Promise<boolean>;
}> = ({ target, canShare, onOpenChange, onSave, onDelete }) => {
  const { t } = useI18n();
  const isDesktopShellApp = React.useMemo(() => isDesktopShell(), []);
  const desktopSshInstances = useDesktopSshStore((state) => state.instances);
  const loadDesktopSsh = useDesktopSshStore((state) => state.load);
  const [draft, setDraft] = React.useState<PialoProjectAction>({ id: '', name: '', command: '' });
  const [source, setSource] = React.useState<ProjectSetupSource>('personal');
  const [advancedOpen, setAdvancedOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!target) return;
    setDraft(target.action ?? { id: createActionId(), name: '', command: '', icon: 'play' });
    setSource(target.source);
    setAdvancedOpen(
      target.source === 'shared'
      || target.action?.runIn === 'parent'
      || (target.action?.platforms?.length ?? 0) > 0,
    );
  }, [target]);

  React.useEffect(() => {
    if (!isDesktopShellApp || !target) return;
    void loadDesktopSsh().catch(() => undefined);
  }, [isDesktopShellApp, loadDesktopSsh, target]);

  const desktopForwardOptions = React.useMemo(
    () => (isDesktopShellApp ? buildProjectActionDesktopForwardOptions(desktopSshInstances) : []),
    [desktopSshInstances, isDesktopShellApp],
  );

  const update = (patch: Partial<PialoProjectAction>) => setDraft((current) => ({ ...current, ...patch }));
  const platforms = draft.platforms ?? [];
  const openUrl = draft.autoOpenUrl === true;
  const togglePlatform = (platform: Platform) => {
    const next = platforms.includes(platform) ? platforms.filter((entry) => entry !== platform) : [...platforms, platform];
    update({ platforms: next.length > 0 && next.length < PLATFORMS.length ? next : undefined });
  };

  const canSave = draft.name.trim().length > 0 && draft.command.trim().length > 0 && !busy && (source === 'personal' || canShare);
  const isNew = target?.action === null;

  const run = async (operation: () => Promise<boolean>) => {
    setBusy(true);
    try {
      if (await operation()) onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  const save = () => run(() => onSave({
    ...draft,
    name: draft.name.trim(),
    command: draft.command.trim(),
    openUrl: draft.autoOpenUrl ? draft.openUrl?.trim() || undefined : undefined,
    desktopOpenSshForward: draft.autoOpenUrl ? draft.desktopOpenSshForward : undefined,
  }, source));

  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{isNew ? t('settings.projects.actionEditor.titleNew') : t('settings.projects.actionEditor.titleEdit')}</DialogTitle>
        </DialogHeader>

        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="icon" className="shrink-0" aria-label={t('settings.projects.actions.field.selectIconAria')}>
                  <Icon name={projectActionIconName(draft.icon)} className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-[18.75rem] p-2">
                <div className="grid grid-cols-8 gap-1">
                  {PROJECT_ACTION_ICONS.map((entry) => {
                    const selected = (draft.icon || 'play') === entry.key;
                    return (
                      <button
                        key={entry.key}
                        type="button"
                        onClick={() => update({ icon: entry.key })}
                        aria-pressed={selected}
                        className={cn(
                          'inline-flex h-8 w-8 items-center justify-center rounded-md text-foreground hover:bg-[var(--interactive-hover)]',
                          selected && 'bg-interactive-selection text-interactive-selection-foreground',
                        )}
                        aria-label={t('settings.projects.actions.field.iconAria', { icon: entry.label })}
                      >
                        <Icon name={entry.Icon} className="h-4 w-4" />
                      </button>
                    );
                  })}
                </div>
              </DropdownMenuContent>
            </DropdownMenu>
            <Input
              value={draft.name}
              autoFocus={isNew}
              onChange={(event) => update({ name: event.target.value })}
              placeholder={t('settings.projects.actions.field.actionNamePlaceholder')}
              aria-label={t('settings.projects.actions.field.actionNamePlaceholder')}
              className="min-w-0 flex-1"
            />
          </div>

          <SettingsStackedField label={t('settings.projects.actions.field.command')} controlClassName="max-w-none">
            <Textarea
              dir="ltr"
              value={draft.command}
              onChange={(event) => update({ command: event.target.value })}
              placeholder={t('settings.projects.actions.field.commandPlaceholder')}
              aria-label={t('settings.projects.actions.field.command')}
              className="min-h-[108px] w-full font-mono typography-meta"
            />
          </SettingsStackedField>

          <div className="space-y-2">
            <SettingsCheckboxRow
              checked={openUrl}
              onChange={(checked) => update({ autoOpenUrl: checked ? true : undefined })}
              label={t('settings.projects.actionEditor.openUrl')}
              info={t('settings.projects.actions.field.overrideUrlTooltip')}
            />
            {openUrl ? (
              <div className="space-y-2 ps-6">
                <Input
                  value={draft.openUrl ?? ''}
                  onChange={(event) => update({ openUrl: event.target.value })}
                  placeholder={t('settings.projects.actions.field.overrideUrlPlaceholder')}
                  aria-label={t('settings.projects.actions.field.overrideUrlPlaceholder')}
                  className="w-full font-mono typography-meta"
                />
                <p className={SETTINGS_HELPER_CLASS}>{t('settings.projects.actions.field.overrideUrlVariables')}</p>
                {isDesktopShellApp && desktopForwardOptions.length > 0 ? (
                  <Select
                    value={draft.desktopOpenSshForward && desktopForwardOptions.some((entry) => entry.id === draft.desktopOpenSshForward) ? draft.desktopOpenSshForward : NO_SSH_FORWARD}
                    onValueChange={(value) => update({ desktopOpenSshForward: value === NO_SSH_FORWARD ? undefined : value })}
                  >
                    <SelectTrigger className="w-full" aria-label={t('settings.projects.actions.field.desktopSshForward')}>
                      <SelectValue>
                        {(value) => (desktopForwardOptions.find((entry) => entry.id === value)?.label ?? t('settings.projects.actions.field.useOutputManualUrl'))}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_SSH_FORWARD}>{t('settings.projects.actions.field.useOutputManualUrl')}</SelectItem>
                      {desktopForwardOptions.map((entry) => (
                        <SelectItem key={entry.id} value={entry.id}>{entry.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="space-y-3">
            <button
              type="button"
              aria-expanded={advancedOpen}
              onClick={() => setAdvancedOpen((open) => !open)}
              className="flex w-full items-center gap-2 py-1 text-start typography-ui-label font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)]"
            >
              <Icon
                name="arrow-right-s"
                className={cn('size-4 shrink-0 transition-transform', advancedOpen && 'rotate-90 rtl:-rotate-90')}
              />
              <span>{t('settings.projects.actions.advanced')}</span>
            </button>

            {advancedOpen ? (
              <div className="space-y-4 border-s border-[var(--interactive-border)] ps-4">
                <SettingsStackedField
                  label={t('settings.projects.actionEditor.savedIn')}
                  descriptionPlacement="after"
                  description={
                    !canShare && source === 'shared'
                      ? t('settings.projects.actionEditor.savedIn.teamUnavailable')
                      : source === 'shared'
                        ? t('settings.projects.actionEditor.savedIn.teamHint')
                        : t('settings.projects.actionEditor.savedIn.personalHint')
                  }
                >
                  <SettingsChipGroup<ProjectSetupSource>
                    value={source}
                    onChange={setSource}
                    aria-label={t('settings.projects.actionEditor.savedIn')}
                    options={[
                      { value: 'shared', label: t('settings.projects.scope.team'), disabled: !canShare && source !== 'shared' },
                      { value: 'personal', label: t('settings.projects.scope.personal') },
                    ]}
                  />
                </SettingsStackedField>

                <SettingsStackedField label={t('settings.projects.actions.runIn.label')} info={t('settings.projects.actions.runIn.info')}>
                  <SettingsChipGroup<'worktree' | 'parent'>
                    value={draft.runIn === 'parent' ? 'parent' : 'worktree'}
                    onChange={(value) => update({ runIn: value === 'parent' ? 'parent' : undefined })}
                    aria-label={t('settings.projects.actions.runIn.aria')}
                    options={[
                      { value: 'worktree', label: t('settings.projects.actions.runIn.worktree') },
                      { value: 'parent', label: t('settings.projects.actions.runIn.project') },
                    ]}
                  />
                </SettingsStackedField>

                <SettingsStackedField label={t('settings.projects.actionEditor.platforms')}>
                  <SettingsChipTrack aria-label={t('settings.projects.actionEditor.platforms')}>
                    <SettingsChip selected={platforms.length === 0} onClick={() => update({ platforms: undefined })}>
                      {t('settings.projects.actionEditor.platformsAll')}
                    </SettingsChip>
                    {PLATFORMS.map((platform) => (
                      <SettingsChip
                        key={platform.value}
                        selected={platforms.includes(platform.value)}
                        onClick={() => togglePlatform(platform.value)}
                      >
                        {platform.label}
                      </SettingsChip>
                    ))}
                  </SettingsChipTrack>
                </SettingsStackedField>
              </div>
            ) : null}
          </div>
        </div>

        <DialogFooter className="flex flex-wrap items-center justify-between gap-2">
          {!isNew ? (
            <Button type="button" size="sm" variant="ghost" className="text-[var(--status-error)]" disabled={busy} onClick={() => void run(onDelete)}>
              {target?.source === 'shared' ? t('settings.projects.actions.menu.deleteForEveryone') : t('settings.projects.actions.menu.delete')}
            </Button>
          ) : <span />}
          <div className="flex items-center justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => onOpenChange(false)}>{t('dialog.common.actions.cancel')}</Button>
            <Button type="button" size="sm" disabled={!canSave} onClick={() => void save()}>{t('settings.projects.actionEditor.save')}</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
