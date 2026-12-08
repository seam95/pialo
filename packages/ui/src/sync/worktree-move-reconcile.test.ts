import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import type { Session } from '@/lib/pi/model'
import type { WorktreeMetadata } from '@/types/worktree'
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore'
import { useSessionUIStore } from './session-ui-store'
import { reconcileSessionWorktreeMetadata, seedKnownWorktree } from './worktree-move-reconcile'

const descriptor = {
  path: '/repo/feature',
  branch: 'feature',
  name: 'feature',
  head: 'abc123',
  projectDirectory: '/repo',
}

const sessionOf = (id: string, directory: string): Session => ({
  id,
  projectID: 'repo',
  directory,
  title: id,
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
})

beforeEach(() => {
  useSessionUIStore.setState({ availableWorktreesByProject: new Map(), worktreeMetadata: new Map() })
  useGlobalSessionsStore.setState({ entityById: new Map() })
})

afterEach(() => {
  useSessionUIStore.setState({ availableWorktreesByProject: new Map(), worktreeMetadata: new Map() })
  useGlobalSessionsStore.setState({ entityById: new Map() })
})

describe('worktree move reconciliation', () => {
  test('seeds a new worktree into the published topology once', () => {
    seedKnownWorktree(descriptor)
    seedKnownWorktree(descriptor)

    const worktrees = useSessionUIStore.getState().availableWorktreesByProject.get('/repo')
    expect(worktrees).toHaveLength(1)
    expect(worktrees?.[0]).toMatchObject({
      path: '/repo/feature',
      projectDirectory: '/repo',
      branch: 'feature',
      label: 'feature',
    })
    expect(useSessionUIStore.getState().availableWorktrees).toEqual(worktrees)
  })

  test('normalizes the project key of the seeded worktree', () => {
    seedKnownWorktree({ ...descriptor, projectDirectory: '/repo/' })

    const state = useSessionUIStore.getState()
    expect(state.availableWorktreesByProject.get('/repo')).toHaveLength(1)
    expect(state.availableWorktrees).toHaveLength(1)
  })

  test('attaches a monorepo subdirectory session to the worktree that holds it', () => {
    seedKnownWorktree(descriptor);
    useGlobalSessionsStore.setState({
      entityById: new Map([
        ['ses_sub', sessionOf('ses_sub', '/repo/feature/packages/app')],
      ]),
    });

    reconcileSessionWorktreeMetadata(useSessionUIStore.getState().availableWorktreesByProject);

    expect(useSessionUIStore.getState().worktreeMetadata.get('ses_sub')?.path).toBe('/repo/feature');
  });

  test('fills session worktree metadata from a refreshed topology without overriding known entries', () => {
    const existing: WorktreeMetadata = {
      path: '/repo/other',
      projectDirectory: '/repo',
      branch: 'other',
      label: 'other',
    }
    seedKnownWorktree(descriptor)
    useGlobalSessionsStore.setState({
      entityById: new Map([
        ['ses_1', sessionOf('ses_1', '/repo/feature')],
        ['ses_2', sessionOf('ses_2', '/repo/feature')],
        ['ses_3', sessionOf('ses_3', '/repo')],
      ]),
    })
    useSessionUIStore.setState({ worktreeMetadata: new Map([['ses_2', existing]]) })

    reconcileSessionWorktreeMetadata(useSessionUIStore.getState().availableWorktreesByProject)

    const metadata = useSessionUIStore.getState().worktreeMetadata
    expect(metadata.get('ses_1')?.branch).toBe('feature')
    expect(metadata.get('ses_2')).toEqual(existing)
    expect(metadata.get('ses_3')).toBeUndefined()
  })
})
