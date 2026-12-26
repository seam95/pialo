import { beforeEach, describe, expect, test } from 'bun:test';
import { useUIStore } from '@/stores/useUIStore';
import { toggleExpandedContextZone } from './toggleExpandedZone';

beforeEach(() => {
  useUIStore.setState({
    contextPanelByDirectory: {},
    expandedContextZone: null,
  });
});

describe('toggleExpandedContextZone', () => {
  test('expands and collapses the open right tools panel', () => {
    useUIStore.getState().openContextSurface('/repo', 'diff');
    toggleExpandedContextZone('/repo');
    expect(useUIStore.getState().expandedContextZone).toBe('right');
    toggleExpandedContextZone('/repo');
    expect(useUIStore.getState().expandedContextZone).toBeNull();
  });

  test('expands bottom terminal when right tools are closed', () => {
    useUIStore.getState().toggleBottomTerminal('/repo', { open: true });
    toggleExpandedContextZone('/repo');
    expect(useUIStore.getState().expandedContextZone).toBe('bottom');
    toggleExpandedContextZone('/repo');
    expect(useUIStore.getState().expandedContextZone).toBeNull();
  });

  test('opens right tools home expanded when both zones are closed', () => {
    toggleExpandedContextZone('/repo');
    expect(useUIStore.getState().contextPanelByDirectory['/repo']?.isOpen).toBe(true);
    expect(useUIStore.getState().contextPanelByDirectory['/repo']?.activeTabId).toBe('home');
    expect(useUIStore.getState().expandedContextZone).toBe('right');
  });
});
