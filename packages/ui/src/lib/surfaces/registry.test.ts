import { describe, expect, test } from 'bun:test';
import { visibleContextRailSurfaces } from './registry';

describe('visible context rail surfaces', () => {
  test('keeps context surfaces grouped in the order of their first visible surface', () => {
    const surfaces = visibleContextRailSurfaces(['git', 'editor', 'browser', 'terminal', 'context'], [], []);
    expect(surfaces.map((surface) => surface.id)).toEqual(['git', 'diff', 'editor', 'terminal', 'context']);
  });

  test('uses the saved order within a group and omits explicitly hidden surfaces', () => {
    const surfaces = visibleContextRailSurfaces(['diff', 'git', 'context'], ['terminal'], []);
    expect(surfaces.map((surface) => surface.id)).toEqual(['diff', 'git', 'context', 'editor']);
  });

  test('a summary shell alone does not offer the subagents surface', () => {
    const surfaces = visibleContextRailSurfaces([], [], [{ mode: 'subagents', dedupeKey: 'subagents' }]);
    expect(surfaces.map((surface) => surface.id)).not.toContain('subagents');
  });

  test('shows the session surfaces for their tabs or for live content', () => {
    expect(visibleContextRailSurfaces([], [], []).map((surface) => surface.id)).not.toContain('chat');

    const fromTabs = visibleContextRailSurfaces([], [], [
      { mode: 'chat', dedupeKey: 'session:child' },
      { mode: 'subagents', dedupeKey: 'pi-subagent:parent:child' },
    ]);
    expect(fromTabs.map((surface) => surface.id).slice(-2)).toEqual(['subagents', 'chat']);

    const fromContent = visibleContextRailSurfaces([], [], [], { chat: true, subagents: true });
    expect(fromContent.map((surface) => surface.id).slice(-2)).toEqual(['subagents', 'chat']);
  });
});
