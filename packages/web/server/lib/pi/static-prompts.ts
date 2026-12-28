import {
  DefaultResourceLoader,
  type SettingsManager,
} from '@earendil-works/pi-coding-agent';
import type { WirePromptEntry } from '@pialo/contracts';

import { createPiSettings } from './settings-view.js';

export async function loadStaticPrompts(
  cwd: string,
  agentDir: string,
  projectTrusted = false,
): Promise<WirePromptEntry[]> {
  const templates = await loadStaticPromptTemplates(cwd, agentDir, projectTrusted, 'none');
  return templates.map((template) => {
    const entry: WirePromptEntry = {
      name: template.name,
      description: template.description,
      path: template.filePath,
    };
    if (template.argumentHint !== undefined) entry.argumentHint = template.argumentHint;
    return entry;
  });
}

async function loadStaticPromptTemplates(
  cwd: string,
  agentDir: string,
  projectTrusted: boolean,
  packages: 'all' | 'none',
): Promise<ReturnType<DefaultResourceLoader['getPrompts']>['prompts']> {
  const settings: SettingsManager = createPiSettings(cwd, agentDir, {
    projectTrusted,
    packages,
  });
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager: settings,
    noExtensions: true,
    noSkills: true,
    noThemes: true,
  });
  await loader.reload();
  return loader.getPrompts().prompts;
}
