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

  test('omits subagents always and hides tasks and empty side chat in empty tools home', () => {
    expect(visibleToolsHomeSurfaces([], {}).map((s) => s.id)).toEqual([
      'diff',
      'editor',
      'context',
      'plugins',
    ]);
  });

  test('shows side chat when content exists and includes tasks only for search', () => {
    expect(visibleToolsHomeSurfaces([], { chat: true }).map((s) => s.id)).toEqual([
      'diff',
      'editor',
      'context',
      'chat',
      'plugins',
    ]);

    expect(visibleToolsHomeSurfaces([
      { mode: 'chat', dedupeKey: 'btw:parent' },
      { mode: 'subagents', dedupeKey: 'pi-subagent:parent:child' },
    ], {}, { includeSearchOnly: true }).map((s) => s.id)).toEqual([
      'diff',
      'editor',
      'context',
      'chat',
      'tasks',
      'plugins',
    ]);
  });
});
