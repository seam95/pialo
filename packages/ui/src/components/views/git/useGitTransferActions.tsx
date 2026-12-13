import React from 'react';
import { toast } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { GitAPI, GitRemote, GitStatus } from '@/lib/api/types';
import { GitOperationResultError, runGitNetworkOperation } from '@/lib/boundGitNetworkOperation';
import { PendingGitOperationError } from '@/lib/gitOperationRecovery';
import { useI18n } from '@/lib/i18n';
import { captureRuntimeInstance } from '@/lib/runtime-switch';
import { GitOperationStatus } from './GitOperationStatus';
import { SyncActions } from './SyncActions';
import { hasUncommittedTrackedChanges } from './changeStatus';
import { isGitOperationUnresolved, useGitOperationRecovery } from './useGitOperationRecovery';

export function useGitTransferActions({ directory, git, status, remotes, enabled, disabled, refresh }: {
  directory: string | null | undefined;
  git: GitAPI;
  status: GitStatus | null | undefined;
  remotes: GitRemote[];
  enabled: boolean;
  disabled: boolean;
  refresh: (options?: { force?: boolean }) => Promise<void> | void;
}) {
  const { t } = useI18n();
  const [action, setAction] = React.useState<'fetch' | 'pull' | 'sync' | 'publish' | null>(null);
  const running = React.useRef(false);
  const recovery = useGitOperationRecovery(enabled ? directory ?? null : null, git);
  const [publishing, setPublishing] = React.useState<{ directory: string; branch: string; isCurrent: () => boolean } | null>(null);
  const tracking = status?.tracking;
  const trackedRemote = remotes.reduce<GitRemote | null>((selected, remote) => (
    tracking?.startsWith(`${remote.name}/`) && remote.name.length > (selected?.name.length ?? 0) ? remote : selected
  ), null);

  const transfer = async (nextAction: 'fetch' | 'pull' | 'push' | 'sync', remote: GitRemote) => {
    if (!enabled || !directory || !status || running.current || disabled) return;
    const session = recovery.start();
    if (!session) return;
    running.current = true;
    setAction(nextAction === 'push' ? 'publish' : nextAction);
    const isCurrent = captureRuntimeInstance();
    try {
      await runGitNetworkOperation({ directory, action: nextAction, remoteName: remote.name, current: status.current,
        tracking: status.tracking, displayedRemote: remote, git, onOperation: session.onOperation });
      if (!isCurrent()) return;
      if (nextAction === 'fetch') toast.success(t('gitView.toast.fetchedFromRemote', { name: remote.name }));
      if (nextAction === 'pull') toast.success(t('gitView.toast.pulledFromRemote', { name: remote.name }));
      if (nextAction === 'push') toast.success(t('gitView.toast.pushedToUpstream', { name: remote.name }));
      if (nextAction === 'sync') toast.success(t('gitView.toast.syncedChanges'));
    } catch (error) {
      if (isCurrent() && !(error instanceof GitOperationResultError)) {
        const label = t(`gitView.sync.${nextAction}`);
        const description = error instanceof PendingGitOperationError
          ? t(error.reason === 'pending' ? 'gitView.operation.recovery.reconciling' : `gitView.operation.recovery.${error.reason}`)
          : error instanceof Error && error.message === 'publish-selection-stale'
            ? t('gitView.publish.stale') : error instanceof Error ? error.message : undefined;
        toast.error(t('gitView.toast.syncActionFailed', { action: label }), { description });
      }
    } finally {
      session.finish();
      if (isCurrent()) refresh();
      running.current = false;
      setAction(null);
    }
  };

  const publish = () => {
    if (!directory || !status?.current) return;
    if (trackedRemote) { void transfer('push', trackedRemote); return; }
    if (tracking || remotes.length === 0) return;
    setPublishing({ directory, branch: status.current, isCurrent: captureRuntimeInstance() });
  };

  return {
    recovery,
    active: action !== null,
    controls: enabled && remotes.length > 0 ? (
      <SyncActions
        syncAction={action}
        remotes={remotes}
        onFetch={(remote) => void transfer('fetch', remote)}
        onPull={(remote) => void transfer('pull', remote)}
        onSync={(remote) => void transfer('sync', remote)}
        onPublish={publish}
        currentBranch={status?.current}
        hasTracking={Boolean(tracking)}
        trackingRemoteName={trackedRemote?.name}
        aheadCount={status?.ahead}
        behindCount={status?.behind}
        hasUncommittedChanges={hasUncommittedTrackedChanges(status?.files)}
        disabled={disabled || recovery.blocked || Boolean(status?.attentionReason || status?.mergeInProgress || status?.rebaseInProgress)}
      />
    ) : null,
    feedback: enabled ? (
      <>
        {recovery.entry && (isGitOperationUnresolved(recovery.entry) || 'error' in recovery.entry.operation) ? (
          <GitOperationStatus entry={recovery.entry} onRefresh={() => void recovery.refresh(() => refresh({ force: true }))} onCancel={recovery.cancel} className="mx-3 mb-2" />
        ) : null}
        <Dialog open={publishing !== null && publishing.directory === directory && publishing.isCurrent()}
          onOpenChange={(open) => { if (!open) setPublishing(null); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t('gitView.publish.title')}</DialogTitle>
              <DialogDescription>{t('gitView.publish.description', { branch: publishing?.branch ?? '' })}</DialogDescription>
            </DialogHeader>
            <div className="flex flex-wrap gap-2">
              {remotes.map((remote) => (
                <Button key={remote.name} variant="outline" onClick={() => {
                  setPublishing(null);
                  if (!publishing?.isCurrent() || publishing.directory !== directory || publishing.branch !== status?.current || tracking) {
                    toast.error(t('gitView.publish.stale'));
                    return;
                  }
                  void transfer('push', remote);
                }}>{remote.name}</Button>
              ))}
            </div>
          </DialogContent>
        </Dialog>
      </>
    ) : null,
  };
}
