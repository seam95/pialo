import React from 'react';
import type {
  CatalogChangedPush,
  ManagedPromptView,
  ManagedSkillView,
  ProjectTrustSummary,
  PromptDocument,
  PromptRemoveInput,
  PromptSaveInput,
  SkillDocument,
  SkillRemoveInput,
  SkillSaveInput,
  SkillSourcesStatus,
  SkillUpdateFromSourceInput,
  SkillUpdateFromSourceResult,
  SkillUpdatesCheckResult,
} from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';
import { normalizePath } from '@/lib/pathNormalization';

export interface SkillsSettingsController {
  skills: ManagedSkillView[];
  prompts: ManagedPromptView[];
  trust: ProjectTrustSummary | null;
  sourcesStatus: SkillSourcesStatus;
  sourcesError: string | null;
  loading: boolean;
  busy: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  setSkillEnabled: (id: string, scope: 'global' | 'project', enabled: boolean | null) => Promise<void>;
  saveSkill: (input: SkillSaveInput) => Promise<SkillDocument>;
  removeSkill: (input: Omit<SkillRemoveInput, 'directory'>) => Promise<void>;
  readSkill: (id: string) => Promise<SkillDocument>;
  updateSkill: (input: Omit<SkillUpdateFromSourceInput, 'directory'>) => Promise<SkillUpdateFromSourceResult>;
  checkUpdates: () => Promise<SkillUpdatesCheckResult>;
  savePrompt: (input: PromptSaveInput) => Promise<PromptDocument>;
  removePrompt: (input: Omit<PromptRemoveInput, 'directory'>) => Promise<void>;
  readPrompt: (id: string) => Promise<PromptDocument>;
}

const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

export function useSkillsSettings(directory: string | null): SkillsSettingsController {
  const [skills, setSkills] = React.useState<ManagedSkillView[]>([]);
  const [prompts, setPrompts] = React.useState<ManagedPromptView[]>([]);
  const [trust, setTrust] = React.useState<ProjectTrustSummary | null>(null);
  const [sourcesStatus, setSourcesStatus] = React.useState<SkillSourcesStatus>('ok');
  const [sourcesError, setSourcesError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const requestSeq = React.useRef(0);

  const refresh = React.useCallback(async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    const [skillsResult, promptsResult, trustResult] = await Promise.allSettled([
      piClient.listManagedSkills(directory),
      piClient.listPrompts(directory),
      directory ? piClient.projectTrustSummary(directory) : Promise.resolve(null),
    ]);
    if (seq !== requestSeq.current) return;
    if (skillsResult.status === 'fulfilled') {
      setSkills(skillsResult.value.skills);
      setSourcesStatus(skillsResult.value.sourcesStatus ?? 'ok');
      setSourcesError(skillsResult.value.sourcesError ?? null);
    }
    if (promptsResult.status === 'fulfilled') setPrompts(promptsResult.value.prompts);
    if (trustResult.status === 'fulfilled') setTrust(trustResult.value);
    setError(skillsResult.status === 'rejected'
      ? messageOf(skillsResult.reason)
      : promptsResult.status === 'rejected'
        ? messageOf(promptsResult.reason)
        : trustResult.status === 'rejected'
          ? messageOf(trustResult.reason)
          : null);
    setLoading(false);
  }, [directory]);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  React.useEffect(() => {
    setSkills([]);
    setPrompts([]);
    setTrust(null);
    setSourcesStatus('ok');
    setSourcesError(null);
    setError(null);
  }, [directory]);

  React.useEffect(() => piClient.subscribePushes((push) => {
    if (push.channel !== 'catalog.changed') return;
    // SAFETY: The host sends CatalogChangedPush on catalog.changed; ws-schemas parses it before delivery.
    const payload = push.data as CatalogChangedPush;
    if (payload.scope === 'global') {
      void refresh();
      return;
    }
    if (payload.directory === null || directory === null) return;
    if (normalizePath(payload.directory) !== normalizePath(directory)) return;
    void refresh();
  }), [directory, refresh]);

  React.useEffect(() => piClient.subscribeStatus((status) => {
    if (status === 'open') void refresh();
  }), [refresh]);

  const runMutation = React.useCallback(async <Value,>(
    action: () => Promise<Value>,
    apply: (value: Value) => void,
  ): Promise<Value> => {
    const seq = ++requestSeq.current;
    setBusy(true);
    try {
      const value = await action();
      if (seq === requestSeq.current) apply(value);
      return value;
    } catch (cause) {
      if (seq === requestSeq.current) setError(messageOf(cause));
      throw cause;
    } finally {
      if (seq === requestSeq.current) {
        setBusy(false);
        setLoading(false);
      }
    }
  }, []);

  const setSkillEnabled = React.useCallback(async (id: string, scope: 'global' | 'project', enabled: boolean | null) => {
    await runMutation(
      () => piClient.setSkillEnabled({ id, scope, directory: directory ?? undefined, enabled }),
      (snapshot) => setSkills(snapshot.skills),
    );
  }, [directory, runMutation]);

  const saveSkill = React.useCallback(async (input: SkillSaveInput) => {
    const result = await runMutation(
      () => piClient.saveSkill(input),
      (saved) => setSkills(saved.snapshot.skills),
    );
    return result.document;
  }, [runMutation]);

  const removeSkill = React.useCallback(async (input: Omit<SkillRemoveInput, 'directory'>) => {
    await runMutation(
      () => piClient.removeSkill({ ...input, directory: directory ?? undefined }),
      (removed) => setSkills(removed.snapshot.skills),
    );
  }, [directory, runMutation]);

  const readSkill = React.useCallback(
    (id: string) => piClient.readSkill({ id, directory }),
    [directory],
  );

  const updateSkill = React.useCallback(
    (input: Omit<SkillUpdateFromSourceInput, 'directory'>) => piClient.updateSkillFromSource({
      ...input,
      directory: directory ?? undefined,
    }),
    [directory],
  );

  const checkUpdates = React.useCallback(
    () => piClient.checkSkillUpdates(directory),
    [directory],
  );

  const savePrompt = React.useCallback(async (input: PromptSaveInput) => {
    const result = await runMutation(
      () => piClient.savePrompt(input),
      (saved) => setPrompts(saved.snapshot.prompts),
    );
    return result.document;
  }, [runMutation]);

  const removePrompt = React.useCallback(async (input: Omit<PromptRemoveInput, 'directory'>) => {
    await runMutation(
      () => piClient.removePrompt({ ...input, directory: directory ?? undefined }),
      (removed) => setPrompts(removed.snapshot.prompts),
    );
  }, [directory, runMutation]);

  const readPrompt = React.useCallback(
    (id: string) => piClient.readPrompt({ id, directory }),
    [directory],
  );

  return {
    skills,
    prompts,
    trust,
    sourcesStatus,
    sourcesError,
    loading,
    busy,
    error,
    refresh,
    setSkillEnabled,
    saveSkill,
    removeSkill,
    readSkill,
    updateSkill,
    checkUpdates,
    savePrompt,
    removePrompt,
    readPrompt,
  };
}
