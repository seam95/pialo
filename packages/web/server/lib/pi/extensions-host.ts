import {
  DefaultResourceLoader,
  getAgentDir,
  type InlineExtension,
  type LoadExtensionsResult,
  type SettingsManager,
  type Skill,
} from '@earendil-works/pi-coding-agent';

import { ASK_USER_QUESTION_TOOL, createAskUserQuestionExtension } from './ask-user-question.js';
import { createCodemodeExtension } from './codemode-extension.js';
import { readSessionLineage } from './session-lineage.js';
import { createDelegationRoleInstructions, createDelegationToolCeiling } from './extensions/delegation.js';
import { PLAN_MODE_EXTENSION_NAME } from './plan-mode/extension.js';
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
  planMode?: (sessionId: string, directory: string) => InlineExtension;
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
    const planMode = dependencies.planMode?.(sessionId, directory);
    if (planMode) factories.push(planMode);
    factories.push(createCodemodeExtension());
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
    const reorderForPlanAndCodemode = (base: LoadExtensionsResult): LoadExtensionsResult => {
      const planInlinePath = `<inline:${PLAN_MODE_EXTENSION_NAME}>`;
      const planExt = base.extensions.find((ext) => ext.resolvedPath === planInlinePath || ext.path === planInlinePath);
      const codemodeExt = base.extensions.find((ext) => ext.path === 'builtin:codemode' || ext.resolvedPath === 'builtin:codemode');
      if (!planExt && !codemodeExt) return base;
      const rest = base.extensions.filter((ext) => ext !== planExt && ext !== codemodeExt);
      const isSystemPromptReturner = (ext: LoadExtensionsResult['extensions'][number]) => {
        const key = ext.resolvedPath || ext.path;
        return key === '<inline:pialo-lead>'
          || key === '<inline:pialo-delegation>'
          || key === '<inline:pialo-subsessions>'
          || key === '<inline:pialo-delegation-role-instructions>';
      };
      const insertAt = rest.findIndex(isSystemPromptReturner);
      const ordered = insertAt === -1
        ? [...rest, ...(planExt ? [planExt] : []), ...(codemodeExt ? [codemodeExt] : [])]
        : [...rest.slice(0, insertAt), ...(planExt ? [planExt] : []), ...(codemodeExt ? [codemodeExt] : []), ...rest.slice(insertAt)];
      return { ...base, extensions: ordered };
    };
    options.extensionsOverride = (base: LoadExtensionsResult): LoadExtensionsResult => {
      dependencies.recordExtensions?.(cwd, base);
      const filtered = dependencies.resourceEnabled === undefined
        ? base
        : {
          ...base,
          extensions: base.extensions.filter((extension) => dependencies.resourceEnabled?.(cwd, extension.resolvedPath || extension.path) ?? true),
        };
      return reorderForPlanAndCodemode(filtered);
    };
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
