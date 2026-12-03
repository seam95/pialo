import React from 'react';
import type {
  ContextBreakdownMcpTool,
  ContextBreakdownMemoryFile,
  ContextBreakdownSkill,
} from '@pialo/contracts';

import { useMobileAppActions } from '@/apps/mobileAppContext';
import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { useI18n } from '@/lib/i18n';
import { normalizePath } from '@/lib/pathNormalization';
import { getDirectoryForFilePath } from '@/lib/path-utils';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/stores/useUIStore';
import type { SkillCatalogEntry } from '@/stores/piCatalog';
import { formatContextTokens } from './contextUsage';
import {
  resolveLoadedSkillTarget,
  type LoadedSkill,
  type LoadedSkillSource,
} from './loadedSkills';
import { useLeaveWorkStatus } from './leaveWorkStatus';
import {
  SESSION_MCP_TOOLS_GROUP_ID,
  SESSION_MEMORY_FILES_GROUP_ID,
  SESSION_SKILLS_GROUP_ID,
} from './sessionContextGroups';
import { WorkStatusTouchContext } from './touchContext';
import { WorkStatusRow, WorkStatusValue } from './WorkStatusPrimitives';

const SOURCE_LABEL_KEYS = {
  read: 'chat.workStatus.loadedSkills.sourceRead',
  command: 'chat.workStatus.loadedSkills.sourceCommand',
  tool: 'chat.workStatus.loadedSkills.sourceTool',
  attached: 'chat.workStatus.loadedSkills.sourceAttached',
} satisfies Record<
  LoadedSkillSource,
  | 'chat.workStatus.loadedSkills.sourceRead'
  | 'chat.workStatus.loadedSkills.sourceCommand'
  | 'chat.workStatus.loadedSkills.sourceTool'
  | 'chat.workStatus.loadedSkills.sourceAttached'
>;

const EXPOSURE_LABEL_KEYS = {
  direct: 'chat.workStatus.context.exposureDirect',
  codemode: 'chat.workStatus.context.exposureCodemode',
  deferred: 'chat.workStatus.context.exposureDeferred',
  'model-only': 'chat.workStatus.context.exposureDirect',
} as const;

const formatDisplayPath = (filePath: string, directory: string | null): string => {
  const normalizedFile = normalizePath(filePath) ?? filePath;
  const normalizedDir = normalizePath(directory);
  if (normalizedDir && normalizedFile.startsWith(`${normalizedDir}/`)) {
    return normalizedFile.slice(normalizedDir.length + 1);
  }
  return normalizedFile;
};

const GroupRow: React.FC<{
  icon: IconName;
  label: string;
  count: number | null;
  expandable: boolean;
  expanded: boolean;
  onToggle: () => void;
  tooltip?: React.ReactNode;
}> = ({ icon, label, count, expandable, expanded, onToggle, tooltip }) => {
  const touch = React.useContext(WorkStatusTouchContext);
  const leading = !touch && expandable ? (
    <span className="relative inline-flex size-[13px] shrink-0 items-center justify-center">
      <span
        className={cn(
          'inline-flex transition-opacity',
          expanded ? 'opacity-0' : 'group-hover/row:opacity-0 group-has-[:focus-visible]/row:opacity-0',
        )}
      >
        <Icon name={icon} className="size-[13px] shrink-0 text-muted-foreground" />
      </span>
      <Icon
        name={expanded ? 'arrow-down-s' : 'arrow-right-s'}
        className={cn(
          'absolute inset-0 size-[13px] text-muted-foreground transition-opacity rtl:-scale-x-100',
          expanded ? 'opacity-100' : 'opacity-0 group-hover/row:opacity-100 group-has-[:focus-visible]/row:opacity-100',
        )}
      />
    </span>
  ) : undefined;

  return (
    <WorkStatusRow
      icon={leading ? undefined : icon}
      leading={leading}
      label={label}
      className={!touch && expandable ? 'group/row' : undefined}
      value={count !== null ? (
        <span className="flex items-center gap-1.5">
          <WorkStatusValue tone={count === 0 ? 'muted' : 'default'}>{count}</WorkStatusValue>
          {touch && expandable ? (
            <Icon name={expanded ? 'arrow-down-s' : 'arrow-right-s'} className="size-3 shrink-0 text-muted-foreground rtl:-scale-x-100" />
          ) : null}
        </span>
      ) : null}
      onClick={expandable ? onToggle : undefined}
      expanded={expandable ? expanded : undefined}
      tooltip={tooltip}
    />
  );
};

export const MemoryFilesGroup: React.FC<{
  directory: string | null;
  files: readonly ContextBreakdownMemoryFile[];
  anchorRef?: React.Ref<HTMLDivElement>;
}> = ({ directory, files, anchorRef }) => {
  const { t } = useI18n();
  const touch = React.useContext(WorkStatusTouchContext);
  const openContextFile = useUIStore((state) => state.openContextFile);
  const storedExpanded = useUIStore((state) => state.workStatusExpandedSections[SESSION_MEMORY_FILES_GROUP_ID]);
  const setSectionExpanded = useUIStore((state) => state.setWorkStatusSectionExpanded);
  const mobileActions = useMobileAppActions();
  const leaveWorkStatus = useLeaveWorkStatus();

  const openFile = React.useCallback((filePath: string) => {
    const derived = getDirectoryForFilePath('', filePath);
    const owner = directory ?? (derived || '/');
    openContextFile(owner, filePath);
    if (mobileActions) {
      mobileActions.openFiles();
      return;
    }
    leaveWorkStatus?.();
  }, [directory, leaveWorkStatus, mobileActions, openContextFile]);

  if (files.length === 0) return null;

  const expanded = storedExpanded ?? false;

  return (
    <div ref={anchorRef} data-session-group="memory-files">
      <GroupRow
        icon="file-text"
        label={t('chat.workStatus.context.category.memoryFiles')}
        count={files.length}
        expandable
        expanded={expanded}
        onToggle={() => setSectionExpanded(SESSION_MEMORY_FILES_GROUP_ID, !expanded)}
      />
      {expanded ? (
        <ScrollableOverlay outerClassName={touch ? 'max-h-[22rem]' : 'max-h-[13rem]'} disableHorizontal>
          {files.map((file) => {
            const displayPath = formatDisplayPath(file.path, directory);
            const scopeLabel = file.scope === 'global'
              ? t('chat.workStatus.context.scopeGlobal')
              : t('chat.workStatus.context.scopeProject');
            const tooltip = (
              <div className="space-y-0.5">
                <div dir="ltr" className="font-mono text-[0.6875rem] leading-4 text-foreground break-all">
                  {file.path}
                </div>
                <div className="text-muted-foreground">
                  {`${scopeLabel} · ${formatContextTokens(file.tokens)}`}
                </div>
              </div>
            );
            return (
              <WorkStatusRow
                key={`${file.scope}:${file.path}`}
                icon="file-text"
                label={displayPath}
                labelDir="ltr"
                value={<WorkStatusValue tone="muted">{formatContextTokens(file.tokens)}</WorkStatusValue>}
                className="ms-5"
                onClick={() => openFile(file.path)}
                ariaLabel={t('chat.workStatus.context.openMemoryFile', { path: displayPath })}
                tooltip={tooltip}
              />
            );
          })}
        </ScrollableOverlay>
      ) : null}
    </div>
  );
};

const matchSkillTokens = (
  skill: LoadedSkill,
  targetPath: string | null,
  breakdownSkills: readonly ContextBreakdownSkill[],
): number | null => {
  const normalizedTarget = targetPath ? normalizePath(targetPath) : null;
  for (const entry of breakdownSkills) {
    if (entry.tokens <= 0) continue;
    if (normalizedTarget && normalizePath(entry.path) === normalizedTarget) {
      return entry.tokens;
    }
    if (entry.name === skill.name) {
      return entry.tokens;
    }
  }
  return null;
};

export const SkillsGroup: React.FC<{
  directory: string | null;
  installed: readonly SkillCatalogEntry[];
  loaded: readonly LoadedSkill[];
  breakdownSkills: readonly ContextBreakdownSkill[];
  count: number | null;
  availableCount: number | null;
}> = ({ directory, installed, loaded, breakdownSkills, count, availableCount }) => {
  const { t } = useI18n();
  const touch = React.useContext(WorkStatusTouchContext);
  const openContextFile = useUIStore((state) => state.openContextFile);
  const openSettingsAt = useUIStore((state) => state.openSettingsAt);
  const storedExpanded = useUIStore((state) => state.workStatusExpandedSections[SESSION_SKILLS_GROUP_ID]);
  const setSectionExpanded = useUIStore((state) => state.setWorkStatusSectionExpanded);
  const mobileActions = useMobileAppActions();
  const leaveWorkStatus = useLeaveWorkStatus();

  const installedTargets = React.useMemo(
    () => installed.map((skill) => ({ id: skill.name, name: skill.name, path: skill.path })),
    [installed],
  );

  const open = React.useCallback((skill: LoadedSkill) => {
    const target = resolveLoadedSkillTarget(skill, installedTargets);
    if (target.kind === 'file') {
      const derived = getDirectoryForFilePath('', target.path);
      const owner = directory ?? (derived || '/');
      openContextFile(owner, target.path);
      if (mobileActions) {
        mobileActions.openFiles();
        return;
      }
      leaveWorkStatus?.();
      return;
    }
    leaveWorkStatus?.();
    openSettingsAt('skills.installed', 'skills.list');
  }, [directory, installedTargets, leaveWorkStatus, mobileActions, openContextFile, openSettingsAt]);

  if (count === null && loaded.length === 0) return null;

  const expandable = loaded.length > 0;
  const expanded = storedExpanded ?? true;
  const groupTooltip = availableCount !== null
    ? t(loaded.length === 1 ? 'chat.workStatus.loadedSkills.summaryWithAvailableSingle' : 'chat.workStatus.loadedSkills.summaryWithAvailablePlural', {
        loaded: loaded.length,
        available: availableCount,
      })
    : t(loaded.length === 1 ? 'chat.workStatus.loadedSkills.summarySingle' : 'chat.workStatus.loadedSkills.summaryPlural', {
        count: loaded.length,
      });

  return (
    <div data-session-group="skills">
      <GroupRow
        icon="book-open"
        label={t('chat.workStatus.breakdown.skills')}
        count={count}
        expandable={expandable}
        expanded={expanded}
        onToggle={() => setSectionExpanded(SESSION_SKILLS_GROUP_ID, !expanded)}
        tooltip={groupTooltip}
      />
      {expandable && expanded ? (
        <ScrollableOverlay outerClassName={touch ? 'max-h-[22rem]' : 'max-h-[13rem]'} disableHorizontal>
          {loaded.map((skill) => {
            const target = resolveLoadedSkillTarget(skill, installedTargets);
            const matchedTokens = matchSkillTokens(
              skill,
              target.kind === 'file' ? target.path : null,
              breakdownSkills,
            );
            const sourceLabel = skill.source ? t(SOURCE_LABEL_KEYS[skill.source]) : null;
            const metaLine = [sourceLabel, skill.description].filter(Boolean).join(' · ');
            const tooltip = (
              <div className="space-y-0.5">
                <div dir="auto" className="font-medium text-foreground">{skill.name}</div>
                {target.kind === 'file' ? (
                  <div dir="ltr" className="font-mono text-[0.6875rem] leading-4 text-muted-foreground break-all">
                    {formatDisplayPath(target.path, directory)}
                  </div>
                ) : null}
                {metaLine ? (
                  <div dir="auto" className="text-muted-foreground">{metaLine}</div>
                ) : null}
              </div>
            );
            return (
              <WorkStatusRow
                key={skill.id}
                icon="book-open"
                label={skill.name}
                labelDir="auto"
                value={matchedTokens !== null ? (
                  <WorkStatusValue tone="muted">{formatContextTokens(matchedTokens)}</WorkStatusValue>
                ) : undefined}
                className="ms-5"
                onClick={() => open(skill)}
                ariaLabel={t('chat.workStatus.loadedSkills.open', { name: skill.name })}
                tooltip={tooltip}
              />
            );
          })}
        </ScrollableOverlay>
      ) : null}
    </div>
  );
};

export const McpToolsGroup: React.FC<{
  tools: readonly ContextBreakdownMcpTool[];
}> = ({ tools }) => {
  const { t } = useI18n();
  const touch = React.useContext(WorkStatusTouchContext);
  const openSettingsAt = useUIStore((state) => state.openSettingsAt);
  const storedExpanded = useUIStore((state) => state.workStatusExpandedSections[SESSION_MCP_TOOLS_GROUP_ID]);
  const setSectionExpanded = useUIStore((state) => state.setWorkStatusSectionExpanded);
  const leaveWorkStatus = useLeaveWorkStatus();
  const deferredTools = React.useDeferredValue(tools);

  const sortedTools = React.useMemo(
    () => [...deferredTools].sort((left, right) => {
      if (left.loaded !== right.loaded) return left.loaded ? -1 : 1;
      if (left.tokens !== right.tokens) return right.tokens - left.tokens;
      return left.name.localeCompare(right.name);
    }),
    [deferredTools],
  );

  const openMcp = React.useCallback(() => {
    leaveWorkStatus?.();
    openSettingsAt('mcp');
  }, [leaveWorkStatus, openSettingsAt]);

  if (tools.length === 0) return null;

  const expanded = storedExpanded ?? false;

  return (
    <div data-session-group="mcp-tools">
      <GroupRow
        icon="tools"
        label={t('chat.workStatus.context.category.mcpTools')}
        count={tools.length}
        expandable
        expanded={expanded}
        onToggle={() => setSectionExpanded(SESSION_MCP_TOOLS_GROUP_ID, !expanded)}
      />
      {expanded ? (
        <ScrollableOverlay outerClassName={touch ? 'max-h-[22rem]' : 'max-h-[13rem]'} disableHorizontal>
          {sortedTools.map((tool) => {
            const exposureLabel = t(EXPOSURE_LABEL_KEYS[tool.exposure]);
            const tooltip = (
              <div className="space-y-0.5">
                <div dir="ltr" className="font-mono text-[0.6875rem] leading-4 text-foreground break-all">
                  {tool.name}
                </div>
                <div className="text-muted-foreground">
                  {`${tool.serverName} · ${exposureLabel} · ${formatContextTokens(tool.tokens)}`}
                </div>
              </div>
            );
            return (
              <WorkStatusRow
                key={tool.name}
                icon="tools"
                label={`${tool.serverName} · ${tool.toolName}`}
                labelDir="ltr"
                muted={!tool.loaded}
                value={<WorkStatusValue tone={tool.loaded ? 'default' : 'muted'}>{formatContextTokens(tool.tokens)}</WorkStatusValue>}
                className="ms-5"
                onClick={openMcp}
                ariaLabel={t('chat.workStatus.context.openMcpSettings')}
                tooltip={tooltip}
              />
            );
          })}
        </ScrollableOverlay>
      ) : null}
    </div>
  );
};
