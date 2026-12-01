import React from 'react';
import { z } from 'zod';
import { Textarea } from '@/components/ui/textarea';
import { useI18n } from '@/lib/i18n';
import { loadDesktopSettings, updateDesktopSettings } from '@/lib/persistence';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import {
  useAutosave,
  AUTOSAVE_SAVED,
  AUTOSAVE_UNCHANGED,
  autosaveFailed,
  type AutosaveResult,
} from '@/components/sections/shared/SettingsAutosave';
import { SettingsSection } from '@/components/sections/shared/SettingsSection';
import { resolveBehaviorPrompt, type BehaviorPromptSource } from './behaviorPrompt';

const agentsMdResponseSchema = z.object({
  content: z.string(),
  exists: z.boolean(),
  path: z.string().min(1).optional(),
});

const readApiError = async (response: Response, fallback: string) => {
  const data = await response.json().catch(() => null) as { error?: unknown } | null;
  return typeof data?.error === 'string' && data.error.trim() ? data.error : fallback;
};

const normalizeAgentsMdContent = (content: string) => {
  return content.length > 0 && !content.endsWith('\n') ? `${content}\n` : content;
};

export const BehaviorPage: React.FC = () => {
  const { t } = useI18n();
  const [prompt, setPrompt] = React.useState('');
  const [agentsMdPath, setAgentsMdPath] = React.useState('AGENTS.md');
  const [isLoading, setIsLoading] = React.useState(true);
  const savedPromptRef = React.useRef<string | null>(null);
  const agentsMdOnDiskRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    const abort = new AbortController();

    const load = async () => {
      try {
        const [data, agentsMdRes] = await Promise.all([
          loadDesktopSettings(),
          runtimeFetch('/api/behavior/agents-md', {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal: abort.signal,
          }),
        ]);

        const settingsGlobalBehaviorPrompt = data?.globalBehaviorPrompt;
        let promptSource: BehaviorPromptSource = { kind: 'missing' };
        if (agentsMdRes.ok) {
          const agentsData = agentsMdResponseSchema.parse(await agentsMdRes.json());
          if (abort.signal.aborted) return;
          setAgentsMdPath(agentsData.path ?? 'AGENTS.md');
          agentsMdOnDiskRef.current = agentsData.exists ? agentsData.content : null;
          if (agentsData.exists) {
            promptSource = { kind: 'file', content: agentsData.content };
          }
        }
        const nextPrompt = resolveBehaviorPrompt(promptSource, settingsGlobalBehaviorPrompt);

        setPrompt(nextPrompt);
        savedPromptRef.current = nextPrompt;
      } catch (error) {
        if ((error as Error).name !== 'AbortError') {
          console.warn('Failed to load behavior settings:', error);
        }
      } finally {
        setIsLoading(false);
      }
    };

    void load();
    return () => abort.abort();
  }, []);

  const promptRef = React.useRef(prompt);
  promptRef.current = prompt;
  React.useEffect(() => {
    let abort: AbortController | null = null;
    const refresh = async () => {
      if (document.visibilityState !== 'visible' || savedPromptRef.current === null) return;
      abort?.abort();
      const controller = new AbortController();
      abort = controller;
      try {
        const response = await runtimeFetch('/api/behavior/agents-md', {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        if (!response.ok) return;
        const data = agentsMdResponseSchema.parse(await response.json());
        if (controller.signal.aborted) return;
        setAgentsMdPath(data.path ?? 'AGENTS.md');
        if (!data.exists) {
          agentsMdOnDiskRef.current = null;
          return;
        }
        if (data.content === agentsMdOnDiskRef.current || promptRef.current !== savedPromptRef.current) return;
        agentsMdOnDiskRef.current = data.content;
        savedPromptRef.current = data.content;
        setPrompt(data.content);
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) console.warn('Failed to refresh AGENTS.md:', error);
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
  }, []);

  const save = React.useCallback(async (): Promise<AutosaveResult> => {
    const saved = savedPromptRef.current;
    if (saved === null || isLoading) return AUTOSAVE_UNCHANGED;
    if (prompt === saved) return AUTOSAVE_UNCHANGED;

    const content = normalizeAgentsMdContent(prompt);
    const response = await runtimeFetch('/api/behavior/agents-md', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ content, expectedContent: agentsMdOnDiskRef.current }),
    });
    if (response.status === 409) {
      return autosaveFailed(t('settings.behavior.page.toast.agentsMdChangedOnDisk'));
    }
    if (!response.ok) {
      return autosaveFailed(await readApiError(response, t('settings.behavior.page.toast.saveFailed')));
    }
    agentsMdOnDiskRef.current = content;
    setPrompt((current) => current === prompt ? content : current);

    const result = await updateDesktopSettings({ globalBehaviorPrompt: content });
    if (!result.ok) {
      return autosaveFailed(t('settings.behavior.page.toast.saveFailed'));
    }

    savedPromptRef.current = content;
    return AUTOSAVE_SAVED;
  }, [isLoading, prompt, t]);

  const autosave = useAutosave(save);

  return (
    <SettingsPageLayout
      title={t('settings.behavior.page.title')}
      namedBySidebar
      onBlurCapture={autosave.onBlurCapture}
    >
      <SettingsSection
        title={t('settings.behavior.page.section.systemPrompt')}
        info={(
          <div className="space-y-1">
            <p className="font-medium text-foreground">
              {t('settings.behavior.page.warning.title')}
            </p>
            <p>
              {t('settings.behavior.page.warning.description', { path: agentsMdPath })}
            </p>
          </div>
        )}
        settingsItem="behavior.system-prompt"
        contentClassName="space-y-3"
      >
        <Textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={t('settings.behavior.page.field.systemPromptPlaceholder')}
          rows={12}
          disabled={isLoading}
          outerClassName="min-h-[160px] max-h-[70vh]"
          className="w-full font-mono typography-meta bg-transparent"
        />
      </SettingsSection>
    </SettingsPageLayout>
  );
};
