import React from 'react';
import type { GitAPI, GitNetworkOperation } from '@/lib/api/types';
import type { GitOperationRead } from '@/lib/boundGitNetworkOperation';
import { gitOperationRecoveryOwner, type PendingGitReference } from '@/lib/gitOperationRecovery';
import { captureRuntimeInstance, getRuntimeKey } from '@/lib/runtime-switch';

type RecoveryGit = Pick<GitAPI, 'getNetworkOperation' | 'cancelNetworkOperation'>;

export type GitOperationRecoverySession = {
  onOperation: (read: GitOperationRead) => void;
  finish: () => void;
  isCurrent: () => boolean;
};

export type GitActionRecovery = {
  entry: GitOperationRead | null;
  blocked: boolean;
  start: () => GitOperationRecoverySession | null;
  refresh: (afterwards?: () => Promise<void> | void) => Promise<void>;
  cancel: () => Promise<void>;
};

const UNRESOLVED_STATES = new Set<GitNetworkOperation['state']>(['planned', 'running', 'outcome-unknown']);

export const isGitOperationUnresolved = (read: GitOperationRead): boolean => (
  read.availability === 'unavailable' || UNRESOLVED_STATES.has(read.operation.state)
);

/**
 * Watches a clone or checkout transfer this machine started, so the dialog can
 * show it and offer a check or a cancel instead of starting it twice.
 */
export function useGitOperationRecovery(
  scope: string | null,
  git: RecoveryGit & Partial<Pick<GitAPI, 'getNetworkContext'>>,
): GitActionRecovery {
  const [entry, setEntry] = React.useState<GitOperationRead | null>(null);
  const [pendingCount, setPendingCount] = React.useState(0);
  const [storageProblem, setStorageProblem] = React.useState<'storage' | 'capacity' | null>(null);
  const mountedRef = React.useRef(true);
  const scopeRef = React.useRef(scope);
  scopeRef.current = scope;
  const lastReadRef = React.useRef<GitOperationRead | null>(null);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const readReferences = React.useCallback((runtime: string): Promise<PendingGitReference[]> => {
    gitOperationRecoveryOwner.hydrate();
    const snapshot = gitOperationRecoveryOwner.getSnapshot();
    setStorageProblem(snapshot.problem);
    return gitOperationRecoveryOwner.runtimeKey(runtime).then((key) => snapshot.references.filter((reference) => (
      reference.runtimeKey === key && (scope === 'clone' ? reference.operation === 'clone' : reference.operation !== 'clone')
    )));
  }, [scope]);

  React.useEffect(() => {
    if (!scope) {
      setEntry(null);
      setPendingCount(0);
      setStorageProblem(null);
      return;
    }
    const runtime = getRuntimeKey();
    const isCurrent = captureRuntimeInstance();
    let cancelled = false;
    const active = () => !cancelled && mountedRef.current && scopeRef.current === scope && isCurrent();
    lastReadRef.current = null;
    setEntry(null);
    setPendingCount(0);
    void readReferences(runtime).then(async (savedReferences) => {
      if (!active()) return;
      let references = savedReferences;
      if (scope !== 'clone' && references.length > 0 && git.getNetworkContext) {
        const context = await git.getNetworkContext(scope);
        references = references.filter((reference) => reference.repositoryId === context.repositoryId);
      }
      if (!active()) return;
      setPendingCount(references.length);
      const target = references[0];
      if (!target) return;
      const read = await gitOperationRecoveryOwner.reconcile(target, git, runtime, active);
      if (!active()) return;
      if (!read) {
        // The saved transfer no longer answers on this server; do not hold the
        // dialog closed for a reference that cannot be shown or cancelled.
        setPendingCount(0);
        return;
      }
      lastReadRef.current = read;
      setEntry(read);
      if (isGitOperationUnresolved(read)) {
        setPendingCount(references.length);
        return;
      }
      setPendingCount(0);
    }).catch(() => {
      if (active()) setStorageProblem('storage');
    });
    return () => { cancelled = true; };
  }, [git, scope, readReferences]);

  const blocked = storageProblem !== null || pendingCount > 0 || Boolean(entry && isGitOperationUnresolved(entry));

  const start = React.useCallback((): GitOperationRecoverySession | null => {
    if (!scope || blocked) return null;
    const runtime = getRuntimeKey();
    const isCurrent = captureRuntimeInstance();
    let current = true;
    lastReadRef.current = null;
    setEntry(null);
    return {
      onOperation: (read) => {
        if (!current || !isCurrent() || !mountedRef.current || scopeRef.current !== scope || read.runtimeKey !== runtime) return;
        lastReadRef.current = read;
        setEntry(read);
        setPendingCount(read.availability === 'available' && isGitOperationUnresolved(read) ? 1 : 0);
      },
      finish: () => {
        current = false;
        if (!mountedRef.current || scopeRef.current !== scope || !isCurrent()) return;
        const read = lastReadRef.current;
        if (read) void gitOperationRecoveryOwner.complete(read, isCurrent).catch(() => setStorageProblem('storage'));
        setPendingCount(0);
        const snapshot = gitOperationRecoveryOwner.getSnapshot();
        setStorageProblem(snapshot.problem);
      },
      isCurrent: () => current && scopeRef.current === scope && isCurrent(),
    };
  }, [blocked, scope]);

  const refresh = React.useCallback(async (afterwards?: () => Promise<void> | void) => {
    if (!entry) return;
    const runtime = getRuntimeKey();
    if (entry.runtimeKey !== runtime) return;
    const isCurrent = captureRuntimeInstance();
    try {
      const operation = await git.getNetworkOperation(entry.operation.operationId);
      if (!mountedRef.current || !isCurrent()) return;
      const read: GitOperationRead = { runtimeKey: entry.runtimeKey, operation, availability: 'available' };
      setEntry(read);
      await gitOperationRecoveryOwner.complete(read, isCurrent);
      if (!mountedRef.current || !isCurrent()) return;
      if (!isGitOperationUnresolved(read)) {
        setPendingCount(0);
        const snapshot = gitOperationRecoveryOwner.getSnapshot();
        setStorageProblem(snapshot.problem);
      }
    } catch {
      if (!mountedRef.current || !isCurrent()) return;
      setEntry({ ...entry, availability: 'unavailable' });
    }
    if (afterwards && mountedRef.current && isCurrent()) await afterwards();
  }, [entry, git]);

  const cancel = React.useCallback(async () => {
    if (!entry) return;
    const runtime = getRuntimeKey();
    if (entry.runtimeKey !== runtime) return;
    const isCurrent = captureRuntimeInstance();
    try {
      const operation = await git.cancelNetworkOperation(entry.operation.operationId);
      if (!mountedRef.current || !isCurrent()) return;
      const read: GitOperationRead = { runtimeKey: entry.runtimeKey, operation, availability: 'available' };
      setEntry(read);
      setPendingCount(isGitOperationUnresolved(read) ? 1 : 0);
      await gitOperationRecoveryOwner.complete(read, isCurrent);
    } catch {
      if (!mountedRef.current || !isCurrent()) return;
      await refresh();
    }
  }, [entry, git, refresh]);

  return { entry, blocked, start, refresh, cancel };
}
