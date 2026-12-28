import React from 'react';
import { z } from 'zod';

import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { usePlanModeStore } from '@/stores/usePlanModeStore';

const apiErrorPayloadSchema = z.object({
  error: z.string().optional(),
});

export interface LoadedPlanFileSnapshot {
  scopeKey: string;
  absolutePath: string;
  content: string | null;
  sha256: string | null;
  loading: boolean;
  error: string | null;
}

export interface UseSessionPlanFileInput {
  visible: boolean;
  pauseRefresh?: boolean;
  runtimeKey: string;
  sessionId: string | null;
  targetDirectory: string | null;
  absolutePlanPath: string | null;
  scopeKey: string;
  planHash: string | null;
  planRevision: number;
  isDirty: boolean;
  loadFailedMessage: string;
}

export interface UseSessionPlanFileResult {
  snapshot: LoadedPlanFileSnapshot | null;
  retry: () => void;
}

export const useSessionPlanFile = ({
  visible,
  pauseRefresh = false,
  runtimeKey,
  sessionId,
  targetDirectory,
  absolutePlanPath,
  scopeKey,
  planHash,
  planRevision,
  isDirty,
  loadFailedMessage,
}: UseSessionPlanFileInput): UseSessionPlanFileResult => {
  const { files } = useRuntimeAPIs();
  const prevDirtyRef = React.useRef(isDirty);
  const [reloadNonce, setReloadNonce] = React.useState(0);
  const loadSeqRef = React.useRef(0);
  const [snapshot, setSnapshot] = React.useState<LoadedPlanFileSnapshot>({
    scopeKey: '',
    absolutePath: '',
    content: null,
    sha256: null,
    loading: false,
    error: null,
  });

  React.useEffect(() => {
    const wasDirty = prevDirtyRef.current;
    prevDirtyRef.current = isDirty;
    if (!wasDirty || isDirty || !visible || !sessionId || !targetDirectory) return;
    setReloadNonce((value) => value + 1);
    void usePlanModeStore.getState().loadSessionPlan(sessionId, targetDirectory, runtimeKey);
  }, [isDirty, runtimeKey, sessionId, targetDirectory, visible]);

  React.useEffect(() => {
    if (!visible || pauseRefresh || !absolutePlanPath || !targetDirectory || !scopeKey) {
      return;
    }

    const requestSeq = ++loadSeqRef.current;
    let cancelled = false;

    setSnapshot((prev) => ({
      scopeKey,
      absolutePath: absolutePlanPath,
      content: prev.scopeKey === scopeKey ? prev.content : null,
      sha256: prev.scopeKey === scopeKey ? prev.sha256 : null,
      loading: true,
      error: null,
    }));

    const load = async (): Promise<void> => {
      try {
        let content = '';
        let sha256: string | null = null;

        if (files.readFile) {
          const result = await files.readFile(absolutePlanPath, {
            directory: targetDirectory,
            fresh: true,
          });
          content = result.content ?? '';
          sha256 = result.sha256 ?? null;
        } else {
          const params = new URLSearchParams({
            path: absolutePlanPath,
            directory: targetDirectory,
          });
          const response = await runtimeFetch(`/api/fs/read?${params.toString()}`, {
            cache: 'no-store',
            signal: AbortSignal.timeout(30_000),
          });
          if (!response.ok) {
            const raw: unknown = await response.json().catch(() => null);
            const parsed = apiErrorPayloadSchema.safeParse(raw);
            const message = parsed.success && parsed.data.error
              ? parsed.data.error
              : (response.statusText || loadFailedMessage);
            throw new Error(message);
          }
          content = await response.text();
          sha256 = response.headers.get('x-file-sha256') ?? null;
        }

        if (cancelled || loadSeqRef.current !== requestSeq) return;
        setSnapshot({
          scopeKey,
          absolutePath: absolutePlanPath,
          content,
          sha256,
          loading: false,
          error: null,
        });
      } catch (caught) {
        if (cancelled || loadSeqRef.current !== requestSeq) return;
        const message = caught instanceof Error && caught.message.trim().length > 0
          ? caught.message
          : loadFailedMessage;
        setSnapshot((prev) => ({
          scopeKey,
          absolutePath: absolutePlanPath,
          content: prev.scopeKey === scopeKey ? prev.content : null,
          sha256: null,
          loading: false,
          error: message,
        }));
      }
    };

    void load();

    return () => {
      cancelled = true;
    };
  }, [absolutePlanPath, files, loadFailedMessage, pauseRefresh, planHash, planRevision, reloadNonce, scopeKey, targetDirectory, visible]);

  const retry = React.useCallback(() => {
    setReloadNonce((value) => value + 1);
    if (sessionId && targetDirectory) {
      void usePlanModeStore.getState().loadSessionPlan(sessionId, targetDirectory, runtimeKey);
    }
  }, [runtimeKey, sessionId, targetDirectory]);

  return {
    snapshot: snapshot.scopeKey === scopeKey ? snapshot : null,
    retry,
  };
};
