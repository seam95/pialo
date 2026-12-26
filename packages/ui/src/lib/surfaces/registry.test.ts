import { describe, expect, test } from 'bun:test';
import { CORE_RIGHT_TOOLS, CONTEXT_SURFACES, visibleToolsHomeSurfaces } from './registry';

describe('right tools surface registry', () => {
  test('exposes the 7 honest core right tools and keeps terminal routed to bottom', () => {
    expect(CORE_RIGHT_TOOLS.map((s) => s.id)).toEqual([
      'diff',
      'editor',
      'context',
      'chat',
      'subagents',
      'tasks',
      'plugins',
    ]);
    const terminal = CONTEXT_SURFACES.find((s) => s.id === 'terminal');
    expect(terminal?.target).toBe('bottom-terminal');
  });

  test('hides side chat and subagents when the session has no messages or subagents', () => {
    expect(visibleToolsHomeSurfaces([], {}).map((s) => s.id)).toEqual([
      'diff',
      'editor',
      'context',
      'tasks',
      'plugins',
    ]);
  });

  test('shows side chat and subagents when content exists or tabs are open', () => {
    expect(visibleToolsHomeSurfaces([], { chat: true, subagents: true }).map((s) => s.id)).toEqual([
      'diff',
      'editor',
      'context',
      'chat',
      'subagents',
      'tasks',
      'plugins',
    ]);

    expect(visibleToolsHomeSurfaces([
      { mode: 'subagents', dedupeKey: 'subagents' },
    ], {}).map((s) => s.id)).not.toContain('subagents');

    expect(visibleToolsHomeSurfaces([
      { mode: 'chat', dedupeKey: 'btw:parent' },
      { mode: 'subagents', dedupeKey: 'pi-subagent:parent:child' },
    ], {}).map((s) => s.id)).toContain('subagents');
  });
});
