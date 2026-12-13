import {
  DefaultResourceLoader,
  getAgentDir,
  type InlineExtension,
  type LoadExtensionsResult,
  type SettingsManager,
  type Skill,
} from '@earendil-works/pi-coding-agent';

import { ASK_USER_QUESTION_TOOL, createAskUserQuestionExtension } from './ask-user-question.js';
import { readSessionLineage } from './session-lineage.js';
import { createDelegationRoleInstructions, createDelegationToolCeiling } from './extensions/delegation.js';
import { resolveBuiltInSkillDirs } from './skills-governance.js';
import { oversizedImageGuard } from './image-guard.js';
import type { ToolResponseRegistry } from './tool-responses.js';
import type { ResolvedDelegationConfig, SessionLineage } from '@pialo/contracts';

export interface ExtensionsHostDependencies {
  toolResponses: ToolResponseRegistry;
  sessionEntry?: ((sessionId: string) => { session: { sessionManager: { getEntries: () => readonly import('@earendil-works/pi-coding-agent').SessionEntry[] } }; disposed: boolean } | undefined) | undefined;
  recordExtensions?: (directory: string, result: LoadExtensionsResult) => void;
  additionalFactories?: (sessionId: string, directory: string) => InlineExtension[];
  admitSkills?: (directory: string, skills: Skill[]) => Skill[];
  aliasSkillPaths?: (directory: string) => string[];
  resourceEnabled?: (directory: string, path: string) => boolean;
  delegation?: (sessionId: string, directory: string) => InlineExtension;
  subsessions?: (sessionId: string, directory: string, lineage: SessionLineage | null) => InlineExtension;
  worktree?: (sessionId: string, directory: string, lineage: SessionLineage | null) => InlineExtension | null;
  isDelegationEnabled?: (directory: string) => boolean;
}

export interface ExtensionsHost {
  interactiveToolNames: () => ReadonlySet<string>;
  buildResourceLoader: (
    cwd: string,
    settings: SettingsManager,
    sessionId: string,
    delegation?: ResolvedDelegationConfig,
    lineage?: SessionLineage | null,
  ) => Promise<DefaultResourceLoader>;
  buildStaticResourceLoader: (
    cwd: string,
    settings: SettingsManager,
  ) => Promise<DefaultResourceLoader>;
}

export function createExtensionsHost(dependencies: ExtensionsHostDependencies): ExtensionsHost {
  const factoriesFor = (
    sessionId: string,
    directory: string,
    delegation?: ResolvedDelegationConfig,
    lineage?: SessionLineage | null,
  ): InlineExtension[] => {
    const factories: InlineExtension[] = [
      { name: 'pialo-image-guard', factory: oversizedImageGuard, hidden: true },
    ];
    factories.push({
      name: 'pialo-ask-user-question',
      factory: createAskUserQuestionExtension(dependencies.toolResponses, {
        blocked: () => {
          const entry = dependencies.sessionEntry?.(sessionId);
          const liveLineage = entry ? readSessionLineage(entry.session.sessionManager.getEntries()) : lineage;
          return liveLineage?.ownership === 'managed';
        },
      }),
      hidden: true,
    });
    factories.push(...(dependencies.additionalFactories?.(sessionId, directory) ?? []));
    const worktree = dependencies.worktree?.(sessionId, directory, lineage ?? null);
    if (worktree) factories.push(worktree);
    if (delegation) {
      factories.push(createDelegationToolCeiling(delegation.toolCeiling, { activation: 'limit' }));
    }
    const extension = dependencies.delegation?.(sessionId, directory);
    if (extension) factories.push(extension);
    const subsessions = dependencies.subsessions?.(sessionId, directory, lineage ?? null);
    if (subsessions) factories.push(subsessions);
    if (delegation) {
      factories.push(createDelegationRoleInstructions(delegation.role.prompt, () => dependencies.isDelegationEnabled?.(directory) ?? true));
    }
    return factories;
  };

  const buildResourceLoader = async (
    cwd: string,
    settings: SettingsManager,
    sessionId: string,
    delegation?: ResolvedDelegationConfig,
    lineage?: SessionLineage | null,
  ): Promise<DefaultResourceLoader> => {
    const options: ConstructorParameters<typeof DefaultResourceLoader>[0] = {
      cwd,
      agentDir: getAgentDir(),
      settingsManager: settings,
      extensionFactories: factoriesFor(sessionId, cwd, delegation, lineage),
    };
    const aliasSkillPaths = dependencies.aliasSkillPaths?.(cwd);
    const skillPaths = [...resolveBuiltInSkillDirs(), ...(aliasSkillPaths ?? [])];
    if (skillPaths.length > 0) {
      options.additionalSkillPaths = skillPaths;
    }
    if (dependencies.recordExtensions !== undefined || dependencies.resourceEnabled !== undefined) {
      options.extensionsOverride = (base: LoadExtensionsResult): LoadExtensionsResult => {
        dependencies.recordExtensions?.(cwd, base);
        const enabled = dependencies.resourceEnabled;
        if (enabled === undefined) return base;
        return {
          ...base,
          extensions: base.extensions.filter((extension) => enabled(cwd, extension.resolvedPath || extension.path)),
        };
      };
    }
    if (dependencies.admitSkills !== undefined) {
      options.skillsOverride = (base) => ({
        skills: dependencies.admitSkills?.(cwd, base.skills) ?? base.skills,
        diagnostics: base.diagnostics,
      });
    }
    const loader = new DefaultResourceLoader(options);
    await loader.reload();
    return loader;
  };

  const buildStaticResourceLoader = async (
    cwd: string,
    settings: SettingsManager,
  ): Promise<DefaultResourceLoader> => {
    const options: ConstructorParameters<typeof DefaultResourceLoader>[0] = {
      cwd,
      agentDir: getAgentDir(),
      settingsManager: settings,
      noExtensions: true,
      noPromptTemplates: true,
      noThemes: true,
    };
    const aliasSkillPaths = dependencies.aliasSkillPaths?.(cwd);
    const skillPaths = [...resolveBuiltInSkillDirs(), ...(aliasSkillPaths ?? [])];
    if (skillPaths.length > 0) {
      options.additionalSkillPaths = skillPaths;
    }
    if (dependencies.admitSkills !== undefined) {
      options.skillsOverride = (base) => ({
        skills: dependencies.admitSkills?.(cwd, base.skills) ?? base.skills,
        diagnostics: base.diagnostics,
      });
    }
    const loader = new DefaultResourceLoader(options);
    await loader.reload();
    return loader;
  };

  return {
    interactiveToolNames: () => new Set([ASK_USER_QUESTION_TOOL]),
    buildResourceLoader,
    buildStaticResourceLoader,
  };
}
