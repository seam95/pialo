import React from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui';
import { Icon } from '@/components/icon/Icon';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { SettingsCardPill } from '@/components/sections/shared/SettingsCards';
import { SettingsInfoHint } from '@/components/sections/shared/SettingsInfoHint';
import {
  SettingsCheckboxRow,
  SettingsSection,
  SETTINGS_HELPER_CLASS,
  SETTINGS_OPTION_STACK_CLASS,
} from '@/components/sections/shared/SettingsSection';
import { checkIsGitRepository } from '@/lib/gitApi';
import { saveWorktreeSetupWaitEnabled, updateProjectSetup, type ProjectRef, type ProjectSetup } from '@/lib/pialoConfig';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { ProjectTeamChip, ProjectSetupUnavailable } from './ProjectSettingsBits';
import {
  addSetupCommand,
  canWriteShared,
  editSetupCommand,
  listSetupCommands,
  moveSetupCommand,
  removeSetupCommand,
  type WorktreeCommandKind,
} from './projectSetupModel';
import type { ProjectSetupState } from './useProjectSetup';

const CommandInput: React.FC<{
  value: string;
  disabled?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
  ariaLabel: string;
  onCommit: (text: string) => void;
}> = ({ value, disabled, autoFocus, placeholder, ariaLabel, onCommit }) => {
  const [draft, setDraft] = React.useState(value);
  React.useEffect(() => setDraft(value), [value]);
  return (
    <Input
      value={draft}
      disabled={disabled}
      autoFocus={autoFocus}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft.trim() !== value) onCommit(draft);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') {
          setDraft(value);
          event.currentTarget.blur();
        }
      }}
      className="min-w-0 flex-1 font-mono text-xs"
    />
  );
};

const COMMAND_TEXT = {
  setup: {
    aria: 'settings.projects.worktrees.commandAria',
    placeholder: 'settings.pialo.worktrees.setup.commandPlaceholder',
    saveFailed: 'settings.pialo.worktrees.setup.toast.saveFailed',
  },
  teardown: {
    aria: 'settings.projects.worktrees.teardownCommandAria',
    placeholder: 'settings.pialo.worktrees.teardown.commandPlaceholder',
    saveFailed: 'settings.pialo.worktrees.teardown.toast.saveFailed',
  },
} as const;

const SetupCommands: React.FC<{ projectRef: ProjectRef; setup: ProjectSetup; setupState: ProjectSetupState; kind: WorktreeCommandKind }> = ({ projectRef, setup, setupState, kind }) => {
  const { t } = useI18n();
  const { write, reload } = setupState;
  const [adding, setAdding] = React.useState(false);
  const [wait, setWait] = React.useState(setup.setupWorktreeWait);
  React.useEffect(() => setWait(setup.setupWorktreeWait), [setup.setupWorktreeWait]);
  const entries = listSetupCommands(setup, kind);
  const shareable = canWriteShared(setup);
  const replaceMode = setup.personal.setupWorktreeMode === 'replace';
  const text = COMMAND_TEXT[kind];

  const settle = async (ok: boolean) => {
    if (!ok) toast.error(t(text.saveFailed));
    await reload();
  };

  return (
    <div className="space-y-4">
      {kind === 'setup' && setup.shared.status === 'invalid' ? (
        <p className="typography-meta text-[var(--status-warning)]">
          {t('settings.projects.shared.invalid', { path: setup.shared.path, reason: setup.shared.reason ?? '' })}
        </p>
      ) : null}
      {entries.length > 0 ? (
        <ol className="max-w-[40rem] space-y-1.5">
          {entries.map((entry, position) => {
            const editable = entry.source === 'personal' || shareable;
            return (
              <li key={`${entry.source}:${entry.index}:${entry.command}`} className={cn('flex items-center gap-2', entry.skipped && 'opacity-60')}>
                <span className="w-4 shrink-0 text-end typography-meta tabular-nums text-muted-foreground">{position + 1}</span>
                <CommandInput
                  value={entry.command}
                  disabled={!editable}
                  ariaLabel={t(text.aria, { position: position + 1 })}
                  onCommit={(command) => void editSetupCommand(setup, write, entry, command).then(settle)}
                />
                {entry.skipped ? (
                  <SettingsCardPill tone="neutral">{t('settings.projects.worktrees.skipped')}</SettingsCardPill>
                ) : entry.source === 'shared' ? (
                  <ProjectTeamChip />
                ) : null}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-muted-foreground" aria-label={t('settings.projects.worktrees.commandMenuAria')} disabled={!editable}>
                      <Icon name="more" className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-fit min-w-40">
                    {shareable ? (
                      <DropdownMenuItem onClick={() => void moveSetupCommand(setup, write, entry).then(settle)}>
                        {entry.source === 'shared' ? t('settings.projects.shared.actions.makePersonal') : t('settings.projects.shared.actions.share')}
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem variant="destructive" onClick={() => void removeSetupCommand(setup, write, entry).then(settle)}>
                      {entry.source === 'shared' ? t('settings.projects.worktrees.removeForEveryone') : t('settings.pialo.worktrees.setup.removeCommandAria')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            );
          })}
        </ol>
      ) : null}

      {adding ? (
        <div className="flex max-w-[40rem] items-center gap-2 ps-6">
          <CommandInput
            value=""
            autoFocus
            placeholder={t(text.placeholder)}
            ariaLabel={t('settings.pialo.worktrees.setup.addCommand')}
            onCommit={(command) => {
              setAdding(false);
              if (command.trim()) void addSetupCommand(setup, write, kind, command).then(settle);
            }}
          />
        </div>
      ) : (
        <Button type="button" variant="ghost" size="xs" className="!font-normal" onClick={() => setAdding(true)}>
          <Icon name="add" className="h-3.5 w-3.5" />
          {t('settings.pialo.worktrees.setup.addCommand')}
        </Button>
      )}

      {kind === 'setup' ? (
        <div className={SETTINGS_OPTION_STACK_CLASS}>
          {setup.shared.setupWorktree.length > 0 ? (
            <SettingsCheckboxRow
              settingsItem="projects.worktree.setup.replace"
              checked={replaceMode}
              onChange={(next) => void updateProjectSetup(projectRef, { setupWorktreeMode: next ? 'replace' : 'append' }).then(settle)}
              label={t('settings.projects.shared.replaceMode')}
            />
          ) : null}
          <SettingsCheckboxRow
            settingsItem="projects.worktree.setup.wait"
            checked={wait}
            onChange={(next) => {
              setWait(next);
              void saveWorktreeSetupWaitEnabled(projectRef, next).then(settle);
            }}
            label={t('settings.pialo.worktrees.setup.waitForCommands')}
          />
        </div>
      ) : null}
    </div>
  );
};

const CreateCommandDisclosure: React.FC<{ projectRef: ProjectRef; setup: ProjectSetup; setupState: ProjectSetupState }> = ({ projectRef, setup, setupState }) => {
  const { t } = useI18n();
  const value = setup.personal.createWorktreeCommand;
  const [open, setOpen] = React.useState(value.trim().length > 0);
  React.useEffect(() => {
    if (value.trim().length > 0) setOpen(true);
  }, [value]);

  return (
    <div data-settings-item="projects.worktree.create" className="max-w-[40rem] pt-6">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
          className="flex items-center gap-2 py-1 text-start typography-ui-label font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)]"
        >
          <Icon
            name="arrow-right-s"
            className={cn('size-4 shrink-0 transition-transform', open && 'rotate-90 rtl:-rotate-90')}
          />
          <span>{t('settings.projects.worktrees.createAdvanced')}</span>
        </button>
        <SettingsInfoHint>{t('settings.pialo.worktrees.create.info')}</SettingsInfoHint>
      </div>

      {open ? (
        <div className="mt-3 space-y-2 border-s border-[var(--interactive-border)] ps-4">
          <div className="flex items-center gap-2">
            <CommandInput
              value={value}
              placeholder={t('settings.pialo.worktrees.create.commandPlaceholder')}
              ariaLabel={t('settings.pialo.worktrees.create.commandAria')}
              onCommit={(command) => void updateProjectSetup(projectRef, { createWorktreeCommand: command.trim() }).then(async (ok) => {
                if (!ok) toast.error(t('settings.pialo.worktrees.create.toast.saveFailed'));
                await setupState.reload();
              })}
            />
          </div>
          <div className="space-y-0.5">
            <p className="typography-meta font-medium text-foreground">{t('settings.pialo.worktrees.create.emptyUsesGit')}</p>
            <p className={SETTINGS_HELPER_CLASS}>{t('settings.pialo.worktrees.create.syntax')}</p>
          </div>
        </div>
      ) : null}
    </div>
  );
};

export const ProjectWorktreesSection: React.FC<{
  projectRef: ProjectRef;
  setupState: ProjectSetupState;
  onOpenWorktrees?: () => void;
}> = ({ projectRef, setupState, onOpenWorktrees }) => {
  const { t } = useI18n();
  const [isGitRepo, setIsGitRepo] = React.useState<boolean | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    setIsGitRepo(null);
    checkIsGitRepository(projectRef.path)
      .then((result) => {
        if (!cancelled) setIsGitRepo(result);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [projectRef.path]);

  if (isGitRepo === false) {
    return null;
  }

  return (
    <>
      <SettingsSection
        title={t('settings.pialo.worktrees.setup.title')}
        settingsItem="projects.worktree"
        titleAccessory={(
          <SettingsInfoHint>
            {t('settings.pialo.worktrees.setup.tooltipPrefix')}
            {' '}
            <code className="rounded bg-sidebar-accent/50 px-1 font-mono text-xs">$ROOT_PROJECT_PATH</code>
            {' '}
            {t('settings.pialo.worktrees.setup.tooltipSuffix')}
          </SettingsInfoHint>
        )}
        headerAction={onOpenWorktrees ? (
          <Button type="button" variant="outline" size="sm" onClick={onOpenWorktrees}>
            {t('sessions.sidebar.project.actions.manageWorktrees')}
            <Icon name="arrow-right-s" className="h-4 w-4" />
          </Button>
        ) : undefined}
      >
        {setupState.load.state === 'ready'
          ? <SetupCommands projectRef={projectRef} setup={setupState.load.setup} setupState={setupState} kind="setup" />
          : <ProjectSetupUnavailable setupState={setupState} />}
      </SettingsSection>

      {setupState.load.state === 'ready' ? (
        <SettingsSection
          title={t('settings.pialo.worktrees.teardown.title')}
          settingsItem="projects.worktree.teardown"
          titleAccessory={(
            <SettingsInfoHint>
              {t('settings.pialo.worktrees.teardown.tooltipPrefix')}
              {' '}
              <code className="rounded bg-sidebar-accent/50 px-1 font-mono text-xs">$ROOT_PROJECT_PATH</code>
              {' '}
              {t('settings.pialo.worktrees.teardown.tooltipSuffix')}
            </SettingsInfoHint>
          )}
        >
          <SetupCommands projectRef={projectRef} setup={setupState.load.setup} setupState={setupState} kind="teardown" />
        </SettingsSection>
      ) : null}

      {setupState.load.state === 'ready' ? (
        <CreateCommandDisclosure key={projectRef.id} projectRef={projectRef} setup={setupState.load.setup} setupState={setupState} />
      ) : null}
    </>
  );
};
