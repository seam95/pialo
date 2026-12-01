import fs from 'node:fs';
import path from 'node:path';

import { createAgentDefinitions, type AgentDefinitionsStore } from './agent-definitions.js';
import type { PackagesCatalogRuntime } from './packages-catalog.js';
import type { ProjectTrustRuntime } from './project-trust.js';
import { promptCandidatesFrom, createPromptsStore, type PromptsStore } from './prompts-store.js';
import { createSkillSourcesStore, type SkillSourcesStore } from './skill-sources-store.js';
import { ALIAS_DIRS, discoverSkillCandidates } from './skills-governance.js';
import { createSkillsStore, type SkillsStore } from './skills-store.js';
import { loadStaticPromptTemplates } from './static-prompts.js';

export interface CatalogResourcesOptions {
  agentDir: string;
  dataDir: string;
  trust: ProjectTrustRuntime;
  packages: PackagesCatalogRuntime;
}

export interface CatalogResources {
  skills: SkillsStore;
  sources: SkillSourcesStore;
  prompts: PromptsStore;
  agents: AgentDefinitionsStore;
}

function aliasDirectoriesOf(directory: string | undefined): string[] {
  if (directory === undefined) return [];
  return ALIAS_DIRS
    .map((relative) => path.join(directory, relative))
    .filter((candidate) => fs.existsSync(candidate));
}

export function createCatalogResources(options: CatalogResourcesOptions): CatalogResources {
  const sources = createSkillSourcesStore({ dataDir: options.dataDir });
  const skills = createSkillsStore({
    agentDir: options.agentDir,
    trust: options.trust,
    sources,
    candidatesFor: async (directory) => {
      const resolved = await options.packages.resolveResources(directory);
      const cwd = directory ?? options.agentDir;
      const resources = resolved.skills.map((resource) => (
        resource.metadata.origin === 'package'
          ? { ...resource, enabled: resource.enabled && options.trust.isPackageEnabled(resource.metadata.source) }
          : resource
      ));
      return discoverSkillCandidates({
        cwd,
        agentDir: options.agentDir,
        resources,
        aliasDirectories: aliasDirectoriesOf(directory),
      });
    },
  });

  const prompts = createPromptsStore({
    agentDir: options.agentDir,
    trust: options.trust,
    candidatesFor: async (directory) => {
      const cwd = directory ?? options.agentDir;
      const templates = await loadStaticPromptTemplates(
        cwd,
        options.agentDir,
        directory !== undefined && options.trust.isPiResourceTrusted(directory),
        'all',
      );
      return promptCandidatesFrom(templates, cwd, options.agentDir);
    },
  });

  const agents = createAgentDefinitions({
    agentDir: options.agentDir,
    dataDir: options.dataDir,
    trust: options.trust,
  });

  return { skills, sources, prompts, agents };
}
