import { describe, expect, test } from 'bun:test';
import { resolveProjectForSessionDirectory } from './projectResolution';

const projects = [
  { id: 'pialo', path: '/workspace/pialo', label: 'Pialo' },
];

describe('resolveProjectForSessionDirectory', () => {
  test('resolves descendants of Unix and Windows drive root projects', () => {
    const roots = [{ id: 'unix', path: '/' }, { id: 'drive', path: 'C:/' }];
    expect(resolveProjectForSessionDirectory(roots, new Map(), '/workspace/project')?.id).toBe('unix');
    expect(resolveProjectForSessionDirectory(roots, new Map(), 'c:\\Users\\Developer\\Project')?.id).toBe('drive');
    expect(resolveProjectForSessionDirectory(roots, new Map(), 'D:/Project')).toBeNull();
  });

  test('resolves a sibling worktree to its registered project', () => {
    const worktrees = new Map([
      ['/workspace/pialo', [{
        path: '/workspace/pialo-feature',
        projectDirectory: '/workspace/pialo',
        branch: 'feature',
        label: 'feature',
      }]],
    ]);

    expect(resolveProjectForSessionDirectory(projects, worktrees, '/workspace/pialo-feature')).toEqual(projects[0]);
  });

  test('prefers registered worktree ownership over a containing project', () => {
    const configuredProjects = [
      { id: 'home', path: '/Users/elfy', label: 'Home' },
      { id: 'infoscan', path: '/Users/elfy/GitRepos/infoscan', label: 'InfoScan' },
    ];
    const worktreePath = '/Users/elfy/.local/share/host/worktree/refactor-self-hosted-runners';
    const worktrees = new Map([
      ['/Users/elfy/GitRepos/infoscan', [{
        path: worktreePath,
        projectDirectory: '/Users/elfy/GitRepos/infoscan',
        branch: 'refactor/self-hosted-runners',
        label: 'refactor/self-hosted-runners',
      }]],
    ]);

    expect(resolveProjectForSessionDirectory(configuredProjects, worktrees, worktreePath)).toEqual(configuredProjects[1]);
  });

  test('resolves sessions inside a hidden integrate checkout back to the project root', () => {
    const checkout = '/workspace/pialo-pialo-integrate-a1b2c3';
    expect(resolveProjectForSessionDirectory(projects, new Map(), checkout)?.id).toBe('pialo');
    expect(resolveProjectForSessionDirectory(projects, new Map(), `${checkout}/src` )?.id).toBe('pialo');

    const nested = [
      { id: 'workspace', path: '/workspace', label: 'Workspace' },
      { id: 'pialo', path: '/workspace/pialo', label: 'Pialo' },
    ];
    expect(resolveProjectForSessionDirectory(nested, new Map(), checkout)?.id).toBe('pialo');
    expect(resolveProjectForSessionDirectory(projects, new Map(), '/workspace/other-pialo-integrate-a1b2c3')).toBeNull();
  });
});

describe('path segment boundaries', () => {
  test('a nested path belongs to its project and a sibling with the same prefix does not', () => {
    expect(resolveProjectForSessionDirectory(projects, new Map(), '/workspace/pialo/packages/ui')?.id).toBe('pialo');
    expect(resolveProjectForSessionDirectory(projects, new Map(), '/workspace/pialo-other')).toBeNull();
    expect(resolveProjectForSessionDirectory(projects, new Map(), '/workspace/pialo-other/src')).toBeNull();
  });

  test('a worktree path matches only at a segment boundary', () => {
    const worktrees = new Map([
      ['/workspace/pialo', [{
        path: '/workspace/pialo-feature',
        projectDirectory: '/workspace/pialo',
        branch: 'feature',
        label: 'feature',
      }]],
    ]);
    expect(resolveProjectForSessionDirectory(projects, worktrees, '/workspace/pialo-feature/src')?.id).toBe('pialo');
    expect(resolveProjectForSessionDirectory(projects, worktrees, '/workspace/pialo-feature-other')).toBeNull();
  });
});
