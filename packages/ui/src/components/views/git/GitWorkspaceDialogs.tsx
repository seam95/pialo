import React from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useI18n } from '@/lib/i18n';
import { BranchIntegrationSection } from './BranchIntegrationSection';
import { IntegrateCommitsSection } from './IntegrateCommitsSection';
import { GitLogDialog } from './GitLogDialog';
import { StashesDialog } from './StashesDialog';
import { ConflictDialog } from './ConflictDialog';
import { DirtyBranchSwitchDialog } from './DirtyBranchSwitchDialog';
import { StashDialog } from './StashDialog';
import type { GitWorkspaceController } from './useGitWorkspaceController';

interface GitWorkspaceDialogsProps {
  controller: GitWorkspaceController;
}

export const GitWorkspaceDialogs: React.FC<GitWorkspaceDialogsProps> = ({ controller }) => {
  const { t } = useI18n();
  const {
    git,
    gitDirectory,
    status,
    log,
    isLogLoading,
    isBusy,
    localBranches,
    remoteBranches,
    remoteIntegrationTargets,
    transfers,
    canShowBranchWorkflows,
    integrateCommitsProps,
    defaultTargetBranch,
    updateTargetBranch,
    integrateRefreshKey,
    stagedChangeEntries,
    dialogs,
  } = controller;

  return (
    <>
      <Dialog
        open={dialogs.isUpdateBranchDialogOpen}
        onOpenChange={(open) => {
          if (!open && dialogs.branchOperation !== null) return;
          dialogs.setIsUpdateBranchDialogOpen(open);
        }}
      >
        <DialogContent className="max-w-2xl min-h-[26rem]">
          <DialogHeader>
            <DialogTitle>{t('gitView.branch.updateTitle')}</DialogTitle>
            <DialogDescription>
              {t('gitView.branch.updateDescriptionPrefix')}{' '}
              <span className="font-mono text-foreground">{status?.current ?? ''}</span>.
            </DialogDescription>
          </DialogHeader>
          {canShowBranchWorkflows ? (
            <BranchIntegrationSection
              mode="bare"
              currentBranch={status?.current}
              localBranches={localBranches}
              remoteBranches={remoteIntegrationTargets}
              defaultTargetBranch={updateTargetBranch}
              onMerge={dialogs.handleMerge}
              onRebase={dialogs.handleRebase}
              disabled={isBusy || transfers.active}
              isOperating={dialogs.branchOperation !== null}
              operationLogs={dialogs.operationLogs}
              onOperationComplete={dialogs.handleOperationComplete}
            />
          ) : (
            <p className="typography-meta text-muted-foreground">{t('gitView.branch.actionsUnavailable')}</p>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={dialogs.isIntegrateCommitsDialogOpen} onOpenChange={dialogs.setIsIntegrateCommitsDialogOpen}>
        <DialogContent className="max-w-2xl min-h-[26rem]">
          <DialogHeader>
            <DialogTitle>{t('gitView.integrate.title')}</DialogTitle>
            <DialogDescription>
              {integrateCommitsProps ? (
                <span className="font-mono text-foreground">
                  {integrateCommitsProps.sourceBranch} → {defaultTargetBranch}
                </span>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          {integrateCommitsProps ? (
            <IntegrateCommitsSection
              key={integrateCommitsProps.worktreeMetadata.path}
              repoRoot={integrateCommitsProps.repoRoot}
              sourceBranch={integrateCommitsProps.sourceBranch}
              worktreeMetadata={integrateCommitsProps.worktreeMetadata}
              localBranches={localBranches}
              defaultTargetBranch={defaultTargetBranch}
              refreshKey={integrateRefreshKey}
              showHeader={false}
              onRefresh={dialogs.handleRefreshIntegrate}
              onCleanupComplete={() => dialogs.setIsIntegrateCommitsDialogOpen(false)}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <GitLogDialog
        mode={dialogs.gitLogDialogMode}
        onOpenChange={(open) => { if (!open) dialogs.setGitLogDialogMode(null); }}
        directory={gitDirectory ?? undefined}
        git={git}
        log={log}
        isLogLoading={isLogLoading}
        logMaxCount={dialogs.logMaxCountLocal}
        onLogMaxCountChange={dialogs.handleLogMaxCountChange}
        onRefreshHistory={() => { void dialogs.refreshLog(); }}
        expandedCommitHashes={dialogs.expandedCommitHashes}
        onToggleCommit={dialogs.handleToggleCommit}
        commitFilesMap={dialogs.commitFilesMap}
        loadingCommitHashes={dialogs.loadingCommitHashes}
        onCopyHash={dialogs.handleCopyCommitHash}
        localBranches={localBranches}
        remoteBranches={remoteBranches}
        branchDivider={dialogs.historyBranchDivider}
        onConflict={dialogs.handleGraphConflict}
        onActionSuccess={dialogs.handleGraphActionSuccess}
      />

      <StashesDialog
        open={dialogs.isStashesDialogOpen}
        onOpenChange={dialogs.setIsStashesDialogOpen}
        directory={gitDirectory}
        hasUncommittedChanges={(status?.files?.length ?? 0) > 0}
        hasStagedChanges={stagedChangeEntries.length > 0}
        uncommittedFileCount={status?.files?.length ?? 0}
        onChanged={dialogs.handleStashesChanged}
      />

      {gitDirectory ? (
        <ConflictDialog
          open={dialogs.conflictDialogOpen}
          onOpenChange={dialogs.setConflictDialogOpen}
          conflictFiles={dialogs.conflictFiles}
          directory={gitDirectory}
          operation={dialogs.conflictOperation}
          onAbort={dialogs.handleAbortConflict}
          onClearState={dialogs.clearConflictState}
        />
      ) : null}

      <DirtyBranchSwitchDialog
        open={dialogs.pendingDirtySwitchBranch !== null}
        onOpenChange={(open) => { if (!open) dialogs.setPendingDirtySwitchBranch(null); }}
        targetBranch={dialogs.pendingDirtySwitchBranch ?? ''}
        changedFileCount={status?.files?.length ?? 0}
        onCommitAndSwitch={dialogs.handleCommitAndDirtySwitch}
        onGenerateMessage={async () => ''}
        onRevertAndSwitch={dialogs.handleRevertAndDirtySwitch}
      />

      <StashDialog
        open={dialogs.stashDialogOpen}
        onOpenChange={dialogs.setStashDialogOpen}
        operation={dialogs.stashDialogOperation}
        targetBranch={dialogs.stashDialogBranchLabel || dialogs.stashDialogBranch}
        onConfirm={dialogs.handleStashAndRetry}
      />
    </>
  );
};
