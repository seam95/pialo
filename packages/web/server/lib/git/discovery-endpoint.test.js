import { describe, expect, it } from 'vitest';

import { normalizeDiscoveryEndpoint, resolveGitRelativeEndpoint } from './discovery-endpoint.js';
import { isSafeDisplayEndpoint } from './network-operation-registry.js';

describe('Git discovery endpoints', () => {
  it('accepts SCP remotes whose SSH config host alias contains underscores', () => {
    expect(normalizeDiscoveryEndpoint('git@github_work:team/repo.git').host).toBe('github_work');
    expect(isSafeDisplayEndpoint('git@github_work:team/repo.git')).toBe(true);
    expect(isSafeDisplayEndpoint('github_work:team/repo.git')).toBe(true);
    expect(isSafeDisplayEndpoint('git@_bad:team/repo.git')).toBe(false);
  });

  it('accepts an encoded space in an HTTPS repository path', () => {
    const endpoint = normalizeDiscoveryEndpoint('https://example.test/team/my%20repo.git');
    expect(endpoint.path).toBe('/team/my repo.git');
  });

  it('still rejects raw spaces and encoded control characters', () => {
    expect(() => normalizeDiscoveryEndpoint('https://example.test/team/my repo.git')).toThrow();
    expect(() => normalizeDiscoveryEndpoint('https://example.test/team/a%00b.git')).toThrow();
    expect(() => normalizeDiscoveryEndpoint('https://example.test/team/%2e%2e/other.git')).toThrow();
  });

  it('resolves a relative submodule endpoint with an encoded space', () => {
    const resolved = resolveGitRelativeEndpoint('../shared%20library.git', 'https://example.test/team/parent.git');
    expect(resolved.path).toContain('shared library.git');
  });
});
