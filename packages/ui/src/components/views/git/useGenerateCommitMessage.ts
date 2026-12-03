import React from 'react';

import { toast } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import type { GitAPI } from '@/lib/api/types';
import { useConfigStore } from '@/stores/useConfigStore';
import { gitRequestErrorMessage } from './gitRequestErrorMessage';

interface UseGenerateCommitMessageOptions {
  directory: string | null;
  git: GitAPI;
  onGenerated: (message: string) => void;
}

export const useGenerateCommitMessage = ({ directory, git, onGenerated }: UseGenerateCommitMessageOptions) => {
  const { t } = useI18n();
  const currentProviderId = useConfigStore((state) => state.currentProviderId);
  const currentModelId = useConfigStore((state) => state.currentModelId);
  const [isGenerating, setIsGenerating] = React.useState(false);
  const requestRef = React.useRef(0);
  const activeDirectoryRef = React.useRef(directory);
  activeDirectoryRef.current = directory;

  const generate = React.useCallback(async () => {
    if (!directory) return;
    if (!git.generateCommitMessage) {
      toast.error(t('gitView.toast.generateCommitMessageFailed'));
      return;
    }
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    const requestDirectory = directory;
    setIsGenerating(true);
    try {
      const result = await git.generateCommitMessage(requestDirectory, {
        model: currentProviderId && currentModelId
          ? { provider: currentProviderId, id: currentModelId }
          : undefined,
      });
      if (requestRef.current === requestId && activeDirectoryRef.current === requestDirectory) {
        onGenerated(result.message);
      }
    } catch (err) {
      if (requestRef.current === requestId) {
        toast.error(err instanceof Error ? gitRequestErrorMessage(err, t) : t('gitView.toast.generateCommitMessageFailed'));
      }
    } finally {
      if (requestRef.current === requestId) {
        setIsGenerating(false);
      }
    }
  }, [directory, git, currentProviderId, currentModelId, onGenerated, t]);

  return { isGenerating, generate };
};
