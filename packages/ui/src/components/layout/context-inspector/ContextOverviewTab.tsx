import React from 'react';

import type {
  ContextBreakdownMessageSplit,
  SessionContextBreakdown,
  SessionStats,
} from '@pialo/contracts';
import { Icon } from '@/components/icon/Icon';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { WorkStatusSegmentedMeter } from '@/components/chat/work-status/WorkStatusSegmentedMeter';
import { formatContextTokens } from '@/components/chat/work-status/contextUsage';
import {
  CONTEXT_BREAKDOWN_LABEL_KEYS,
  type ContextBreakdownRow,
  type ContextBreakdownView,
} from '@/components/chat/work-status/contextBreakdownView';
import {
  formatTelemetryDuration,
  formatTelemetryTokens,
} from '@/components/chat/work-status/telemetry';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';
import {
  buildEvolutionSteps,
  computeSessionTelemetrySummary,
  readAssistantUsage,
  type EvolutionStep,
  type SessionMessageRecord,
} from './contextInspectorModel';
import { ContextEvolutionChart } from './ContextEvolutionChart';

type TokenTotals = {
  input: number;
  output: number;
  reasoning: number | null;
  cacheRead: number;
  cacheWrite: number;
  cacheHitPercent: number | null;
};

type OverviewProps = {
  records: readonly SessionMessageRecord[];
  view: ContextBreakdownView | null;
  serverBreakdown: SessionContextBreakdown | null;
  stats: SessionStats | null;
  statsError: string | null;
  reserveTokens: number | null;
  contextWindow: number;
  onViewDetails: (messageId: string) => void;
  onOpenFile: (path: string) => void;
  onOpenSettings: (path: string) => void;
  loadedSkillCount: number;
};

const CATEGORY_KEYS = new Map<string, I18nKey>([
  ['messages', 'contextInspector.category.messages'],
  ['system_prompt', 'contextInspector.category.systemPrompt'],
  ['system_tools', 'contextInspector.category.systemTools'],
  ['mcp_tools', 'contextInspector.category.mcpTools'],
  ['mcp_instructions', 'contextInspector.category.mcpInstructions'],
  ['memory_files', 'contextInspector.category.memoryFiles'],
  ['skills', 'contextInspector.category.skills'],
  ['mcp_tools_deferred', 'contextInspector.category.mcpToolsDeferred'],
  ['system_tools_deferred', 'contextInspector.category.systemToolsDeferred'],
]);

const categoryLabel = (id: string): I18nKey => {
  if (id === 'since_last_update') return CONTEXT_BREAKDOWN_LABEL_KEYS.since_last_update;
  if (id === 'other') return CONTEXT_BREAKDOWN_LABEL_KEYS.other;
  return CATEGORY_KEYS.get(id) ?? 'contextInspector.category.messages';
};

const SCOPE_KEYS = new Map<string, I18nKey>([
  ['global', 'contextInspector.drill.global'],
  ['project', 'contextInspector.drill.project'],
]);

const EXPOSURE_KEYS = new Map<string, I18nKey>([
  ['direct', 'contextInspector.drill.exposure.direct'],
  ['codemode', 'contextInspector.drill.exposure.codemode'],
  ['deferred', 'contextInspector.drill.exposure.deferred'],
  ['model-only', 'contextInspector.drill.exposure.modelOnly'],
]);

const percentText = (value: number | null): string => (
  value === null || !Number.isFinite(value) ? '--' : `${value.toFixed(1)}%`
);

const tokenText = (value: number | null | undefined): string => (
  value === null || value === undefined || !Number.isFinite(value) ? '--' : formatTelemetryTokens(value)
);

const sessionTokenTotals = (stats: SessionStats | null): TokenTotals | null => {
  if (!stats) return null;
  const input = stats.tokens.input;
  const output = stats.tokens.output;
  const cacheRead = stats.tokens.cacheRead;
  const cacheWrite = stats.tokens.cacheWrite;
  const cacheHit = input + cacheRead + cacheWrite > 0
    ? (cacheRead / (input + cacheRead + cacheWrite)) * 100
    : null;
  return {
    input: input + cacheRead + cacheWrite,
    output,
    reasoning: stats.tokens.reasoning ?? null,
    cacheRead,
    cacheWrite,
    cacheHitPercent: cacheHit,
  };
};

const lastReplyTotals = (records: readonly SessionMessageRecord[]): TokenTotals | null => {
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const info = records[index]?.info;
    if (info?.role !== 'assistant') continue;
    const usage = readAssistantUsage(info);
    if (!usage) continue;
    return {
      input: usage.requestInput,
      output: usage.output,
      reasoning: usage.reasoning,
      cacheRead: usage.cacheRead,
      cacheWrite: usage.cacheWrite,
      cacheHitPercent: usage.cacheHitPercent,
    };
  }
  return null;
};

const ToggleButton: React.FC<{
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ active, onClick, children }) => (
  <button
    type="button"
    aria-pressed={active}
    onClick={onClick}
    className={cn(
      'rounded-md px-2 py-0.5 typography-micro transition-colors',
      active
        ? 'bg-[var(--surface-elevated)] text-foreground'
        : 'text-muted-foreground hover:text-foreground',
    )}
  >
    {children}
  </button>
);

const CategoryRow: React.FC<{
  row: ContextBreakdownRow;
  label: string;
  expanded?: boolean;
  onToggle?: () => void;
  onHover?: (id: string | null) => void;
}> = ({ row, label, expanded, onToggle, onHover }) => {
  const content = (
    <>
      {onToggle ? (
        <Icon name={expanded ? 'arrow-down-s' : 'arrow-right-s'} className="size-3 shrink-0 rtl:-scale-x-100" />
      ) : (
        <span className="size-3 shrink-0" />
      )}
      <span
        className="size-2.5 shrink-0 rounded-[2.5px]"
        style={{ backgroundColor: row.color }}
      />
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{label}</span>
      <span className="shrink-0 tabular-nums text-muted-foreground">{formatContextTokens(row.tokens)}</span>
      <span className="w-11 shrink-0 text-end tabular-nums text-muted-foreground">{percentText(row.percent)}</span>
    </>
  );
  const className = 'flex w-full items-center gap-2 py-0.5 text-start typography-micro';
  if (!onToggle) {
    return <div className={className}>{content}</div>;
  }
  return (
    <button
      type="button"
      aria-label={label}
      aria-expanded={expanded}
      className={cn(className, 'cursor-pointer hover:text-foreground')}
      onClick={onToggle}
      onMouseEnter={onHover ? () => onHover(row.id) : undefined}
      onMouseLeave={onHover ? () => onHover(null) : undefined}
    >
      {content}
    </button>
  );
};

const MessageSplit: React.FC<{
  split: ContextBreakdownMessageSplit;
  labels: {
    toolResults: string;
    assistantText: string;
    reasoning: string;
    user: string;
    topTools: string;
    calls: string;
  };
}> = ({ split, labels }) => {
  const rows = [
    { id: 'toolResults', label: labels.toolResults, tokens: split.toolResults, color: 'var(--chart-3)' },
    { id: 'assistantText', label: labels.assistantText, tokens: split.assistantTextAndCalls, color: 'var(--chart-2)' },
    { id: 'reasoning', label: labels.reasoning, tokens: split.reasoning, color: 'var(--chart-4)' },
    { id: 'user', label: labels.user, tokens: split.userAndAttachments, color: 'var(--chart-1)' },
  ];
  const total = rows.reduce((sum, row) => sum + row.tokens, 0);
  return (
    <div className="mt-1 space-y-1 ps-5">
      {rows.map((row) => (
        <div key={row.id} className="space-y-0.5">
          <div className="flex items-center gap-2 typography-micro text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">{row.label}</span>
            <span className="tabular-nums">{formatContextTokens(row.tokens)}</span>
            <span className="w-11 text-end tabular-nums">{percentText(total > 0 ? (row.tokens / total) * 100 : null)}</span>
          </div>
          <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
            <div
              className="h-full rounded-full"
              style={{ width: `${total > 0 ? (row.tokens / total) * 100 : 0}%`, backgroundColor: row.color }}
            />
          </div>
        </div>
      ))}
      {split.topTools.length > 0 ? (
        <div className="pt-0.5 typography-micro text-muted-foreground">
          {labels.topTools.replace('{tools}', split.topTools
            .map((tool) => `${tool.name} ${formatContextTokens(tool.tokens)} (${labels.calls.replace('{count}', String(tool.calls))})`)
            .join(', '))}
        </div>
      ) : null}
    </div>
  );
};

export const ContextOverviewTab: React.FC<OverviewProps> = ({
  records,
  view,
  serverBreakdown,
  stats,
  statsError,
  reserveTokens,
  contextWindow,
  onViewDetails,
  onOpenFile,
  onOpenSettings,
  loadedSkillCount,
}) => {
  const { t } = useI18n();
  const [usageMode, setUsageMode] = React.useState<'session' | 'last'>('session');
  const [evolutionMode, setEvolutionMode] = React.useState<'total' | 'delta'>('total');
  const [expanded, setExpanded] = React.useState<Record<string, boolean>>({});
  const [focusedSegment, setFocusedSegment] = React.useState<string | null>(null);
  const [selectedStepId, setSelectedStepId] = React.useState<string | null>(null);

  const steps = React.useMemo(() => buildEvolutionSteps(records), [records]);
  const telemetry = React.useMemo(
    () => computeSessionTelemetrySummary(records, stats?.totalMessages),
    [records, stats?.totalMessages],
  );
  const sessionTotals = React.useMemo(() => sessionTokenTotals(stats), [stats]);
  const lastTotals = React.useMemo(() => lastReplyTotals(records), [records]);

  const selectedStep = React.useMemo<EvolutionStep | null>(
    () => steps.find((step) => step.id === selectedStepId) ?? steps[steps.length - 1] ?? null,
    [selectedStepId, steps],
  );

  const compacted = view?.compacted ?? false;
  const usedTokens = view?.totalTokens ?? 0;
  const windowTokens = view?.contextWindow ?? contextWindow;
  const percentUsed = view?.percentUsed ?? null;
  const reserve = reserveTokens !== null && windowTokens > 0 ? (reserveTokens / windowTokens) * 100 : 0;
  const autoCompactRemaining = reserveTokens === null ? null : Math.max(0, windowTokens - usedTokens - reserveTokens);
  const freeTokens = view?.freeRow?.tokens ?? Math.max(0, windowTokens - usedTokens);

  const toggle = (key: string): void => {
    setExpanded((current) => ({ ...current, [key]: !(current[key] === true) }));
  };

  const split = serverBreakdown?.messageBreakdown ?? null;
  const timing = telemetry.timing;
  const totals = usageMode === 'session' ? sessionTotals : lastTotals;
  const activeCost = stats ? stats.cost : null;

  return (
    <div className="space-y-5 @container">
      <section className="tr-tile rounded-[10px] p-3.5">
        <div className="flex items-baseline justify-between gap-3">
          <span className="typography-micro text-muted-foreground">{t('contextInspector.window.title')}</span>
          <span className="typography-micro tabular-nums text-muted-foreground">
            {compacted
              ? t('contextInspector.window.compacted')
              : `${formatContextTokens(usedTokens)} / ${formatContextTokens(windowTokens)}`}
          </span>
        </div>
        {compacted ? null : (
          <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span
              className={cn(
                'typography-ui-label tabular-nums',
                percentUsed !== null && percentUsed >= 92
                  ? 'text-[var(--status-error)]'
                  : percentUsed !== null && percentUsed >= 80
                    ? 'text-[var(--status-warning)]'
                    : 'text-foreground',
              )}
            >
              {t('contextInspector.window.percent', { percent: percentUsed === null ? '--' : percentUsed.toFixed(1) })}
            </span>
            <span className="typography-micro tabular-nums text-muted-foreground">
              {autoCompactRemaining !== null
                ? t('contextInspector.window.toAutoCompact', { tokens: formatContextTokens(autoCompactRemaining) })
                : t('contextInspector.window.free', { tokens: formatContextTokens(freeTokens) })}
            </span>
          </div>
        )}
        <div className="mt-3">
          <WorkStatusSegmentedMeter
            segments={view?.segments ?? []}
            className="mx-0 my-0"
            reservePercent={reserve}
            reserveTooltip={t('contextInspector.window.reserve')}
            focusedSegmentId={focusedSegment}
            onSegmentHover={setFocusedSegment}
            formatTooltip={(segment) => `${t(categoryLabel(segment.id))} · ${formatContextTokens(segment.tokens)} (${percentText(segment.percent)})`}
          />
        </div>
        <div className="mt-3 space-y-0.5">
          {view?.usedRows.map((row) => (
            <React.Fragment key={row.id}>
              <CategoryRow
                row={row}
                label={t(categoryLabel(row.id))}
                expanded={expanded[row.id] === true}
                onToggle={row.id === 'messages' && split ? () => toggle(row.id) : undefined}
                onHover={setFocusedSegment}
              />
              {row.id === 'messages' && split && expanded[row.id] === true ? (
                <MessageSplit
                  split={split}
                  labels={{
                    toolResults: t('contextInspector.split.toolResults'),
                    assistantText: t('contextInspector.split.assistantText'),
                    reasoning: t('contextInspector.split.reasoning'),
                    user: t('contextInspector.split.user'),
                    topTools: t('contextInspector.split.topTools'),
                    calls: t('contextInspector.split.toolCalls'),
                  }}
                />
              ) : null}
            </React.Fragment>
          ))}
        </div>
        {view?.freeRow || (view?.deferredRows.length ?? 0) > 0 ? (
          <div className="mt-2 space-y-0.5 border-t border-[var(--surface-subtle)] pt-2">
            {view?.freeRow ? (
              <CategoryRow row={view.freeRow} label={t('contextInspector.window.freeSpace')} />
            ) : null}
            {view?.deferredRows.map((row) => (
              <CategoryRow
                key={row.id}
                row={row}
                label={t(categoryLabel(row.id))}
                onHover={setFocusedSegment}
              />
            ))}
          </div>
        ) : null}
        <div className="mt-3 space-y-1.5 border-t border-[var(--surface-subtle)] pt-2.5">
          {serverBreakdown && serverBreakdown.memoryFiles.length > 0 ? (
            <DrillRow
              label={t('contextInspector.category.memoryFiles')}
              count={serverBreakdown.memoryFiles.length}
              expanded={expanded.memoryFiles === true}
              onToggle={() => toggle('memoryFiles')}
            >
              {serverBreakdown.memoryFiles.map((file) => (
                <button
                  key={`${file.scope}:${file.path}`}
                  type="button"
                  onClick={() => onOpenFile(file.path)}
                  className="flex w-full items-center gap-2 py-0.5 text-start typography-micro text-muted-foreground hover:text-foreground"
                >
                  <span className="w-14 shrink-0">{t(SCOPE_KEYS.get(file.scope) ?? 'contextInspector.drill.project')}</span>
                  <span dir="ltr" className="min-w-0 flex-1 truncate tr-ui-start-align">{file.path}</span>
                  <span className="shrink-0 tabular-nums">{formatContextTokens(file.tokens)}</span>
                </button>
              ))}
            </DrillRow>
          ) : null}
          {serverBreakdown && serverBreakdown.skills.length > 0 ? (
            <DrillRow
              label={t('contextInspector.category.skills')}
              count={serverBreakdown.skills.length}
              expanded={expanded.skills === true}
              onToggle={() => toggle('skills')}
            >
              <div className="pb-1 typography-micro text-muted-foreground">
                {t('contextInspector.drill.skillsLoaded', {
                  loaded: loadedSkillCount,
                  total: serverBreakdown.skills.length,
                })}
              </div>
              {serverBreakdown.skills.map((skill) => (
                <button
                  key={skill.path}
                  type="button"
                  onClick={() => onOpenFile(skill.path)}
                  className="flex w-full items-center gap-2 py-0.5 text-start typography-micro text-muted-foreground hover:text-foreground"
                >
                  <span className="min-w-0 flex-1 truncate">{skill.name}</span>
                  <span className="shrink-0 tabular-nums">{formatContextTokens(skill.tokens)}</span>
                </button>
              ))}
            </DrillRow>
          ) : null}
          {serverBreakdown && serverBreakdown.mcpTools.length > 0 ? (
            <DrillRow
              label={t('contextInspector.category.mcpTools')}
              count={serverBreakdown.mcpTools.length}
              expanded={expanded.mcpTools === true}
              onToggle={() => toggle('mcpTools')}
            >
              <div className="pb-1 typography-micro text-muted-foreground">
                {t('contextInspector.drill.mcpActive', {
                  active: serverBreakdown.mcpTools.filter((tool) => tool.loaded).length,
                  deferred: serverBreakdown.mcpTools.filter((tool) => !tool.loaded).length,
                })}
              </div>
              <ScrollableOverlay outerClassName="max-h-40" disableHorizontal>
                {serverBreakdown.mcpTools.map((tool) => (
                  <button
                    key={tool.name}
                    type="button"
                    onClick={() => onOpenSettings('mcp')}
                    className="flex w-full items-center gap-2 py-0.5 text-start typography-micro text-muted-foreground hover:text-foreground"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      <span className="text-muted-foreground">{tool.serverName} / </span>
                      <span className="text-foreground">{tool.toolName}</span>
                    </span>
                    <span className="shrink-0 typography-micro">{t(EXPOSURE_KEYS.get(tool.exposure) ?? 'contextInspector.drill.exposure.direct')}</span>
                    <span className="w-12 shrink-0 text-end tabular-nums">{formatContextTokens(tool.tokens)}</span>
                  </button>
                ))}
              </ScrollableOverlay>
            </DrillRow>
          ) : null}
          {serverBreakdown && serverBreakdown.mcpInstructions.length > 0 ? (
            <DrillRow
              label={t('contextInspector.category.mcpInstructions')}
              count={serverBreakdown.mcpInstructions.length}
              expanded={expanded.mcpInstructions === true}
              onToggle={() => toggle('mcpInstructions')}
            >
              {serverBreakdown.mcpInstructions.map((instruction) => (
                <div key={instruction.serverName} className="flex items-center gap-2 py-0.5 typography-micro text-muted-foreground">
                  <span className="min-w-0 flex-1 truncate">{instruction.serverName}</span>
                  <span className="shrink-0 tabular-nums">{formatContextTokens(instruction.tokens)}</span>
                </div>
              ))}
            </DrillRow>
          ) : null}
        </div>
      </section>

      <section className="tr-tile rounded-[10px] p-3.5">
        <div className="flex items-center justify-between gap-3">
          <span className="typography-micro text-muted-foreground">{t('contextInspector.usage.title')}</span>
          <div className="flex items-center gap-1">
            <ToggleButton active={usageMode === 'session'} onClick={() => setUsageMode('session')}>
              {t('contextInspector.usage.session')}
            </ToggleButton>
            <ToggleButton active={usageMode === 'last'} onClick={() => setUsageMode('last')}>
              {t('contextInspector.usage.last')}
            </ToggleButton>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-x-3 gap-y-2">
          {([
            ['contextInspector.usage.input', totals?.input],
            ['contextInspector.usage.output', totals?.output],
            ['contextInspector.usage.reasoning', totals?.reasoning],
            ['contextInspector.usage.cacheRead', totals?.cacheRead],
            ['contextInspector.usage.cacheWrite', totals?.cacheWrite],
            ['contextInspector.usage.cacheHit', totals?.cacheHitPercent],
          ] as const).map(([key, value]) => (
            <div key={key}>
              <div className="typography-micro text-muted-foreground">{t(key)}</div>
              <div className="mt-0.5 typography-ui-label tabular-nums text-foreground">
                {key === 'contextInspector.usage.cacheHit' ? percentText(value ?? null) : tokenText(value)}
              </div>
            </div>
          ))}
        </div>
        {statsError ? (
          <div className="mt-2 typography-micro text-[var(--status-warning)]">{statsError}</div>
        ) : null}
        <div className="mt-3 border-t border-[var(--surface-subtle)] pt-2.5">
          <div className="typography-micro text-muted-foreground">{t('contextInspector.usage.timing')}</div>
          <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
            <TimingBar value={timing.llmDurationMs} total={timing.elapsedDurationMs} color="var(--chart-1)" />
            <TimingBar value={timing.toolDurationMs} total={timing.elapsedDurationMs} color="var(--chart-3)" />
            <TimingBar value={overhead(timing.elapsedDurationMs, timing.llmDurationMs, timing.toolDurationMs)} total={timing.elapsedDurationMs} color="var(--chart-5)" />
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 typography-micro text-muted-foreground">
            <span>{t('contextInspector.usage.modelTime')} {formatTelemetryDuration(timing.llmDurationMs ?? 0)}</span>
            <span>{t('contextInspector.usage.toolTime')} {formatTelemetryDuration(timing.toolDurationMs ?? 0)}</span>
            <span>{t('contextInspector.usage.overheadTime')} {formatTelemetryDuration(overhead(timing.elapsedDurationMs, timing.llmDurationMs, timing.toolDurationMs) ?? 0)}</span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 typography-micro text-muted-foreground">
            <span>{t('contextInspector.usage.turns', { count: timing.turns })}</span>
            <span>{t('contextInspector.usage.steps', { count: timing.steps })}</span>
            <span>{t('contextInspector.usage.toolCalls', { count: timing.toolCalls })}</span>
            {timing.avgTtftMs !== null ? (
              <span>{t('contextInspector.usage.avgTtft', { time: formatTelemetryDuration(timing.avgTtftMs) })}</span>
            ) : null}
            {timing.generationTokensPerSecond !== null ? (
              <span>{t('contextInspector.usage.rate', { rate: Math.round(timing.generationTokensPerSecond) })}</span>
            ) : null}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--surface-subtle)] pt-2 typography-micro text-muted-foreground">
            <span>{t('contextInspector.usage.cost')} {activeCost === null ? '--' : formatMoney(activeCost)}</span>
          </div>
        </div>
      </section>

      <section className="tr-tile rounded-[10px] p-3.5">
        <div className="flex items-center justify-between gap-3">
          <span className="typography-micro text-muted-foreground">{t('contextInspector.evolution.title')}</span>
          <div className="flex items-center gap-1">
            <ToggleButton active={evolutionMode === 'total'} onClick={() => setEvolutionMode('total')}>
              {t('contextInspector.evolution.total')}
            </ToggleButton>
            <ToggleButton active={evolutionMode === 'delta'} onClick={() => setEvolutionMode('delta')}>
              {t('contextInspector.evolution.delta')}
            </ToggleButton>
          </div>
        </div>
        <div className="mt-2">
          <ContextEvolutionChart
            steps={steps}
            mode={evolutionMode}
            selectedId={selectedStep?.id ?? null}
            onSelect={setSelectedStepId}
            contextWindow={windowTokens}
            emptyLabel={t('contextInspector.evolution.empty')}
          />
        </div>
        <div data-evolution-summary="" className="mt-2 min-h-10">
          {selectedStep ? (
            <div className="space-y-0.5 typography-micro text-muted-foreground">
              <div className="flex flex-nowrap items-center gap-x-2 overflow-hidden whitespace-nowrap">
                <span className="shrink-0 tabular-nums">{t('contextInspector.evolution.step', { index: selectedStep.index })}</span>
                <span className="shrink-0 tabular-nums">{t('contextInspector.evolution.turn', { turn: selectedStep.turn })}</span>
                <span className="shrink-0 tabular-nums">{t('contextInspector.evolution.window', { tokens: selectedStep.windowTokens === null ? '--' : formatContextTokens(selectedStep.windowTokens) })}</span>
                <span className="shrink-0 tabular-nums">{t('contextInspector.evolution.change', { delta: signedTokens(selectedStep.delta) })}</span>
                {selectedStep.cacheHitPercent !== null ? (
                  <span className="shrink-0 tabular-nums">{t('contextInspector.evolution.cache', { percent: selectedStep.cacheHitPercent.toFixed(0) })}</span>
                ) : null}
                {selectedStep.flag === 'compaction' && selectedStep.delta !== null ? (
                  <span className="shrink-0 tabular-nums text-[var(--status-success)]">
                    {t('contextInspector.evolution.compaction', { tokens: formatContextTokens(Math.abs(selectedStep.delta)) })}
                  </span>
                ) : null}
                {selectedStep.flag === 'spike' ? (
                  <span className="shrink-0 text-[var(--status-warning)]">{t('contextInspector.evolution.spike')}</span>
                ) : null}
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate">
                  {t('contextInspector.evolution.focus', { label: selectedStep.focusLabel || '--' })}
                </span>
                <button
                  type="button"
                  className="shrink-0 text-muted-foreground hover:text-foreground"
                  onClick={() => onViewDetails(selectedStep.messageId)}
                >
                  {t('contextInspector.action.viewDetails')}
                </button>
              </div>
            </div>
          ) : (
            <div className="typography-micro text-muted-foreground">{t('contextInspector.evolution.empty')}</div>
          )}
        </div>
        {telemetry.isPartialTail ? (
          <div className="mt-1 typography-micro text-muted-foreground">
            {t('contextInspector.evolution.partialTail', { count: telemetry.loadedCount })}
          </div>
        ) : null}
      </section>
    </div>
  );
};

const DrillRow: React.FC<{
  label: string;
  count: number;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}> = ({ label, count, expanded, onToggle, children }) => (
  <div>
    <button
      type="button"
      aria-label={label}
      aria-expanded={expanded}
      onClick={onToggle}
      className="flex w-full items-center gap-1.5 py-0.5 text-start typography-micro text-muted-foreground hover:text-foreground"
    >
      <Icon name={expanded ? 'arrow-down-s' : 'arrow-right-s'} className="size-3 shrink-0 rtl:-scale-x-100" />
      <span className="flex-1 truncate">{label}</span>
      <span className="tabular-nums">{count}</span>
    </button>
    {expanded ? <div className="mt-1 space-y-0.5 ps-4">{children}</div> : null}
  </div>
);

const TimingBar: React.FC<{ value: number | null; total: number | null; color: string }> = ({ value, total, color }) => {
  if (value === null || total === null || total <= 0 || value <= 0) return null;
  return <div className="h-full" style={{ width: `${Math.min(100, (value / total) * 100)}%`, backgroundColor: color }} />;
};

const overhead = (elapsed: number | null, llm: number | null, tool: number | null): number | null => {
  if (elapsed === null) return null;
  return Math.max(0, elapsed - (llm ?? 0) - (tool ?? 0));
};

const signedTokens = (value: number | null): string => {
  if (value === null) return '--';
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${formatTelemetryTokens(Math.abs(value))}`;
};
