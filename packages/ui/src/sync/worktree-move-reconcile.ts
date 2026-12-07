import type { SessionDirectoryWorktreeDescriptor } from '@pialo/contracts'

import { normalizePath } from '@/lib/pathNormalization'
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore'
import type { WorktreeMetadata } from '@/types/worktree'
import { useSessionUIStore } from './session-ui-store'

const metadataOf = (worktree: SessionDirectoryWorktreeDescriptor): WorktreeMetadata => ({
  path: worktree.path,
  projectDirectory: worktree.projectDirectory,
  branch: worktree.branch,
  label: worktree.branch,
  name: worktree.name,
})

export const seedKnownWorktree = (worktree: SessionDirectoryWorktreeDescriptor): void => {
  const state = useSessionUIStore.getState()
  const projectKey = worktree.projectDirectory
  const known = state.availableWorktreesByProject.get(projectKey) ?? []
  const target = normalizePath(worktree.path)
  if (target !== null && known.some((entry) => normalizePath(entry.path) === target)) return
  const next = new Map(state.availableWorktreesByProject)
  next.set(projectKey, [...known, metadataOf(worktree)])
  useSessionUIStore.setState({ availableWorktreesByProject: next })
}

export const reconcileSessionWorktreeMetadata = (
  worktreesByProject: ReadonlyMap<string, readonly WorktreeMetadata[]>,
): void => {
  const byPath = new Map<string, WorktreeMetadata>()
  for (const worktrees of worktreesByProject.values()) {
    for (const worktree of worktrees) {
      const key = normalizePath(worktree.path)
      if (key !== null) byPath.set(key, worktree)
    }
  }
  if (byPath.size === 0) return
  const state = useSessionUIStore.getState()
  let worktreeMetadata: Map<string, WorktreeMetadata> | null = null
  for (const [sessionId, session] of useGlobalSessionsStore.getState().entityById) {
    const directory = normalizePath(session.directory)
    const worktree = directory === null ? undefined : byPath.get(directory)
    if (worktree === undefined || state.worktreeMetadata.get(sessionId) !== undefined) continue
    if (worktreeMetadata === null) worktreeMetadata = new Map(state.worktreeMetadata)
    worktreeMetadata.set(sessionId, worktree)
  }
  if (worktreeMetadata !== null) useSessionUIStore.setState({ worktreeMetadata })
}
