import React from 'react';
import type { PackageUpdateEntry, WireToolDetail } from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import {
  CapabilityDetailBackButton,
  CapabilityDetailHeader,
} from '@/components/sections/shared/CapabilityDetail';
import { SettingsCardChip, SettingsCardPill } from '@/components/sections/shared/SettingsCards';
import {
  SETTINGS_HELPER_CLASS,
  SettingsChipGroup,
  SettingsFieldRow,
  SettingsSection,
} from '@/components/sections/shared/SettingsSection';
import { openGlobalCapabilitySettings } from '@/components/sections/shared/capabilityTrustNavigation';
import { useI18n } from '@/lib/i18n';
import type { IconName } from '@/components/icon/icons';
import { useUIStore } from '@/stores/useUIStore';
import { builtinPluginText, type BuiltinPluginDefinition } from './builtinPlugins';
import type { BuiltinPluginControl } from './builtinPluginControls';
import { PlanModeDirectoryField } from './PlanModeDirectoryField';
import {
  basenameOf,
  capabilitiesOf,
  resourceIdOf,
  type InstalledItem,
  type InstalledScope,
} from './installedPlugins';

interface PluginHeadProps {
  icon: IconName;
  title: string;
  chips?: React.ReactNode;
  pill?: React.ReactNode;
  description?: React.ReactNode;
  control: React.ReactNode;
  enableAria: string;
  checked: boolean;
  disabled: boolean;
  onToggle: (checked: boolean) => void;
}

const PluginHead: React.FC<PluginHeadProps> = ({
  icon,
  title,
  chips,
  pill,
  description,
  control,
  enableAria,
  checked,
  disabled,
  onToggle,
}) => (
  <CapabilityDetailHeader
    icon={icon}
    title={title}
    badges={(
      <>
        {chips}
        {pill}
      </>
    )}
    description={description}
    actions={(
      <>
        {control}
        <Switch
          size="sm"
          checked={checked}
          disabled={disabled}
          aria-label={enableAria}
          onCheckedChange={onToggle}
        />
      </>
    )}
  />
);

const CapabilityChips: React.FC<{ values: readonly string[] }> = ({ values }) => (
  <div dir="ltr" className="flex flex-wrap gap-1.5">
    {values.map((value) => (
      <code
        key={value}
        className="tr-tile-inset max-w-full truncate rounded-md px-1.5 py-0.5 font-mono typography-micro text-muted-foreground"
      >
        {value}
      </code>
    ))}
  </div>
);

interface PluginToolsSectionProps {
  tools: readonly string[];
  details: readonly WireToolDetail[];
}

const PluginToolsSection: React.FC<PluginToolsSectionProps> = ({ tools, details }) => {
  const { t } = useI18n();
  const [expanded, setExpanded] = React.useState(false);
  const descriptions = new Map(details.map((detail) => [detail.name, detail.description]));
  const hasDescriptions = tools.some((tool) => descriptions.has(tool));

  return (
    <SettingsSection
      title={t('settings.plugins.workbench.extensionTools', { count: tools.length })}
      headerAction={hasDescriptions ? (
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded
            ? t('settings.plugins.workbench.hideToolDetails')
            : t('settings.plugins.workbench.showToolDetails')}
          <Icon name={expanded ? 'arrow-up-s' : 'arrow-down-s'} className="size-3.5" />
        </Button>
      ) : null}
    >
      {expanded ? (
        <ul className="grid gap-3">
          {tools.map((tool) => {
            const description = descriptions.get(tool);
            return (
              <li key={tool} className="flex flex-col gap-1 @xl:flex-row @xl:items-baseline @xl:gap-5">
                <code
                  dir="ltr"
                  className="shrink-0 font-mono typography-micro text-foreground @xl:w-[8.5rem] @xl:truncate"
                >
                  {tool}
                </code>
                {description !== undefined ? (
                  <p className="min-w-0 typography-meta text-muted-foreground line-clamp-2" title={description}>
                    {description}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <CapabilityChips values={tools} />
      )}
    </SettingsSection>
  );
};

interface BuiltinPluginDetailProps {
  plugin: BuiltinPluginDefinition;
  control: BuiltinPluginControl;
  error: string | null;
  codeModeError: string | null;
  subsessionsOff: boolean;
  toolDetails: readonly WireToolDetail[];
  onBack: () => void;
}

export const BuiltinPluginDetail: React.FC<BuiltinPluginDetailProps> = ({
  plugin,
  control,
  error,
  codeModeError,
  subsessionsOff,
  toolDetails,
  onBack,
}) => {
  const { t } = useI18n();
  const text = builtinPluginText(plugin, t);
  const visualizeOfflineOnly = useUIStore((state) => state.visualizeOfflineOnly);
  const visualizeOfflineOnlyLocked = useUIStore((state) => state.visualizeOfflineOnlyLocked);
  const visualizeOfflineOnlyLockReason = useUIStore((state) => state.visualizeOfflineOnlyLockReason);
  const setVisualizeOfflineOnly = useUIStore((state) => state.setVisualizeOfflineOnly);
  const subsessionNewTaskPrompt = useUIStore((state) => state.subsessionNewTaskPrompt);
  const setSubsessionNewTaskPrompt = useUIStore((state) => state.setSubsessionNewTaskPrompt);
  const subsessionWaitsEnabled = useUIStore((state) => state.subsessionWaitsEnabled);
  const setSubsessionWaitsEnabled = useUIStore((state) => state.setSubsessionWaitsEnabled);
  const subsessionLeadEnabled = useUIStore((state) => state.subsessionLeadEnabled);
  const setSubsessionLeadEnabled = useUIStore((state) => state.setSubsessionLeadEnabled);
  const subsessionLeadWakeImmediately = useUIStore((state) => state.subsessionLeadWakeImmediately);
  const setSubsessionLeadWakeImmediately = useUIStore((state) => state.setSubsessionLeadWakeImmediately);
  const subsessionLeadModelApproval = useUIStore((state) => state.subsessionLeadModelApproval);
  const setSubsessionLeadModelApproval = useUIStore((state) => state.setSubsessionLeadModelApproval);
  const isSubsessions = plugin.kind === 'catalog' && plugin.catalogId === 'subsessions';
  const isSubagents = plugin.kind === 'catalog' && plugin.catalogId === 'subagents';
  const isVisualize = plugin.kind === 'instance' && plugin.instanceId === 'visualize';
  const isPlanMode = plugin.kind === 'instance' && plugin.instanceId === 'planMode';
  const offlineOnlyReason = visualizeOfflineOnlyLocked
    ? t(visualizeOfflineOnlyLockReason === 'env'
      ? 'settings.plugins.visualize.offlineOnly.lockedEnv'
      : 'settings.plugins.visualize.offlineOnly.locked')
    : control.checked
      ? null
      : t('settings.plugins.visualize.offlineOnly.needsPlugin');

  return (
    <div>
      <CapabilityDetailBackButton label={t('settings.page.plugins.title')} onBack={onBack} />
      <PluginHead
        icon={plugin.icon}
        title={text.title}
        chips={<SettingsCardChip>{text.originLabel}</SettingsCardChip>}
        pill={control.pill}
        description={text.description}
        control={control.retry}
        enableAria={text.enableAria}
        checked={control.checked}
        disabled={control.disabled}
        onToggle={control.toggle}
      />

      {error !== null ? (
        <p role="alert" className="mt-3 typography-meta break-all text-[var(--status-error)]">{error}</p>
      ) : null}

      {codeModeError !== null ? (
        <p role="alert" className="mt-3 typography-meta break-all text-[var(--status-error)]">{codeModeError}</p>
      ) : null}

      {isSubsessions ? (
        <SettingsSection title={t('settings.plugins.detail.settings')}>
          <SettingsFieldRow
            label={t('settings.plugins.subsessions.newTaskPrompt.title')}
            description={t('settings.plugins.subsessions.newTaskPrompt.description')}
            controlClassName="max-w-none"
          >
            <SettingsChipGroup
              value={subsessionNewTaskPrompt}
              aria-label={t('settings.plugins.subsessions.newTaskPrompt.title')}
              onChange={setSubsessionNewTaskPrompt}
              options={[
                { value: 'ask', label: t('settings.plugins.subsessions.newTaskPrompt.ask'), disabled: subsessionsOff },
                { value: 'here', label: t('settings.plugins.subsessions.newTaskPrompt.here'), disabled: subsessionsOff },
                { value: 'new_session', label: t('settings.plugins.subsessions.newTaskPrompt.newSession'), disabled: subsessionsOff },
              ]}
            />
          </SettingsFieldRow>
          <SettingsFieldRow
            label={t('settings.plugins.subsessions.waitsEnabled.title')}
            description={t('settings.plugins.subsessions.waitsEnabled.description')}
          >
            <Switch
              size="sm"
              checked={subsessionWaitsEnabled}
              disabled={subsessionsOff}
              aria-label={t('settings.plugins.subsessions.waitsEnabled.enableAria')}
              onCheckedChange={setSubsessionWaitsEnabled}
            />
          </SettingsFieldRow>
          <SettingsFieldRow
            label={t('settings.plugins.subsessions.leadEnabled.title')}
            description={t('settings.plugins.subsessions.leadEnabled.description')}
          >
            <Switch
              size="sm"
              checked={subsessionLeadEnabled}
              disabled={subsessionsOff}
              aria-label={t('settings.plugins.subsessions.leadEnabled.enableAria')}
              onCheckedChange={setSubsessionLeadEnabled}
            />
          </SettingsFieldRow>
          <SettingsFieldRow
            label={t('settings.plugins.subsessions.leadWakeImmediately.title')}
            description={t('settings.plugins.subsessions.leadWakeImmediately.description')}
          >
            <Switch
              size="sm"
              checked={subsessionLeadWakeImmediately}
              disabled={subsessionsOff || !subsessionLeadEnabled}
              aria-label={t('settings.plugins.subsessions.leadWakeImmediately.enableAria')}
              onCheckedChange={setSubsessionLeadWakeImmediately}
            />
          </SettingsFieldRow>
          <SettingsFieldRow
            label={t('settings.plugins.subsessions.leadModelApproval.title')}
            description={t('settings.plugins.subsessions.leadModelApproval.description')}
          >
            <Switch
              size="sm"
              checked={subsessionLeadModelApproval}
              disabled={subsessionsOff || !subsessionLeadEnabled}
              aria-label={t('settings.plugins.subsessions.leadModelApproval.enableAria')}
              onCheckedChange={setSubsessionLeadModelApproval}
            />
          </SettingsFieldRow>
        </SettingsSection>
      ) : null}

      {isSubagents ? (
        <SettingsSection title={t('settings.plugins.detail.settings')}>
          <Button variant="outline" size="sm" onClick={() => openGlobalCapabilitySettings('agents')}>
            {t('settings.plugins.subagents.manage')}
            <Icon name="arrow-right-s" className="size-3.5" />
          </Button>
        </SettingsSection>
      ) : null}

      {isVisualize ? (
        <SettingsSection title={t('settings.plugins.detail.settings')}>
          <SettingsFieldRow
            label={t('settings.plugins.visualize.offlineOnly.title')}
            description={offlineOnlyReason}
            settingsItem="plugins.visualize.offlineOnly"
          >
            <Switch
              size="sm"
              checked={visualizeOfflineOnly || visualizeOfflineOnlyLocked}
              disabled={visualizeOfflineOnlyLocked || !control.checked}
              aria-label={t('settings.plugins.visualize.offlineOnly.enableAria')}
              onCheckedChange={setVisualizeOfflineOnly}
            />
          </SettingsFieldRow>
        </SettingsSection>
      ) : null}

      {isPlanMode ? <PlanModeDirectoryField disabled={!control.checked} /> : null}

      {plugin.tools.length > 0 ? <PluginToolsSection tools={plugin.tools} details={toolDetails} /> : null}
    </div>
  );
};

interface InstalledPluginDetailProps {
  item: InstalledItem;
  update: PackageUpdateEntry | null;
  error: string | null;
  busy: boolean;
  onBack: () => void;
  onUpdate: (scope: InstalledScope, source: string) => Promise<void>;
  onRemove: (entry: Extract<InstalledItem, { kind: 'package' }>['entry']) => Promise<void>;
  onSetPackageEnabled: (source: string, enabled: boolean) => Promise<void>;
  onSetResourceEnabled: (id: string, enabled: boolean, scope: InstalledScope) => Promise<void>;
}

export const InstalledPluginDetail: React.FC<InstalledPluginDetailProps> = ({
  item,
  update,
  error,
  busy,
  onBack,
  onUpdate,
  onRemove,
  onSetPackageEnabled,
  onSetResourceEnabled,
}) => {
  const { t } = useI18n();
  const scopeLabel = (scope: InstalledScope): string => (
    scope === 'project' ? t('settings.capability.filter.project') : t('settings.capability.filter.user')
  );
  const capabilities = capabilitiesOf(item);
  const isPackage = item.kind === 'package';
  const title = isPackage ? item.entry.source : basenameOf(item.entry.path);
  const location = isPackage ? item.entry.installedPath : item.entry.path;
  const readOnly = !isPackage && item.entry.readOnly === true;
  const setEnabled = (checked: boolean): void => {
    if (isPackage) void onSetPackageEnabled(item.entry.source, checked);
    else void onSetResourceEnabled(resourceIdOf(item.entry), checked, item.scope);
  };
  const errors = isPackage
    ? item.extensions.filter((extension) => extension.error)
    : (item.entry.error ? [item.entry] : []);

  return (
    <div>
      <CapabilityDetailBackButton label={t('settings.page.plugins.title')} onBack={onBack} />
      <PluginHead
        icon={isPackage ? 'box-3' : 'file-code'}
        title={title}
        chips={(
          <>
            <SettingsCardChip>{scopeLabel(item.scope)}</SettingsCardChip>
            {isPackage ? null : <SettingsCardChip>{t('settings.plugins.chip.local')}</SettingsCardChip>}
            {update !== null ? (
              <SettingsCardPill tone="warning">{t('settings.plugins.workbench.updates.available')}</SettingsCardPill>
            ) : null}
          </>
        )}
        description={location ? <span dir="ltr" className="font-mono typography-micro">{location}</span> : null}
        control={null}
        enableAria={isPackage
          ? t('settings.plugins.workbench.enableAria', { source: item.entry.source })
          : t('settings.plugins.workbench.resourceEnabled', { id: resourceIdOf(item.entry) })}
        checked={item.enabled}
        disabled={busy || readOnly}
        onToggle={setEnabled}
      />

      {error !== null ? (
        <p role="alert" className="mt-3 typography-meta break-all text-[var(--status-error)]">{error}</p>
      ) : null}

      {errors.length > 0 ? (
        <div className="mt-3 space-y-1.5">
          {errors.map((extension) => (
            <div key={extension.path} className="rounded-lg bg-[var(--status-error)]/10 px-3.5 py-2.5">
              <p className="typography-ui-label font-medium text-foreground">
                {t('settings.plugins.workbench.extensionFailed')}
              </p>
              <p dir="ltr" className="typography-meta break-all text-muted-foreground">{extension.path}</p>
              <p className="typography-meta text-[var(--status-error)]">{extension.error}</p>
            </div>
          ))}
        </div>
      ) : null}

      {update !== null ? (
        <SettingsSection title={t('settings.plugins.workbench.updates.title')}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span dir="ltr" className="min-w-0 typography-ui-label break-all text-foreground">{update.displayName}</span>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void onUpdate(update.scope, update.source)}
            >
              {t('settings.plugins.workbench.updates.update')}
            </Button>
          </div>
        </SettingsSection>
      ) : null}

      {capabilities.tools.length > 0 ? (
        <PluginToolsSection tools={capabilities.tools} details={capabilities.toolDetails} />
      ) : null}

      {capabilities.commands.length > 0 ? (
        <SettingsSection title={t('settings.plugins.workbench.extensionCommands', { count: capabilities.commands.length })}>
          <CapabilityChips values={capabilities.commands} />
        </SettingsSection>
      ) : null}

      <SettingsSection title={t('settings.plugins.detail.source')}>
        <div className="space-y-1.5 typography-meta">
          <div className="flex gap-3">
            <span className="w-20 shrink-0 text-muted-foreground">{t('settings.plugins.workbench.scope')}</span>
            <span>{scopeLabel(item.scope)}</span>
          </div>
          <div className="flex gap-3">
            <span className="w-20 shrink-0 text-muted-foreground">{t('settings.plugins.workbench.source')}</span>
            <span dir="ltr" className="min-w-0 break-all font-mono typography-micro">
              {isPackage ? item.entry.source : item.entry.path}
            </span>
          </div>
        </div>
      </SettingsSection>

      {isPackage ? (
        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-edge-muted pt-4">
          <p className={`${SETTINGS_HELPER_CLASS} max-w-[46ch]`}>{t('settings.plugins.workbench.removeMessage')}</p>
          <Button size="sm" variant="destructive" disabled={busy} onClick={() => void onRemove(item.entry)}>
            {t('settings.plugins.workbench.remove')}
          </Button>
        </div>
      ) : null}
    </div>
  );
};
