import { describe, expect, test } from 'bun:test';
import { SETTINGS_ANCHOR_PAGES } from '@/lib/settings/search';
import {
  projectCapabilityViewForSearchTarget,
  projectSettingsTabAnchors,
  projectSettingsTabForSearchTarget,
} from './projectSettingsTabs';

// Shown in the page header above every tab, so no tab has to open for them.
const HEADER_TARGETS = new Set(['projects.name', 'projects.icon', 'projects.close']);

describe('project settings search targets', () => {
  test('project trust controls open the General tab', () => {
    expect(projectSettingsTabForSearchTarget('projects.trust.pi-resources')).toBe('general');
    expect(projectSettingsTabForSearchTarget('projects.trust.alias-skills')).toBe('general');
    expect(projectSettingsTabAnchors('general')).toContain('projects.trust.pi-resources');
    expect(projectSettingsTabAnchors('general')).toContain('projects.trust.alias-skills');
  });

  test('project capability targets open Capability and select matching sub-views', () => {
    expect(projectSettingsTabForSearchTarget('projects.capability.plugins')).toBe('capability');
    expect(projectCapabilityViewForSearchTarget('projects.capability.plugins')).toBe('plugins');
    expect(projectSettingsTabForSearchTarget('projects.capability.instructions')).toBe('capability');
    expect(projectCapabilityViewForSearchTarget('projects.capability.instructions')).toBe('instructions');
  });

  test('actions and worktree targets open the Workflow tab', () => {
    expect(projectSettingsTabForSearchTarget('projects.actions')).toBe('workflow');
    expect(projectSettingsTabForSearchTarget('projects.worktree')).toBe('workflow');
    expect(projectSettingsTabForSearchTarget('projects.worktree.create')).toBe('workflow');
    expect(projectSettingsTabForSearchTarget('projects.worktree.teardown')).toBe('workflow');
  });

  test('every project search target below the header opens a tab', () => {
    const projectTargets = [...SETTINGS_ANCHOR_PAGES]
      .filter(([id, page]) => page === 'projects' && !HEADER_TARGETS.has(id))
      .map(([id]) => id);
    expect(projectTargets.filter((id) => projectSettingsTabForSearchTarget(id) === null)).toEqual([]);
  });
});
