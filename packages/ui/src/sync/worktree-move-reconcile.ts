import type { SessionDirectoryWorktreeDescriptor } from '@pialo/contracts'

import { normalizePath } from '@/lib/pathNormalization'
import { findWorktreeHoldingDirectory } from '@/lib/worktrees/worktreePaths'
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
  const projectKey = normalizePath(worktree.projectDirectory)
  if (projectKey === null) return
  const known = state.availableWorktreesByProject.get(projectKey) ?? []
  const target = normalizePath(worktree.path)
  if (target !== null && known.some((entry) => normalizePath(entry.path) === target)) return
  const next = new Map(state.availableWorktreesByProject)
  next.set(projectKey, [...known, metadataOf(worktree)])
  useSessionUIStore.setState({
    availableWorktreesByProject: next,
    availableWorktrees: [...next.values()].flat(),
  })
}

export const reconcileSessionWorktreeMetadata = (
  worktreesByProject: ReadonlyMap<string, readonly WorktreeMetadata[]>,
): void => {
  const allWorktrees = [...worktreesByProject.values()].flat()
  if (allWorktrees.length === 0) return
  const state = useSessionUIStore.getState()
  let worktreeMetadata: Map<string, WorktreeMetadata> | null = null
  for (const [sessionId, session] of useGlobalSessionsStore.getState().entityById) {
    const worktree = findWorktreeHoldingDirectory(allWorktrees, session.directory)
    if (worktree === undefined || state.worktreeMetadata.get(sessionId) !== undefined) continue
    if (worktreeMetadata === null) worktreeMetadata = new Map(state.worktreeMetadata)
    worktreeMetadata.set(sessionId, worktree)
  }
  if (worktreeMetadata !== null) useSessionUIStore.setState({ worktreeMetadata })
}
