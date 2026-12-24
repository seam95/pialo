import React from 'react';
import type { SessionContextBreakdown } from '@pialo/contracts';

import { openGlobalCapabilitySettings, openProjectCapabilitySettings } from '@/components/sections/shared/capabilityTrustNavigation';
import { useSessionContextBreakdown } from '@/hooks/useSessionContextBreakdown';
import { useI18n } from '@/lib/i18n';
import { normalizePath } from '@/lib/pathNormalization';
import { usePiCatalogStore } from '@/stores/piCatalog';

import { formatContextTokens } from './contextUsage';
import { useLeaveWorkStatus } from './leaveWorkStatus';
import { useReportWorkStatusPresence } from './presenceContext';
import { useLoadedSkills } from './sessionContextGroups';
import {
  WorkStatusCollapsibleSection,
  WorkStatusRow,
} from './WorkStatusPrimitives';

type Props = {
  sessionId: string | null;
  directory: string | null;
  breakdown?: SessionContextBreakdown | null;
};

const SOURCE_LABEL_KEY = {
  command: 'chat.workStatus.skills.source.command',
  read: 'chat.workStatus.skills.source.read',
  tool: 'chat.workStatus.skills.source.tool',
  attached: 'chat.workStatus.skills.source.attached',
} as const;

export const WorkStatusSkillsSection: React.FC<Props> = ({ sessionId, directory, breakdown: providedBreakdown }) => {
  const { t } = useI18n();
  const leaveWorkStatus = useLeaveWorkStatus();
  const ownBreakdown = useSessionContextBreakdown(sessionId, directory, { enabled: providedBreakdown === undefined });
  const breakdown = providedBreakdown !== undefined ? providedBreakdown : ownBreakdown.breakdown;
  const catalogKey = normalizePath(directory) ?? directory ?? '';
  const catalog = usePiCatalogStore((state) => state.directories.get(catalogKey));
  const loadedSkills = useLoadedSkills(sessionId, directory, catalog?.skills ?? []);

  const injectedSkills = breakdown?.skills ?? [];
  const skillsTokens = breakdown?.categories.find((cat) => cat.id === 'skills')?.tokens ?? 0;
  const loadedCount = loadedSkills.length;
  const injectedCount = injectedSkills.length;
  const visible = Boolean(sessionId) && (loadedCount > 0 || injectedCount > 0);

  useReportWorkStatusPresence('skills', visible);

  if (!visible) return null;

  let globalCount = 0;
  let projectCount = 0;
  let builtinCount = 0;
  for (const skill of injectedSkills) {
    if (skill.scope === 'user') globalCount += 1;
    else if (skill.scope === 'builtin') builtinCount += 1;
    else projectCount += 1;
  }

  const tokensLabel = skillsTokens > 0 ? `${formatContextTokens(skillsTokens)} tok` : null;
  const summaryTooltip = tokensLabel
    ? t('chat.workStatus.skills.summaryTooltip', {
      loaded: loadedCount,
      injected: injectedCount,
      tokens: formatContextTokens(skillsTokens),
    })
    : t('chat.workStatus.skills.summaryTooltipNoTokens', {
      loaded: loadedCount,
      injected: injectedCount,
    });

  const summary = (
    <span title={summaryTooltip}>
      {loadedCount > 0 || injectedCount === 0 ? (
        <span className="font-medium text-foreground">
          {t('chat.workStatus.skills.loadedSummary', { count: loadedCount })}
        </span>
      ) : null}
      {loadedCount > 0 && injectedCount > 0 ? <span aria-hidden> · </span> : null}
      {injectedCount > 0 ? t('chat.workStatus.skills.injectedSummary', { count: injectedCount }) : null}
    </span>
  );

  const hasFooter = tokensLabel !== null || globalCount > 0 || projectCount > 0;

  return (
    <WorkStatusCollapsibleSection
      id="skills"
      title={t('chat.workStatus.section.skills')}
      icon="book-open"
      defaultExpanded={false}
      summary={summary}
    >
      <div className="space-y-0.5">
        {loadedSkills.map((skill) => (
          <WorkStatusRow
            key={skill.id}
            leading={(
              <span
                aria-hidden
                className="size-1.5 shrink-0 rounded-full bg-foreground/65"
              />
            )}
            label={<span className="text-foreground">{skill.name}</span>}
            value={skill.source ? (
              <span className="text-[0.6875rem] font-normal text-muted-foreground">
                {t(SOURCE_LABEL_KEY[skill.source])}
              </span>
            ) : undefined}
            tooltip={skill.description ?? skill.path}
          />
        ))}
        {hasFooter ? (
          <div className="mx-1.5 flex min-w-0 items-center justify-between gap-2 pt-0.5 text-[0.6875rem] leading-4 tabular-nums text-muted-foreground">
            <span
              className="truncate"
              title={builtinCount > 0 ? t('chat.workStatus.skills.builtinTooltip', { count: builtinCount }) : undefined}
            >
              {tokensLabel ?? ''}
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              {globalCount > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    leaveWorkStatus?.();
                    openGlobalCapabilitySettings('skills.installed');
                  }}
                  className="-mx-1 rounded px-1 py-0.5 transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--interactive-focus-ring)]"
                >
                  {t('chat.workStatus.skills.scopeGlobal', { count: globalCount })}
                </button>
              ) : null}
              {globalCount > 0 && projectCount > 0 ? (
                <span aria-hidden className="opacity-45">·</span>
              ) : null}
              {projectCount > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    leaveWorkStatus?.();
                    openProjectCapabilitySettings(directory, 'skills');
                  }}
                  className="-mx-1 rounded px-1 py-0.5 transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--interactive-focus-ring)]"
                >
                  {t('chat.workStatus.skills.scopeProject', { count: projectCount })}
                </button>
              ) : null}
            </span>
          </div>
        ) : null}
      </div>
    </WorkStatusCollapsibleSection>
  );
};
