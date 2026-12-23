import React from 'react';

import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  SettingsSection,
  SettingsFieldRow,
  SettingsStackedField,
  SettingsCheckboxRow,
  SettingsChipGroup,
  SETTINGS_OPTION_STACK_CLASS,
  SETTINGS_SELECT_ROW_TRIGGER_CLASS,
} from '@/components/sections/shared/SettingsSection';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import type { TerminalShellOption } from '@/lib/api/types';
import { parseVimMappings } from '@/lib/codemirror/vimMappings';
import { useDeviceInfo } from '@/lib/device';
import { useI18n } from '@/lib/i18n';
import { subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { isTerminalShell } from '@/lib/terminalShell';
import { railDockOf } from '@/lib/workspace/zones';
import { useUIStore } from '@/stores/useUIStore';
import { PiRuntimeTerminalFields } from './PiRuntimeTerminalFields';
import { MobileWorkspaceTabsSettings } from './MobileWorkspaceTabsSettings';

const FilesAndEditorSection: React.FC = () => {
  const { t } = useI18n();
  const fileEditorKeymap = useUIStore((state) => state.fileEditorKeymap);
  const setFileEditorKeymap = useUIStore((state) => state.setFileEditorKeymap);
  const fileEditorVimMappings = useUIStore((state) => state.fileEditorVimMappings);
  const setFileEditorVimMappings = useUIStore((state) => state.setFileEditorVimMappings);
  const autoSaveEnabled = useUIStore((state) => state.autoSaveEnabled);
  const setAutoSaveEnabled = useUIStore((state) => state.setAutoSaveEnabled);
  const invalidVimMappingLines = React.useMemo(
    () => parseVimMappings(fileEditorVimMappings).invalidLines,
    [fileEditorVimMappings],
  );

  return (
    <SettingsSection title={t('settings.layout.general.files.title')} contentClassName="space-y-4">
      <div>
        <SettingsFieldRow
          label={t('settings.pialo.visual.field.fileEditorKeymap')}
          settingsItem="appearance.file-editor-keymap"
        >
          <SettingsChipGroup
            value={fileEditorKeymap}
            onChange={setFileEditorKeymap}
            aria-label={t('settings.pialo.visual.field.fileEditorKeymap')}
            options={[
              { value: 'default', label: t('settings.pialo.visual.option.fileEditorKeymap.default') },
              { value: 'vim', label: t('settings.pialo.visual.option.fileEditorKeymap.vim') },
            ]}
          />
        </SettingsFieldRow>
        {fileEditorKeymap === 'vim' ? (
          <SettingsStackedField
            label={t('settings.pialo.visual.field.fileEditorVimMappings')}
            info={t('settings.pialo.visual.field.fileEditorVimMappingsInfo')}
            description={invalidVimMappingLines.length > 0
              ? t('settings.pialo.visual.field.fileEditorVimMappingsInvalid', { lines: invalidVimMappingLines.join(', ') })
              : undefined}
            descriptionPlacement="after"
            settingsItem="appearance.file-editor-vim-mappings"
            className="pt-1 pb-2"
          >
            <Textarea
              dir="ltr"
              value={fileEditorVimMappings}
              onChange={(event) => setFileEditorVimMappings(event.target.value)}
              placeholder="inoremap jk <Esc>"
              aria-label={t('settings.pialo.visual.field.fileEditorVimMappings')}
              rows={4}
              spellCheck={false}
              className="w-full font-mono typography-meta"
            />
          </SettingsStackedField>
        ) : null}
      </div>

      <div className={SETTINGS_OPTION_STACK_CLASS}>
        <SettingsCheckboxRow
          checked={autoSaveEnabled}
          onChange={setAutoSaveEnabled}
          label={t('settings.pialo.visual.field.autoSaveEnabled')}
          ariaLabel={t('settings.pialo.visual.field.autoSaveEnabledAria')}
          info={t('settings.pialo.visual.field.autoSaveEnabledInfo')}
          settingsItem="appearance.auto-save-enabled"
        />
      </div>
    </SettingsSection>
  );
};

const TerminalSection: React.FC = () => {
  const { t } = useI18n();
  const { isMobile } = useDeviceInfo();
  const { terminal } = useRuntimeAPIs();
  const terminalShell = useUIStore((state) => state.terminalShell);
  const setTerminalShell = useUIStore((state) => state.setTerminalShell);
  const terminalLoginShells = useUIStore((state) => state.terminalLoginShells);
  const setTerminalLoginShells = useUIStore((state) => state.setTerminalLoginShells);
  const terminalCloseOnExit = useUIStore((state) => state.terminalCloseOnExit);
  const setTerminalCloseOnExit = useUIStore((state) => state.setTerminalCloseOnExit);
  const terminalOpenOnProjectAction = useUIStore((state) => state.terminalOpenOnProjectAction);
  const setTerminalOpenOnProjectAction = useUIStore((state) => state.setTerminalOpenOnProjectAction);
  const [availableTerminalShells, setAvailableTerminalShells] = React.useState<TerminalShellOption[]>([]);
  const [terminalShellRuntimeEpoch, setTerminalShellRuntimeEpoch] = React.useState(0);

  React.useEffect(() => subscribeRuntimeEndpointChanged(() => {
    setAvailableTerminalShells([]);
    setTerminalShellRuntimeEpoch((epoch) => epoch + 1);
  }), []);

  React.useEffect(() => {
    let cancelled = false;
    if (!terminal.listShells) return;
    void terminal.listShells()
      .then((shells) => {
        if (!cancelled) setAvailableTerminalShells(shells);
      })
      .catch(() => {
        if (!cancelled) setAvailableTerminalShells([]);
      });
    return () => {
      cancelled = true;
    };
  }, [terminal, terminalShellRuntimeEpoch]);

  const terminalShellOptions = React.useMemo(() => {
    const explicitShells = availableTerminalShells.filter((shell) => shell.id !== 'auto');
    if (terminalShell === 'auto' || explicitShells.some((shell) => shell.id === terminalShell)) {
      return explicitShells;
    }
    return [{ id: terminalShell, name: terminalShell, supportsLogin: false }, ...explicitShells];
  }, [availableTerminalShells, terminalShell]);
  const terminalShellSupportsLogin = availableTerminalShells.find((shell) => shell.id === terminalShell)?.supportsLogin === true;
  const terminalLoginShellEnabled = terminalLoginShells.includes(terminalShell);
  const setTerminalLoginShellEnabled = (enabled: boolean) => {
    setTerminalLoginShells(enabled
      ? [...terminalLoginShells.filter((shell) => shell !== terminalShell), terminalShell]
      : terminalLoginShells.filter((shell) => shell !== terminalShell));
  };

  return (
    <SettingsSection title={t('settings.layout.general.terminal.title')} contentClassName="space-y-3">
      <SettingsFieldRow
        label={t('settings.pialo.visual.field.terminalShell')}
        info={t('settings.pialo.visual.field.terminalShellHint')}
        settingsItem="appearance.terminal-shell"
      >
        <Select value={terminalShell} onValueChange={(value) => { if (isTerminalShell(value)) setTerminalShell(value); }}>
          <SelectTrigger aria-label={t('settings.pialo.visual.field.terminalShellAria')} className={SETTINGS_SELECT_ROW_TRIGGER_CLASS}>
            <SelectValue>
              {terminalShell === 'auto'
                ? t('settings.pialo.visual.option.terminalShell.auto')
                : terminalShellOptions.find((shell) => shell.id === terminalShell)?.name ?? terminalShell}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{t('settings.pialo.visual.option.terminalShell.auto')}</SelectItem>
            {terminalShellOptions.map((shell) => (
              <SelectItem key={shell.id} value={shell.id}>{shell.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsFieldRow>
      <PiRuntimeTerminalFields />
      <div className={SETTINGS_OPTION_STACK_CLASS}>
        {terminalShellSupportsLogin ? (
          <SettingsCheckboxRow
            checked={terminalLoginShellEnabled}
            onChange={setTerminalLoginShellEnabled}
            label={t('settings.pialo.visual.field.terminalLoginShell')}
            ariaLabel={t('settings.pialo.visual.field.terminalLoginShell')}
            settingsItem="appearance.terminal-login-shell"
          />
        ) : null}
        <SettingsCheckboxRow
          checked={terminalCloseOnExit}
          onChange={setTerminalCloseOnExit}
          label={t('settings.pialo.visual.field.terminalCloseOnExit')}
          ariaLabel={t('settings.pialo.visual.field.terminalCloseOnExit')}
          info={t('settings.pialo.visual.field.terminalCloseOnExitInfo')}
          settingsItem="appearance.terminal-close-on-exit"
        />
        {!isMobile ? (
          <SettingsCheckboxRow
            checked={terminalOpenOnProjectAction}
            onChange={setTerminalOpenOnProjectAction}
            label={t('settings.pialo.visual.field.terminalOpenOnProjectAction')}
            ariaLabel={t('settings.pialo.visual.field.terminalOpenOnProjectAction')}
            info={t('settings.pialo.visual.field.terminalOpenOnProjectActionInfo')}
            settingsItem="appearance.terminal-open-on-project-action"
          />
        ) : null}
      </div>
    </SettingsSection>
  );
};

const PanelsAndLinksSection: React.FC = () => {
  const { t } = useI18n();
  const { isMobile } = useDeviceInfo();
  const sessionTabsEnabled = useUIStore((state) => state.sessionTabsEnabled);
  const setSessionTabsEnabled = useUIStore((state) => state.setSessionTabsEnabled);
  const panelRailPosition = useUIStore((state) => railDockOf(state.contextSurfaceZones));
  const setContextRailDock = useUIStore((state) => state.setContextRailDock);

  return (
    <SettingsSection title={t('settings.layout.general.panels.title')} contentClassName="space-y-4">
      {!isMobile ? (
        <>
          <SettingsFieldRow
            label={t('settings.pialo.visual.field.panelRailPosition')}
            settingsItem="appearance.panel-rail-position"
          >
            <SettingsChipGroup
              value={panelRailPosition}
              onChange={setContextRailDock}
              aria-label={t('settings.pialo.visual.field.panelRailPosition')}
              options={[
                { value: 'right', label: t('settings.pialo.visual.option.panelRailPosition.right') },
                { value: 'bottom', label: t('settings.pialo.visual.option.panelRailPosition.bottom') },
              ]}
            />
          </SettingsFieldRow>
          <div className={SETTINGS_OPTION_STACK_CLASS}>
            <SettingsCheckboxRow
              checked={sessionTabsEnabled}
              onChange={setSessionTabsEnabled}
              label={t('settings.pialo.visual.field.sessionTabs')}
              ariaLabel={t('settings.pialo.visual.field.sessionTabsAria')}
              info={t('settings.pialo.visual.field.sessionTabsInfo')}
              settingsItem="appearance.session-tabs"
            />
          </div>
        </>
      ) : null}
    </SettingsSection>
  );
};

export const GeneralInterfaceSettings: React.FC = () => {
  const { isMobile } = useDeviceInfo();
  return (
    <>
      <PanelsAndLinksSection />
      {isMobile ? <MobileWorkspaceTabsSettings /> : null}
    </>
  );
};

export const GeneralFilesAndTerminalSettings: React.FC = () => (
  <>
    <FilesAndEditorSection />
    <TerminalSection />
  </>
);
