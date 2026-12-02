import React from 'react';
import { z } from 'zod';

import {
  AUTOSAVE_SAVED,
  AUTOSAVE_UNCHANGED,
  autosaveFailed,
  useAutosave,
  type AutosaveResult,
} from '@/components/sections/shared/SettingsAutosave';
import { resolveBehaviorPrompt, type BehaviorPromptSource } from '@/components/sections/behavior/behaviorPrompt';
import { useI18n } from '@/lib/i18n';
import { loadDesktopSettings, reportSettingsSaveState, updateDesktopSettings } from '@/lib/persistence';
import { runtimeFetch } from '@/lib/runtime-fetch';

const agentsMdResponseSchema = z.object({
  content: z.string(),
  exists: z.boolean(),
  path: z.string().min(1).optional(),
});

const apiErrorSchema = z.object({
  error: z.string().trim().min(1),
});

const readApiError = async (response: Response, fallback: string): Promise<string> => {
  const parsed = apiErrorSchema.safeParse(await response.json().catch(() => null));
  return parsed.success ? parsed.data.error : fallback;
};

const normalizeAgentsMdContent = (content: string): string => (
  content.length > 0 && !content.endsWith('\n') ? `${content}\n` : content
);

export function useAgentsMdDocument(directory: string | null) {
  const { t } = useI18n();
  const isGlobal = directory === null;
  const trimmedDirectory = directory === null ? null : directory.trim();
  const invalidProjectDirectory = !isGlobal && trimmedDirectory === '';
  const query = React.useMemo(
    () => (trimmedDirectory ? { directory: trimmedDirectory } : undefined),
    [trimmedDirectory],
  );

  const [prompt, setPrompt] = React.useState('');
  const [agentsMdPath, setAgentsMdPath] = React.useState('AGENTS.md');
  const [fileExists, setFileExists] = React.useState(false);
  const [isLoading, setIsLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const savedPromptRef = React.useRef<string | null>(null);
  const agentsMdOnDiskRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (invalidProjectDirectory) {
      savedPromptRef.current = null;
      agentsMdOnDiskRef.current = null;
      setFileExists(false);
      setLoadError(t('settings.behavior.agentsMd.loadFailed'));
      setIsLoading(false);
      return;
    }

    const abort = new AbortController();
    setLoadError(null);

    const load = async () => {
      try {
        const [data, agentsMdRes] = await Promise.all([
          isGlobal ? loadDesktopSettings() : Promise.resolve(null),
          runtimeFetch('/api/behavior/agents-md', {
            method: 'GET',
            query,
            headers: { Accept: 'application/json' },
            signal: abort.signal,
          }),
        ]);

        if (!agentsMdRes.ok) {
          const message = await readApiError(agentsMdRes, t('settings.behavior.agentsMd.loadFailed'));
          if (abort.signal.aborted) return;
          savedPromptRef.current = null;
          agentsMdOnDiskRef.current = null;
          setFileExists(false);
          setLoadError(message);
          return;
        }

        const agentsData = agentsMdResponseSchema.parse(await agentsMdRes.json());
        if (abort.signal.aborted) return;
        setAgentsMdPath(agentsData.path ?? 'AGENTS.md');
        setFileExists(agentsData.exists);
        agentsMdOnDiskRef.current = agentsData.exists ? agentsData.content : null;

        const promptSource: BehaviorPromptSource = agentsData.exists
          ? { kind: 'file', content: agentsData.content }
          : { kind: 'missing' };
        const settingsGlobalBehaviorPrompt = isGlobal ? data?.globalBehaviorPrompt : undefined;
        const nextPrompt = isGlobal
          ? resolveBehaviorPrompt(promptSource, settingsGlobalBehaviorPrompt)
          : (promptSource.kind === 'file' ? promptSource.content : '');

        setLoadError(null);
        setPrompt(nextPrompt);
        savedPromptRef.current = nextPrompt;
      } catch (error) {
        if (!(error instanceof Error && error.name === 'AbortError')) {
          console.warn('Failed to load AGENTS.md:', error);
          if (!abort.signal.aborted) {
            savedPromptRef.current = null;
            agentsMdOnDiskRef.current = null;
            setFileExists(false);
            setLoadError(t('settings.behavior.agentsMd.loadFailed'));
          }
        }
      } finally {
        if (!abort.signal.aborted) {
          setIsLoading(false);
        }
      }
    };

    void load();
    return () => abort.abort();
  }, [invalidProjectDirectory, isGlobal, query, t]);

  const promptRef = React.useRef(prompt);
  promptRef.current = prompt;

  React.useEffect(() => {
    if (invalidProjectDirectory) return;
    let abort: AbortController | null = null;
    const refresh = async () => {
      if (document.visibilityState !== 'visible' || savedPromptRef.current === null) return;
      abort?.abort();
      const controller = new AbortController();
      abort = controller;
      try {
        const response = await runtimeFetch('/api/behavior/agents-md', {
          method: 'GET',
          query,
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        if (!response.ok) return;
        const data = agentsMdResponseSchema.parse(await response.json());
        if (controller.signal.aborted) return;
        setAgentsMdPath(data.path ?? 'AGENTS.md');
        if (promptRef.current !== savedPromptRef.current) return;
        setFileExists(data.exists);
        if (!data.exists) {
          if (agentsMdOnDiskRef.current === null && savedPromptRef.current === '') return;
          agentsMdOnDiskRef.current = null;
          savedPromptRef.current = '';
          setPrompt('');
          return;
        }
        if (data.content === agentsMdOnDiskRef.current) return;
        agentsMdOnDiskRef.current = data.content;
        savedPromptRef.current = data.content;
        setPrompt(data.content);
      } catch (error) {
        if (!(error instanceof Error && error.name === 'AbortError')) console.warn('Failed to refresh AGENTS.md:', error);
      }
    };
    const onRefresh = () => { void refresh(); };
    window.addEventListener('focus', onRefresh);
    document.addEventListener('visibilitychange', onRefresh);
    return () => {
      abort?.abort();
      window.removeEventListener('focus', onRefresh);
      document.removeEventListener('visibilitychange', onRefresh);
    };
  }, [invalidProjectDirectory, query]);

  const save = React.useCallback(async (): Promise<AutosaveResult> => {
    const saved = savedPromptRef.current;
    if (saved === null || isLoading || loadError !== null || invalidProjectDirectory) return AUTOSAVE_UNCHANGED;
    if (prompt === saved) return AUTOSAVE_UNCHANGED;

    reportSettingsSaveState('saving');
    try {
      const content = normalizeAgentsMdContent(prompt);
      const response = await runtimeFetch('/api/behavior/agents-md', {
        method: 'PUT',
        query,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ content, expectedContent: agentsMdOnDiskRef.current }),
      });
      if (response.status === 409) {
        reportSettingsSaveState('error');
        return autosaveFailed(t('settings.behavior.page.toast.agentsMdChangedOnDisk'));
      }
      if (!response.ok) {
        reportSettingsSaveState('error');
        return autosaveFailed(await readApiError(response, t('settings.behavior.page.toast.saveFailed')));
      }
      agentsMdOnDiskRef.current = content;
      setFileExists(true);
      setPrompt((current) => current === prompt ? content : current);

      if (isGlobal) {
        const result = await updateDesktopSettings({ globalBehaviorPrompt: content });
        if (!result.ok) {
          reportSettingsSaveState('error');
          return autosaveFailed(t('settings.behavior.page.toast.saveFailed'));
        }
      }

      savedPromptRef.current = content;
      reportSettingsSaveState('saved');
      return AUTOSAVE_SAVED;
    } catch (error) {
      reportSettingsSaveState('error');
      return autosaveFailed(error instanceof Error ? error.message : t('settings.behavior.page.toast.saveFailed'));
    }
  }, [invalidProjectDirectory, isGlobal, isLoading, loadError, prompt, query, t]);

  const autosave = useAutosave(save);

  return {
    prompt,
    setPrompt,
    agentsMdPath,
    fileExists,
    isLoading,
    loadError,
    onBlurCapture: autosave.onBlurCapture,
  };
}
