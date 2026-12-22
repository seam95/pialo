import { describe, expect, test } from 'bun:test';
import type { Session } from '@/lib/pi/model';

import {
  buildSwitcherNode,
  collectSwitcherChildren,
  findSwitcherItemAncestorIds,
  type SwitcherItem,
} from './useSwitcherItems';
import { listedChildren } from '../listedChildren';
import { selectBlockingBadgeSessionScopes } from '../sessions/sessionNodeItemUtils';

const session = (id: string, options: { parentID?: string; archived?: boolean; directory?: string } = {}): Session => {
  const record: Session = {
    id,
    directory: options.directory ?? '/project-a',
    projectID: 'pialo',
    title: id,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: options.archived ? { created: 1, updated: 1, archived: 2 } : { created: 1, updated: 1 },
  };
  if (options.parentID) record.parentID = options.parentID;
  return record;
};

describe('switcher trees', () => {
  const byId = (a: Session, b: Session) => a.id.localeCompare(b.id);
  const workflowAgent = (id: string, parentID: string): Session => ({
    ...session(id, { parentID }),
    metadata: { pialo: { kind: 'workflow-agent' } },
  } as Session);

  test('keeps workflow agent children for badge rollup while hiding them from rows and ancestor lookup', () => {
    const root = session('root');
    const children = collectSwitcherChildren([root, workflowAgent('agent', 'root'), session('child', { parentID: 'root' })], byId);
    const node = buildSwitcherNode(root, children, () => true);

    expect(node.children.map((child) => child.session.id)).toEqual(['agent', 'child']);
    expect(listedChildren(node).map((child) => child.session.id)).toEqual(['child']);
    expect(selectBlockingBadgeSessionScopes(node, false, '/project-a')).toEqual([
      { directory: '/project-a', sessionIDs: ['root', 'agent', 'child'] },
    ]);
    const items: SwitcherItem[] = [{ node, projectId: null, groupDirectory: '/project-a', secondaryMeta: null }];
    expect(findSwitcherItemAncestorIds(items, 'child')).toEqual(['root']);
    expect(findSwitcherItemAncestorIds(items, 'agent')).toBeNull();
  });

  test('hides agent-only children so the parent row carries no chevron', () => {
    const root = session('root');
    const node = buildSwitcherNode(root, collectSwitcherChildren([root, workflowAgent('agent', 'root')], byId), () => true);

    expect(node.children.map((child) => child.session.id)).toEqual(['agent']);
    expect(listedChildren(node)).toEqual([]);
  });

  test('omits archived children', () => {
    const root = session('root');
    const children = collectSwitcherChildren([root, session('archived', { parentID: 'root', archived: true })], byId);

    expect(buildSwitcherNode(root, children, () => true).children).toEqual([]);
  });

  test('marks non-admitted descendants unlisted while still counting them in expanded parent badge scopes', () => {
    const root = session('root');
    const children = collectSwitcherChildren([
      root,
      { ...workflowAgent('agent', 'root'), directory: '/elsewhere' },
      session('worker', { parentID: 'root', directory: '/elsewhere' }),
      session('nested', { parentID: 'worker' }),
      session('child', { parentID: 'root' }),
    ], byId);
    const node = buildSwitcherNode(root, children, (item) => item.directory !== '/elsewhere');

    expect(listedChildren(node).map((child) => child.session.id)).toEqual(['child']);
    expect(node.children.find((child) => child.session.id === 'worker')?.unlisted).toBe(true);
    expect(selectBlockingBadgeSessionScopes(node, true, '/project-a')).toEqual([
      { directory: '/project-a', sessionIDs: ['root', 'nested'] },
      { directory: '/elsewhere', sessionIDs: ['agent', 'worker'] },
    ]);
  });
});
