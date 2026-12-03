import React from 'react';
import type {
  GithubSkillScanResult,
  SkillImportCandidate,
  SkillImportRunResult,
  SkillScanResult,
} from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { BusyDots } from '@/components/ui/busy-dots';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { SortableTabsStrip, type SortableTabsStripItem } from '@/components/ui/sortable-tabs-strip';
import { Spinner } from '@/components/ui/spinner';
import { SettingsCardPill } from '@/components/sections/shared/SettingsCards';
import { SettingsChipGroup } from '@/components/sections/shared/SettingsSection';
import { skillImportSlug } from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

interface SkillImportPanelProps {
  directory: string | null;
  onImported: () => void;
}

type ImportTab = 'github' | 'local';

const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

const shortCommit = (commit: string): string => commit.slice(0, 7);

const slugOf = (candidate: SkillImportCandidate): string => candidate.slug ?? skillImportSlug(candidate.name);

const matchesQuery = (candidate: SkillImportCandidate, query: string): boolean => {
  const normalized = query.trim().toLowerCase();
  if (normalized === '') return true;
  return [candidate.name, candidate.description, candidate.pluginName, candidate.path, candidate.repository]
    .some((value) => value !== undefined && value.toLowerCase().includes(normalized));
};

const selectedStyle: React.CSSProperties = {
  backgroundColor: 'color-mix(in srgb, var(--primary) 7%, var(--surface-elevated))',
  boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--primary) 45%, transparent)',
};

interface CandidateCardProps {
  candidate: SkillImportCandidate;
  checked: boolean;
  duplicate: boolean;
  existingLabel: string;
  duplicateLabel: string;
  directoryName: string;
  directoryLabel: string;
  disabled: boolean;
  onToggle: () => void;
}

const CandidateCard: React.FC<CandidateCardProps> = ({
  candidate,
  checked,
  duplicate,
  existingLabel,
  duplicateLabel,
  directoryName,
  directoryLabel,
  disabled,
  onToggle,
}) => (
  <div
    role="checkbox"
    aria-checked={checked}
    aria-disabled={disabled}
    aria-label={candidate.name}
    tabIndex={disabled ? -1 : 0}
    onClick={() => {
      if (!disabled) onToggle();
    }}
    onKeyDown={(event) => {
      if (disabled || event.target !== event.currentTarget) return;
      if (event.key !== ' ' && event.key !== 'Enter') return;
      event.preventDefault();
      onToggle();
    }}
    className={cn(
      'tr-tile tr-tile-hover flex cursor-pointer items-start gap-2.5 rounded-lg px-3.5 py-2.5 transition-colors',
      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)]',
      disabled && 'pointer-events-none opacity-60',
    )}
    style={checked ? selectedStyle : undefined}
  >
    <span className="mt-0.5">
      <Checkbox checked={checked} onChange={onToggle} disabled={disabled} ariaLabel={candidate.name} />
    </span>
    <span className="min-w-0 flex-1 space-y-0.5">
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="min-w-0 truncate typography-ui-label font-medium text-foreground">{candidate.name}</span>
        {candidate.alreadyExists === true ? (
          <SettingsCardPill tone="neutral">{existingLabel}</SettingsCardPill>
        ) : null}
        {duplicate ? <SettingsCardPill tone="warning">{duplicateLabel}</SettingsCardPill> : null}
      </span>
      {candidate.description ? (
        <span className="block typography-meta text-muted-foreground line-clamp-2">{candidate.description}</span>
      ) : null}
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <code dir="ltr" className="typography-micro min-w-0 break-all font-mono text-muted-foreground">{candidate.path}</code>
        {directoryName !== candidate.name ? (
          <span className="typography-micro text-muted-foreground">{directoryLabel}</span>
        ) : null}
      </span>
    </span>
  </div>
);

export const SkillImportPanel: React.FC<SkillImportPanelProps> = ({ directory, onImported }) => {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const [tab, setTab] = React.useState<ImportTab>('github');
  const [source, setSource] = React.useState('');
  const [scope, setScope] = React.useState<'user' | 'project'>(directory ? 'project' : 'user');
  const [githubScan, setGithubScan] = React.useState<GithubSkillScanResult | null>(null);
  const [githubSelected, setGithubSelected] = React.useState<ReadonlySet<string>>(new Set());
  const [githubScanning, setGithubScanning] = React.useState(false);
  const [githubError, setGithubError] = React.useState<string | null>(null);
  const [localScan, setLocalScan] = React.useState<SkillScanResult | null>(null);
  const [localSelected, setLocalSelected] = React.useState<ReadonlySet<string>>(new Set());
  const [localScanning, setLocalScanning] = React.useState(false);
  const [localError, setLocalError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState('');
  const [running, setRunning] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<SkillImportRunResult | null>(null);
  const scanSequence = React.useRef(0);
  const previousDirectory = React.useRef(directory);

  const tabScanning = tab === 'github' ? githubScanning : localScanning;
  const candidates = tab === 'github' ? githubScan?.candidates ?? [] : localScan?.candidates ?? [];
  const selected = tab === 'github' ? githubSelected : localSelected;
  const activeScanId = tab === 'github' ? githubScan?.scanId : localScan?.scanId;

  const duplicateSlugs = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const candidate of candidates) {
      const slug = slugOf(candidate);
      if (slug === '') continue;
      counts.set(slug, (counts.get(slug) ?? 0) + 1);
    }
    return new Set([...counts].filter(([, count]) => count > 1).map(([slug]) => slug));
  }, [candidates]);

  const visible = React.useMemo(
    () => candidates.filter((candidate) => matchesQuery(candidate, search)),
    [candidates, search],
  );
  const selectable = React.useMemo(
    () => visible.filter((candidate) => candidate.alreadyExists !== true),
    [visible],
  );
  const selectedVisible = visible.filter((candidate) => selected.has(candidate.id));
  const allSelected = selectable.length > 0 && selectable.every((candidate) => selected.has(candidate.id));
  const someSelected = selectedVisible.length > 0 && !allSelected;

  const resetTransient = (): void => {
    setResult(null);
    setError(null);
    setGithubError(null);
    setLocalError(null);
  };

  React.useEffect(() => {
    if (previousDirectory.current === directory) return;
    previousDirectory.current = directory;
    scanSequence.current += 1;
    setScope(directory ? 'project' : 'user');
    setGithubScan(null);
    setGithubSelected(new Set());
    setLocalScan(null);
    setLocalSelected(new Set());
    setSearch('');
    resetTransient();
  }, [directory]);

  const scanGithub = async (): Promise<void> => {
    const sequence = ++scanSequence.current;
    setGithubScanning(true);
    setGithubError(null);
    setError(null);
    setResult(null);
    setGithubScan(null);
    setGithubSelected(new Set());
    try {
      const next = await piClient.scanGithubSkills({ source, directory });
      if (sequence !== scanSequence.current) return;
      setGithubScan(next);
      setSearch('');
    } catch (cause) {
      if (sequence !== scanSequence.current) return;
      setGithubError(messageOf(cause));
    } finally {
      if (sequence === scanSequence.current) setGithubScanning(false);
    }
  };

  const scanLocal = async (): Promise<void> => {
    const sequence = ++scanSequence.current;
    setLocalScanning(true);
    setLocalError(null);
    setError(null);
    setResult(null);
    setLocalScan(null);
    setLocalSelected(new Set());
    try {
      const next = await piClient.scanSkills(directory);
      if (sequence !== scanSequence.current) return;
      setLocalScan(next);
      setSearch('');
    } catch (cause) {
      if (sequence !== scanSequence.current) return;
      setLocalError(messageOf(cause));
    } finally {
      if (sequence === scanSequence.current) setLocalScanning(false);
    }
  };

  const switchTab = (next: ImportTab): void => {
    if (running) return;
    setTab(next);
    setSearch('');
    setError(null);
    if (next === 'local' && localScan === null && !localScanning) void scanLocal();
  };

  const toggleCandidate = (id: string): void => {
    const update = (current: ReadonlySet<string>): ReadonlySet<string> => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    };
    if (tab === 'github') setGithubSelected(update);
    else setLocalSelected(update);
  };

  const toggleAll = (): void => {
    const next = allSelected
      ? new Set([...selected].filter((id) => !selectable.some((candidate) => candidate.id === id)))
      : new Set([...selected, ...selectable.map((candidate) => candidate.id)]);
    if (tab === 'github') setGithubSelected(next);
    else setLocalSelected(next);
  };

  const run = async (): Promise<void> => {
    if (activeScanId === undefined || selected.size === 0) return;
    setRunning(true);
    setError(null);
    try {
      const outcome = await piClient.runSkillImport({
        scanId: activeScanId,
        candidateIds: [...selected],
        scope,
        directory: directory ?? undefined,
      });
      setResult(outcome);
      setGithubScan(null);
      setLocalScan(null);
      setGithubSelected(new Set());
      setLocalSelected(new Set());
      onImported();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setRunning(false);
    }
  };

  const continueImporting = (): void => {
    setResult(null);
    setError(null);
    setSearch('');
    if (tab === 'github') void scanGithub();
    else void scanLocal();
  };

  const tabItems = React.useMemo<SortableTabsStripItem[]>(() => [
    { id: 'github', label: t('settings.skills.import.tabGithub'), icon: <Icon name="github" className="size-3.5" /> },
    { id: 'local', label: t('settings.skills.import.tabLocal'), icon: <Icon name="folder" className="size-3.5" /> },
  ], [t]);

  const groupedCandidates = (): Array<{ key: string; label: string | null; entries: SkillImportCandidate[] }> => {
    if (tab === 'github') {
      if (githubScan?.discoveryMode !== 'marketplace') return [{ key: 'all', label: null, entries: visible }];
      const groups = new Map<string, SkillImportCandidate[]>();
      for (const candidate of visible) {
        const key = candidate.pluginName ?? '';
        const group = groups.get(key);
        if (group === undefined) groups.set(key, [candidate]);
        else group.push(candidate);
      }
      return [...groups].map(([key, entries]) => ({ key, label: key === '' ? null : key, entries }));
    }
    const groups = new Map<string, SkillImportCandidate[]>();
    for (const candidate of visible) {
      const group = groups.get(candidate.source);
      if (group === undefined) groups.set(candidate.source, [candidate]);
      else group.push(candidate);
    }
    return [...groups].map(([key, entries]) => ({ key, label: key, entries }));
  };

  const renderGithubSummary = (scan: GithubSkillScanResult): React.ReactNode => (
    <div className="space-y-2">
      <div className="tr-tile-inset flex flex-wrap items-center justify-between gap-2 rounded-lg px-3.5 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Icon name="github" className="size-3.5 shrink-0 text-muted-foreground" />
          <span dir="ltr" className="typography-ui-label min-w-0 truncate font-medium text-foreground">{scan.repository}</span>
          <span className="inline-flex items-center gap-1 typography-micro text-muted-foreground">
            <Icon name="git-branch" className="size-3 text-muted-foreground" />
            <span dir="ltr" className="font-mono">{scan.ref}</span>
          </span>
          <span dir="ltr" className="typography-micro font-mono tabular-nums text-muted-foreground">{shortCommit(scan.commit)}</span>
          {scan.subpath ? (
            <code dir="ltr" className="typography-micro min-w-0 break-all font-mono text-muted-foreground">{scan.subpath}</code>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <span className="typography-micro tabular-nums text-muted-foreground">
            {t('settings.skills.import.github.count', { count: scan.totalCount })}
          </span>
          {scan.discoveryMode === 'marketplace' ? (
            <span className="tr-tile-inset rounded-full px-2 py-px typography-micro text-muted-foreground">marketplace.json</span>
          ) : null}
        </div>
      </div>
      {scan.warnings.map((warning) => (
        <p key={warning} className="typography-micro text-[var(--status-warning)]">{warning}</p>
      ))}
    </div>
  );

  const footer = (): React.ReactNode => {
    if (result !== null) {
      return (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--interactive-border)] px-5 py-3.5">
          <Button variant="ghost" onClick={continueImporting}>{t('settings.skills.import.result.continue')}</Button>
          <Button onClick={() => setOpen(false)}>{t('settings.skills.import.result.done')}</Button>
        </div>
      );
    }
    return (
      <div className="flex flex-col gap-2.5 border-t border-[var(--interactive-border)] px-5 py-3.5 @sm:flex-row @sm:items-center @sm:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="typography-meta text-muted-foreground">{t('settings.skills.import.scope')}</span>
          <SettingsChipGroup
            value={scope}
            options={[
              { value: 'user', label: t('settings.skills.import.user'), disabled: directory !== null || running },
              { value: 'project', label: t('settings.skills.import.project'), disabled: directory === null || running },
            ]}
            onChange={setScope}
            aria-label={t('settings.skills.import.scope')}
          />
          {directory === null ? (
            <span className="typography-micro text-muted-foreground">{t('settings.skills.import.noProject')}</span>
          ) : null}
        </div>
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={() => setOpen(false)}>{t('settings.skills.import.close')}</Button>
          {tab === 'local' ? (
            <Button variant="ghost" disabled={tabScanning || running} onClick={() => void scanLocal()}>
              {t('settings.skills.import.rescan')}
            </Button>
          ) : null}
          <Button disabled={activeScanId === undefined || selected.size === 0 || running || tabScanning} onClick={() => void run()}>
            {running ? (
              <span className="inline-flex items-center gap-1.5">
                <Spinner className="size-3.5" aria-hidden />
                {t('settings.skills.import.running')}
              </span>
            ) : t('settings.skills.import.run', { count: selected.size })}
          </Button>
        </div>
      </div>
    );
  };

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        data-settings-item="skills.import"
        onClick={() => {
          resetTransient();
          setOpen(true);
        }}
      >
        <Icon name="download" className="me-1.5 size-3.5" />
        {t('settings.skills.import.action')}
      </Button>
      <Dialog open={open} onOpenChange={(next: boolean) => {
        setOpen(next);
        if (!next) resetTransient();
      }}>
        <DialogContent className="max-w-2xl gap-0 overflow-hidden p-0">
          <div className="px-5 pt-5">
            <DialogHeader>
              <DialogTitle>{t('settings.skills.import.title')}</DialogTitle>
              <DialogDescription>{t('settings.skills.import.description')}</DialogDescription>
            </DialogHeader>
            <div className="pt-4">
              <SortableTabsStrip
                items={tabItems}
                activeId={tab}
                onSelect={(id) => {
                  if (id === 'github' || id === 'local') switchTab(id);
                }}
                layoutMode="fit"
                variant="active-pill"
                intrinsicWidth
                pillSize="form"
                className="h-8 w-fit max-w-[20rem]"
              />
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {result !== null ? (
              <ImportResultView result={result} />
            ) : (
              <div className="space-y-4">
                {tab === 'github' ? (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <div className="relative min-w-0 flex-1">
                        <Icon
                          name="github"
                          className="pointer-events-none absolute inset-s-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                          aria-hidden
                        />
                        <Input
                          dir="ltr"
                          value={source}
                          autoFocus
                          disabled={running}
                          className="ps-8"
                          placeholder={t('settings.skills.import.github.placeholder')}
                          aria-label={t('settings.skills.import.github.placeholder')}
                          onChange={(event: React.ChangeEvent<HTMLInputElement>) => setSource(event.target.value)}
                          onKeyDown={(event: React.KeyboardEvent<HTMLInputElement>) => {
                            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                            if (tabScanning || running || source.trim() === '') return;
                            void scanGithub();
                          }}
                        />
                      </div>
                      <Button
                        disabled={tabScanning || running || source.trim() === ''}
                        onClick={() => void scanGithub()}
                      >
                        {githubScanning ? <Spinner className="size-3.5" aria-hidden /> : t('settings.skills.import.github.scan')}
                      </Button>
                    </div>
                    <p className="typography-micro text-muted-foreground">{t('settings.skills.import.github.hint')}</p>
                    {githubError ? (
                      <div role="alert" className="flex items-start gap-2 rounded-lg bg-[var(--status-error)]/10 px-3 py-2 text-[var(--status-error)]">
                        <Icon name="alert" className="mt-0.5 size-3.5 shrink-0" />
                        <p className="min-w-0 typography-meta break-words">{githubError}</p>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="typography-meta text-muted-foreground">
                      {localScanning
                        ? t('settings.skills.import.scanning')
                        : localScan === null ? '' : t('settings.skills.import.local.sources', { count: localScan.sources.length })}
                    </p>
                    <Button size="sm" variant="ghost" disabled={tabScanning || running} onClick={() => void scanLocal()}>
                      {t('settings.skills.import.rescan')}
                    </Button>
                  </div>
                )}

                {localError ? (
                  <div role="alert" className="flex items-start gap-2 rounded-lg bg-[var(--status-error)]/10 px-3 py-2 text-[var(--status-error)]">
                    <Icon name="alert" className="mt-0.5 size-3.5 shrink-0" />
                    <p className="min-w-0 typography-meta break-words">{localError}</p>
                  </div>
                ) : null}

                {tabScanning ? (
                  <div className="tr-tile-inset flex items-center justify-center gap-2 rounded-lg px-3.5 py-6">
                    <Spinner className="size-4" aria-hidden />
                    <span className="typography-meta text-muted-foreground">
                      {githubScanning ? t('settings.skills.import.github.scanning') : t('settings.skills.import.scanning')}
                    </span>
                    <BusyDots />
                  </div>
                ) : null}

                {tab === 'github' && githubScan !== null && !tabScanning ? renderGithubSummary(githubScan) : null}

                {!tabScanning && candidates.length > 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Checkbox
                        checked={allSelected}
                        indeterminate={someSelected}
                        disabled={running || selectable.length === 0}
                        onChange={toggleAll}
                        ariaLabel={t('settings.skills.import.selectAll')}
                      />
                      <span className="typography-meta text-muted-foreground">{t('settings.skills.import.selectAll')}</span>
                      <span className="typography-micro tabular-nums text-muted-foreground">
                        {t('settings.skills.import.selectedCount', { selected: selected.size, total: candidates.length })}
                      </span>
                    </div>
                    {candidates.length >= 5 ? (
                      <div className="relative w-full @sm:w-56">
                        <Icon
                          name="search"
                          className="pointer-events-none absolute inset-s-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                          aria-hidden
                        />
                        <Input
                          inputSize="compact"
                          className="ps-7"
                          value={search}
                          placeholder={t('settings.skills.import.searchPlaceholder')}
                          aria-label={t('settings.skills.import.searchPlaceholder')}
                          onChange={(event: React.ChangeEvent<HTMLInputElement>) => setSearch(event.target.value)}
                        />
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {!tabScanning && tab === 'local' && localScan !== null && localScan.candidates.length === 0 ? (
                  <p className="typography-meta text-muted-foreground">{t('settings.skills.import.empty')}</p>
                ) : null}

                {!tabScanning && groupedCandidates().map((group) => (
                  <div key={group.key} className="space-y-2">
                    {group.label !== null ? (
                      <div className="flex min-w-0 items-baseline gap-2">
                        <span className="typography-ui-label font-medium text-foreground">{group.label}</span>
                        <span className="typography-micro tabular-nums text-muted-foreground">{group.entries.length}</span>
                      </div>
                    ) : null}
                    {group.entries.map((candidate) => (
                      <CandidateCard
                        key={candidate.id}
                        candidate={candidate}
                        checked={selected.has(candidate.id)}
                        duplicate={duplicateSlugs.has(slugOf(candidate))}
                        existingLabel={t('settings.skills.import.existing')}
                        duplicateLabel={t('settings.skills.import.duplicateName')}
                        directoryName={slugOf(candidate)}
                        directoryLabel={t('settings.skills.import.targetDirectory', { name: slugOf(candidate) })}
                        disabled={running}
                        onToggle={() => toggleCandidate(candidate.id)}
                      />
                    ))}
                  </div>
                ))}

                {error ? (
                  <div role="alert" className="rounded-lg bg-[var(--status-error)]/10 px-3 py-2 text-[var(--status-error)]">
                    <p className="typography-meta break-words">{error}</p>
                  </div>
                ) : null}
              </div>
            )}
          </div>

          {footer()}
        </DialogContent>
      </Dialog>
    </>
  );
};

const ImportResultView: React.FC<{ result: SkillImportRunResult }> = ({ result }) => {
  const { t } = useI18n();
  const groups = [
    { key: 'imported', tone: 'success', icon: 'check' as const, label: t('settings.skills.import.imported'), entries: result.imported },
    { key: 'skipped', tone: 'warning', icon: 'alert' as const, label: t('settings.skills.import.skipped'), entries: result.skipped },
    { key: 'failed', tone: 'error', icon: 'close' as const, label: t('settings.skills.import.failed'), entries: result.failed },
  ] as const;

  return (
    <div className="space-y-3">
      <div className="tr-tile-inset rounded-lg px-3.5 py-2.5">
        <p className="typography-ui-label font-medium text-foreground">
          {t('settings.skills.import.result.summary', {
            imported: result.imported.length,
            skipped: result.skipped.length,
            failed: result.failed.length,
          })}
        </p>
      </div>
      {groups.map((group) => (
        group.entries.length === 0 ? null : (
          <div key={group.key} className="space-y-2">
            <div className="flex items-center gap-1.5">
              <Icon
                name={group.icon}
                className={cn(
                  'size-3.5',
                  group.tone === 'success' && 'text-[var(--status-success)]',
                  group.tone === 'warning' && 'text-[var(--status-warning)]',
                  group.tone === 'error' && 'text-[var(--status-error)]',
                )}
              />
              <span className="typography-ui-label font-medium text-foreground">{group.label}</span>
              <span className="typography-micro tabular-nums text-muted-foreground">{group.entries.length}</span>
            </div>
            {group.entries.map((entry) => (
              <div key={entry.id} className="tr-tile flex items-start gap-2 rounded-lg px-3.5 py-2">
                <Icon
                  name={group.icon}
                  className={cn(
                    'mt-0.5 size-3.5 shrink-0',
                    group.tone === 'success' && 'text-[var(--status-success)]',
                    group.tone === 'warning' && 'text-[var(--status-warning)]',
                    group.tone === 'error' && 'text-[var(--status-error)]',
                  )}
                />
                <div className="min-w-0 space-y-0.5">
                  <p className="typography-ui-label min-w-0 truncate font-medium text-foreground">{entry.name}</p>
                  {'reason' in entry ? (
                    <p className="typography-meta break-words text-muted-foreground">{entry.reason}</p>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )
      ))}
    </div>
  );
};
