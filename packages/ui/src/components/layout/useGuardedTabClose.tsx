import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui';
import { closeBtwTab } from '@/components/chat/btw/closeBtwTab';
import { discardFileDrafts, fileDraftKey, useFileDraftsStore } from '@/lib/fileDrafts';
import { useI18n } from '@/lib/i18n';
import { getBtwSessionID } from '@/lib/sessionBtwMetadata';
import { getAllSyncSessionMap } from '@/sync/sync-refs';
import { useBtwStore } from '@/stores/useBtwStore';
import { useTerminalStore } from '@/stores/useTerminalStore';
import { useUIStore } from '@/stores/useUIStore';
import { parseBtwTabDedupeKey } from '@/stores/ui/contextTabs';
import type { ContextPanelTab } from '@/stores/ui/types';

type PendingClose = {
  tabIds: string[];
  unsavedFilePaths: string[];
  btwParentIds: string[];
  otherTabIds: string[];
  activeTerminalIds: string[];
  unsavedCount: number;
  btwCount: number;
  terminalCount: number;
};

const ACTIVE_TERMINAL_LIFECYCLES = new Set(['starting', 'running', 'stopping']);

const isSubstantiveBtwTab = (parentSessionId: string): boolean => {
  const session = getAllSyncSessionMap().get(parentSessionId);
  if (getBtwSessionID(session)) return true;
  const panel = useBtwStore.getState().byParent[parentSessionId];
  return Boolean(panel?.creating || panel?.pending || panel?.replacing);
};

export function useGuardedTabClose(
  directoryKey: string,
  tabs: readonly ContextPanelTab[],
) {
  const { t } = useI18n();
  const closeContextPanelTabs = useUIStore((state) => state.closeContextPanelTabs);
  const draftKeys = useFileDraftsStore(useShallow((state) => Object.keys(state.drafts)));
  const [pending, setPending] = React.useState<PendingClose | null>(null);

  const executeClose = React.useCallback(async (plan: PendingClose) => {
    if (!directoryKey) return;
    if (plan.unsavedFilePaths.length > 0) {
      discardFileDrafts(plan.unsavedFilePaths);
    }
    if (plan.otherTabIds.length > 0) {
      closeContextPanelTabs(directoryKey, plan.otherTabIds);
    }

    for (const parentSessionId of plan.btwParentIds) {
      const closed = await closeBtwTab(directoryKey, parentSessionId);
      if (!closed) {
        toast.error(t('guardedClose.btwRetry'));
      }
    }
  }, [closeContextPanelTabs, directoryKey, t]);

  const requestCloseTabs = React.useCallback((tabIds: readonly string[], options?: { terminalTabIds?: readonly string[] }) => {
    if (!directoryKey || (tabIds.length === 0 && !options?.terminalTabIds?.length)) return;
    const drafts = useFileDraftsStore.getState().drafts;
    const unsavedFilePaths: string[] = [];
    const btwParentIds: string[] = [];
    const otherTabIds: string[] = [];
    let btwRiskCount = 0;

    for (const id of tabIds) {
      const tab = tabs.find((entry) => entry.id === id);
      if (!tab) {
        otherTabIds.push(id);
        continue;
      }
      const btwParentId = parseBtwTabDedupeKey(tab.dedupeKey);
      if (btwParentId) {
        btwParentIds.push(btwParentId);
        if (isSubstantiveBtwTab(btwParentId)) btwRiskCount += 1;
        continue;
      }
      otherTabIds.push(id);
      if (tab.mode === 'file' && tab.targetPath && fileDraftKey(tab.targetPath) in drafts) {
        unsavedFilePaths.push(tab.targetPath);
      }
    }

    const terminalTabIds = options?.terminalTabIds ?? [];
    const terminalState = useTerminalStore.getState().getDirectoryState(directoryKey);
    const activeTerminalIds = terminalTabIds.filter((id) => {
      const term = terminalState?.tabs.find((entry) => entry.id === id);
      return Boolean(term && ACTIVE_TERMINAL_LIFECYCLES.has(term.lifecycle));
    });

    const plan: PendingClose = {
      tabIds: [...tabIds],
      unsavedFilePaths,
      btwParentIds,
      otherTabIds,
      activeTerminalIds,
      unsavedCount: unsavedFilePaths.length,
      btwCount: btwRiskCount,
      terminalCount: activeTerminalIds.length,
    };

    if (plan.unsavedCount === 0 && plan.btwCount === 0 && plan.terminalCount === 0) {
      void executeClose(plan);
      return;
    }
    setPending(plan);
  }, [directoryKey, executeClose, tabs]);

  const unsavedMark = React.useMemo(() => {
    const unsavedKeys = new Set(draftKeys);
    return (tab: ContextPanelTab): React.ReactNode => (
      tab.mode === 'file' && tab.targetPath && unsavedKeys.has(fileDraftKey(tab.targetPath))
        ? <span role="img" aria-label={t('filesView.unsaved.title')} className="me-1 size-1.5 shrink-0 rounded-full bg-current" />
        : undefined
    );
  }, [draftKeys, t]);

  const dialog = (
    <Dialog open={pending !== null} onOpenChange={(open) => { if (!open) setPending(null); }}>
      <DialogContent className="max-w-md" data-guarded-close-dialog="true">
        <DialogHeader>
          <DialogTitle>{t('guardedClose.title')}</DialogTitle>
          <DialogDescription>{t('guardedClose.description')}</DialogDescription>
        </DialogHeader>
        {pending ? (
          <ul className="space-y-1 typography-meta text-foreground">
            {pending.unsavedCount > 0 ? (
              <li>• {t('guardedClose.unsavedFiles', { count: pending.unsavedCount })}</li>
            ) : null}
            {pending.btwCount > 0 ? (
              <li>• {t('guardedClose.btwBranches', { count: pending.btwCount })}</li>
            ) : null}
            {pending.terminalCount > 0 ? (
              <li>• {t('guardedClose.activeTerminals', { count: pending.terminalCount })}</li>
            ) : null}
          </ul>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setPending(null)}>
            {t('guardedClose.cancel')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => {
              const plan = pending;
              setPending(null);
              if (plan) void executeClose(plan);
            }}
          >
            {t('guardedClose.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { requestCloseTabs, unsavedMark, dialog };
}
