import { describe, expect, test } from 'bun:test';
import { buildChangesTree } from './changesTree';

describe('changesTree', () => {
  test('preserves leading and trailing spaces in file names', () => {
    const root = buildChangesTree([{ path: ' dir / lead.txt' }, { path: 'trail.txt ' }]);
    expect(root.directFiles.map((file) => file.path)).toEqual(['trail.txt ']);
    const dir = root.children.get(' dir ');
    expect(dir?.directFiles.map((file) => file.path)).toEqual([' dir / lead.txt']);
  });
});
