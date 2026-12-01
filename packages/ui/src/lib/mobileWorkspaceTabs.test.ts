import { describe, expect, test } from 'bun:test';

import { orderMobileWorkspaceTabs, shownMobileWorkspaceTabs, storedMobileWorkspaceTabOrder, stripMobileWorkspaceTabs } from './mobileWorkspaceTabs';

describe('mobile workspace tabs', () => {
  test('the default order is status, changes, files and terminal', () => {
    expect(orderMobileWorkspaceTabs([])).toEqual(['status', 'changes', 'files', 'terminal']);
  });

  test('a saved order keeps its tabs and places tabs it does not name where they go by default', () => {
    expect(orderMobileWorkspaceTabs(['terminal', 'gone', 'changes', 'terminal'])).toEqual(['status', 'files', 'terminal', 'changes']);
  });

  test('hidden tabs leave the strip, but never all of them', () => {
    expect(shownMobileWorkspaceTabs(['files'], ['changes'])).toEqual(['status', 'files', 'terminal']);
    expect(shownMobileWorkspaceTabs([], ['status', 'changes', 'files', 'terminal'])).toEqual(['status', 'changes', 'files', 'terminal']);
  });

  test('a hidden tab something opened stays in the strip, in its place, while it is open', () => {
    expect(stripMobileWorkspaceTabs([], ['files', 'terminal'], 'files')).toEqual(['status', 'changes', 'files']);
    expect(stripMobileWorkspaceTabs([], ['status', 'changes'], 'files')).toEqual(['files', 'terminal']);
  });

  test('a stored order keeps only known tabs', () => {
    expect(storedMobileWorkspaceTabOrder(['unknown', 'changes', 'status'], [])).toEqual(['changes', 'status', 'files', 'terminal']);
  });
});
