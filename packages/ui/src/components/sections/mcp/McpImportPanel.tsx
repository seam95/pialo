import React from 'react';
import type { McpScanResult } from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { SettingsChipGroup } from '@/components/sections/shared/SettingsSection';
import { piClient } from '@/lib/pi/client';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

interface McpImportPanelProps {
  directory: string | null;
  onImported: () => void;
}

interface ImportSummary {
  imported: Array<{ name: string }>;
  skipped: Array<{ name: string; reason: string }>;
  failed: Array<{ name: string; reason: string }>;
}

const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

export const McpImportPanel: React.FC<McpImportPanelProps> = ({ directory, onImported }) => {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const [scan, setScan] = React.useState<McpScanResult | null>(null);
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(new Set());
  const [scope, setScope] = React.useState<'user' | 'project'>(directory ? 'project' : 'user');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<ImportSummary | null>(null);

  const scanNow = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const next = await piClient.scanMcp(directory);
      setScan(next);
      setSelected(new Set());
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id: string): void => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const runScan = async (): Promise<void> => {
    if (!scan || selected.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await piClient.runMcpImport({
        scanId: scan.scanId,
        candidateIds: [...selected],
        scope,
        directory: directory ?? undefined,
      });
      setResult(outcome);
      setScan(null);
      onImported();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  const riskLabels = (risk: McpScanResult['candidates'][number]['risk']): string => risk
    .map((entry) => t(`settings.mcp.import.risk.${entry === 'value-commands' ? 'valueCommands' : entry === 'plain-http' ? 'plainHttp' : 'credentials'}` as const))
    .join(' · ');

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        data-settings-item="mcp.import"
        onClick={() => {
          setOpen(true);
          void scanNow();
        }}
      >
        <Icon name="download" className="size-3.5" />
        {t('settings.mcp.import.action')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t('settings.mcp.import.title')}</DialogTitle>
            <DialogDescription>{t('settings.mcp.import.description')}</DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] space-y-4 overflow-y-auto pe-1">
            <div className="flex flex-wrap items-center justify-end gap-2">
              <span className="typography-meta text-muted-foreground">{t('settings.skills.import.scope')}</span>
              <SettingsChipGroup
                value={scope}
                options={[
                  { value: 'user', label: t('settings.skills.import.user'), disabled: directory !== null },
                  { value: 'project', label: t('settings.skills.import.project'), disabled: directory === null },
                ]}
                onChange={setScope}
                aria-label={t('settings.skills.import.scope')}
              />
              {directory === null ? (
                <span className="typography-micro text-muted-foreground">{t('settings.skills.import.noProject')}</span>
              ) : null}
            </div>

            {error ? <p role="alert" className="typography-meta text-[var(--status-error)]">{error}</p> : null}

            {result ? (
              <div className="space-y-3">
                <div>
                  <p className="typography-ui-label font-medium text-[var(--status-success)]">{t('settings.skills.import.imported')}</p>
                  {result.imported.map((entry) => <p key={entry.name} className="typography-meta text-muted-foreground">{entry.name}</p>)}
                </div>
                {result.skipped.length > 0 ? (
                  <div>
                    <p className="typography-ui-label font-medium">{t('settings.skills.import.skipped')}</p>
                    {result.skipped.map((entry) => <p key={entry.name} className="typography-meta text-muted-foreground">{entry.name}: {entry.reason}</p>)}
                  </div>
                ) : null}
                {result.failed.length > 0 ? (
                  <div>
                    <p className="typography-ui-label font-medium text-[var(--status-error)]">{t('settings.skills.import.failed')}</p>
                    {result.failed.map((entry) => <p key={entry.name} className="typography-meta text-muted-foreground">{entry.name}: {entry.reason}</p>)}
                  </div>
                ) : null}
              </div>
            ) : null}

            {busy && !scan ? <p className="typography-meta text-muted-foreground">{t('settings.capability.state.loading')}</p> : null}
            {scan && scan.candidates.length === 0 ? (
              <p className="typography-meta text-muted-foreground">{t('settings.mcp.import.empty')}</p>
            ) : null}
            {scan && scan.candidates.length > 0 ? (
              <div className="flex items-center gap-2 typography-meta">
                <Checkbox
                  ariaLabel={t('settings.skills.import.selectAll')}
                  checked={selected.size === scan.candidates.length}
                  onChange={() => setSelected(
                    selected.size === scan.candidates.length ? new Set() : new Set(scan.candidates.map((candidate) => candidate.id)),
                  )}
                />
                <button
                  type="button"
                  className="text-foreground"
                  onClick={() => setSelected(
                    selected.size === scan.candidates.length ? new Set() : new Set(scan.candidates.map((candidate) => candidate.id)),
                  )}
                >
                  {t('settings.skills.import.selectAll')}
                </button>
              </div>
            ) : null}
            {scan?.sources.map((source) => {
              const candidates = scan.candidates.filter((candidate) => candidate.tool === source.tool);
              if (candidates.length === 0 && !source.error) return null;
              return (
                <div key={source.tool} className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="typography-ui-label font-medium">{source.label}</span>
                    <span dir="ltr" className="typography-code text-muted-foreground">{source.path}</span>
                  </div>
                  {source.error ? <p className="typography-meta text-[var(--status-warning)]">{source.error}</p> : null}
                  {candidates.map((candidate) => {
                    const checked = selected.has(candidate.id);
                    return (
                      <div
                        key={candidate.id}
                        role="checkbox"
                        aria-checked={checked}
                        aria-label={candidate.name}
                        tabIndex={0}
                        onClick={() => toggle(candidate.id)}
                        onKeyDown={(event) => {
                          if (event.target !== event.currentTarget) return;
                          if (event.key !== ' ' && event.key !== 'Enter') return;
                          event.preventDefault();
                          toggle(candidate.id);
                        }}
                        className={cn(
                          'tr-tile tr-tile-hover flex cursor-pointer items-start gap-2.5 rounded-lg px-3.5 py-2.5 transition-colors',
                          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)]',
                          checked && 'bg-interactive-selection border-[var(--interactive-border)]',
                        )}
                      >
                        <span className="mt-0.5">
                          <Checkbox checked={checked} onChange={() => toggle(candidate.id)} ariaLabel={candidate.name} />
                        </span>
                        <span className="min-w-0 space-y-0.5">
                          <span className="block typography-ui-label font-medium text-foreground">{candidate.name} <span className="typography-micro font-normal text-muted-foreground">{candidate.transport}</span></span>
                          <span dir="ltr" className="block typography-micro break-all font-mono text-muted-foreground">{candidate.target}</span>
                          {candidate.risk.length > 0 ? <span className="block typography-micro text-[var(--status-warning)]">{riskLabels(candidate.risk)}</span> : null}
                          {candidate.disabled ? <span className="block typography-micro text-muted-foreground">{t('settings.mcp.import.disabled')}</span> : null}
                        </span>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
          <DialogFooter>
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>{t('settings.skills.import.close')}</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void scanNow()}>{t('settings.skills.import.rescan')}</Button>
            <Button size="sm" disabled={!scan || selected.size === 0 || busy} onClick={() => void runScan()}>
              {busy ? t('settings.skills.import.running') : t('settings.skills.import.run')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
