import React from 'react';

import { toast } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import type { I18nKey, I18nParams } from '@/lib/i18n';
import type { GitAPI } from '@/lib/api/types';
import { GitCommitMessageRequestError } from '@/lib/gitCommitMessageHttp';
import { useConfigStore } from '@/stores/useConfigStore';

type Translate = (key: I18nKey, params?: I18nParams) => string;

const generationErrorMessage = (code: string | null, t: Translate): string => (
  code === 'no_staged_changes' ? t('gitView.toast.stageFileToCommit') : t('gitView.toast.generateCommitMessageFailed')
);

interface UseGenerateCommitMessageOptions {
  directory: string | null;
  git: GitAPI;
  onGenerated: (message: string) => void;
}

interface InFlightRequest {
  requestId: number;
  directory: string;
}

export const useGenerateCommitMessage = ({ directory, git, onGenerated }: UseGenerateCommitMessageOptions) => {
  const { t } = useI18n();
  const currentProviderId = useConfigStore((state) => state.currentProviderId);
  const currentModelId = useConfigStore((state) => state.currentModelId);
  const [inFlight, setInFlight] = React.useState<InFlightRequest | null>(null);
  const requestIdRef = React.useRef(0);
  const inFlightRef = React.useRef(inFlight);
  inFlightRef.current = inFlight;

  const generate = React.useCallback(async () => {
    if (!directory) return;
    if (!git.generateCommitMessage) {
      toast.error(t('gitView.toast.generateCommitMessageFailed'));
      return;
    }
    if (inFlightRef.current?.directory === directory) return;
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    const requestDirectory = directory;
    setInFlight({ requestId, directory: requestDirectory });
    try {
      const result = await git.generateCommitMessage(requestDirectory, {
        model: currentProviderId && currentModelId
          ? { provider: currentProviderId, id: currentModelId }
          : undefined,
      });
      if (requestIdRef.current === requestId && directory === requestDirectory) {
        onGenerated(result.message);
      }
    } catch (err) {
      if (requestIdRef.current === requestId && directory === requestDirectory) {
        toast.error(generationErrorMessage(err instanceof GitCommitMessageRequestError ? err.code : null, t));
      }
    } finally {
      setInFlight((current) => (current?.requestId === requestId ? null : current));
    }
  }, [directory, git, currentProviderId, currentModelId, onGenerated, t]);

  return { isGenerating: inFlight?.directory === directory, generate };
};
