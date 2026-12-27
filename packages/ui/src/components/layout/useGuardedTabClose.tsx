import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui';
import { btwPendingComposerKey } from '@/lib/btw';
import { createChatDraftIdentity, hasChatDraftText } from '@/lib/chatDraftPersistence';
import { closeBtwTab } from '@/components/chat/btw/closeBtwTab';
import { fileDraftKey, flushFileDraftAutoSavers, hasFileDraftAutoSaver, useFileDraftsStore } from '@/lib/fileDrafts';
import { useI18n } from '@/lib/i18n';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { getBtwSessionID } from '@/lib/sessionBtwMetadata';
import { getAllSyncSessionMap } from '@/sync/sync-refs';
import { useBtwStore } from '@/stores/useBtwStore';
import { useUIStore } from '@/stores/useUIStore';
import { parseBtwTabDedupeKey } from '@/stores/ui/contextTabs';
import type { ContextPanelTab } from '@/stores/ui/types';

type PendingClose = {
  tabIds: string[];
  unsavedFilePaths: string[];
  btwParentIds: string[];
  otherTabIds: string[];
  unsavedCount: number;
  btwCount: number;
};

const isSubstantiveBtwTab = (directoryKey: string, parentSessionId: string): boolean => {
  const session = getAllSyncSessionMap().get(parentSessionId);
  if (getBtwSessionID(session)) return true;
  const panel = useBtwStore.getState().byParent[parentSessionId];
  if (panel?.creating || panel?.pending || panel?.replacing) return true;
  const pendingIdentity = createChatDraftIdentity(getRuntimeKey(), directoryKey, btwPendingComposerKey(parentSessionId));
  return hasChatDraftText(pendingIdentity);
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

  const finishRequestClose = React.useCallback((plan: PendingClose) => {
    if (plan.unsavedCount === 0 && plan.btwCount === 0) {
      void executeClose(plan);
      return;
    }
    setPending(plan);
  }, [executeClose]);

  const requestCloseTabs = React.useCallback((tabIds: readonly string[]) => {
    if (!directoryKey || tabIds.length === 0) return;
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
        if (isSubstantiveBtwTab(directoryKey, btwParentId)) btwRiskCount += 1;
        continue;
      }
      otherTabIds.push(id);
      if (tab.mode === 'file' && tab.targetPath && fileDraftKey(tab.targetPath) in drafts) {
        unsavedFilePaths.push(tab.targetPath);
      }
    }

    if (unsavedFilePaths.length > 0 && hasFileDraftAutoSaver()) {
      void flushFileDraftAutoSavers(unsavedFilePaths).then((stillUnsaved) => {
        finishRequestClose({
          tabIds: [...tabIds],
          unsavedFilePaths: stillUnsaved,
          btwParentIds,
          otherTabIds,
          unsavedCount: stillUnsaved.length,
          btwCount: btwRiskCount,
        });
      });
      return;
    }

    finishRequestClose({
      tabIds: [...tabIds],
      unsavedFilePaths,
      btwParentIds,
      otherTabIds,
      unsavedCount: unsavedFilePaths.length,
      btwCount: btwRiskCount,
    });
  }, [directoryKey, finishRequestClose, tabs]);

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
              <li>• {t(pending.unsavedCount === 1 ? 'guardedClose.unsavedFilesSingle' : 'guardedClose.unsavedFilesPlural', { count: pending.unsavedCount })}</li>
            ) : null}
            {pending.btwCount > 0 ? (
              <li>• {t(pending.btwCount === 1 ? 'guardedClose.btwBranchesSingle' : 'guardedClose.btwBranchesPlural', { count: pending.btwCount })}</li>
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
