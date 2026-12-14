import { create } from 'zustand'
import type { Command } from '@/lib/pi/model'
import type { WireSlashCommand } from '@pialo/contracts'
import { normalizePath } from '@/lib/pathNormalization'

export type SkillCatalogEntry = {
  id?: string
  name: string
  path: string
  scope: 'user' | 'project'
  description?: string
  source?: string
  group?: string
  renamable?: boolean
}

type CommandDirectorySource = {
  open: boolean
  worktreeStartDirectory?: { worktreeRoot: string; directory: string | null } | null
}

export type ComposerCommandDirectory =
  | { status: 'pending' }
  | { status: 'resolved'; directory: string | null | undefined }

export const resolveCommandDirectory = (
  directory: string | null | undefined,
  draft: CommandDirectorySource | null,
): ComposerCommandDirectory => {
  const start = draft?.open ? draft.worktreeStartDirectory : null
  if (!start || !directory || normalizePath(directory) !== start.worktreeRoot) {
    return { status: 'resolved', directory }
  }
  if (start.directory === null) return { status: 'pending' }
  return { status: 'resolved', directory: start.directory }
}

interface DirectoryCatalog {
  commands: Command[]
  skills: SkillCatalogEntry[]
  loaded: boolean
  error: string | null
}

type PiCatalogState = {
  currentDirectory: string | null
  revision: number
  directories: ReadonlyMap<string, DirectoryCatalog>
}

const EMPTY_CATALOG: DirectoryCatalog = { commands: [], skills: [], loaded: false, error: null }

export const usePiCatalogStore = create<PiCatalogState>(() => ({
  currentDirectory: null,
  revision: 0,
  directories: new Map(),
}))

export const usePiCatalogRevision = (): number => usePiCatalogStore((state) => state.revision)

const keyOf = (directory: string | null | undefined): string => (
  directory === undefined || directory === null ? '' : normalizePath(directory) ?? directory
)

export const setCurrentPiCatalogDirectory = (directory: string | null | undefined): void => {
  const key = keyOf(directory)
  usePiCatalogStore.setState((state) => (
    state.currentDirectory === key ? state : { currentDirectory: key }
  ))
}

const commandsOfWire = (commands: readonly WireSlashCommand[]): Command[] => commands.map((command) => {
  const entry: Command = { name: command.name, description: command.description, source: command.source }
  if (command.source === 'builtin') entry.isBuiltIn = true
  return entry
})

const skillsOfWire = (skills: ReadonlyArray<{ name: string; description: string; path: string; scope: string; disableModelInvocation: boolean }>): SkillCatalogEntry[] => skills
  .filter((skill) => !skill.disableModelInvocation)
  .map((skill) => ({
    name: skill.name,
    path: skill.path,
    scope: skill.scope === 'project' ? 'project' : 'user',
    description: skill.description,
    source: skill.scope,
  }))

export const setPiCatalog = (
  directory: string | null | undefined,
  commands: readonly WireSlashCommand[],
  skills: ReadonlyArray<{ name: string; description: string; path: string; scope: string; disableModelInvocation: boolean }>,
): void => {
  const key = keyOf(directory)
  usePiCatalogStore.setState((state) => ({
    revision: state.revision + 1,
    directories: new Map(state.directories).set(key, {
      commands: commandsOfWire(commands),
      skills: skillsOfWire(skills),
      loaded: true,
      error: null,
    }),
  }))
}

export const setPiCatalogFailure = (directory: string | null | undefined, error: string): void => {
  const key = keyOf(directory)
  usePiCatalogStore.setState((state) => {
    const current = state.directories.get(key) ?? EMPTY_CATALOG
    return {
      revision: state.revision + 1,
      directories: new Map(state.directories).set(key, { ...current, error }),
    }
  })
}

const catalogOf = (directory: string | null | undefined): DirectoryCatalog => (
  usePiCatalogStore.getState().directories.get(keyOf(directory)) ?? EMPTY_CATALOG
)

export const selectCommandsForComposer = (
  _state?: unknown,
  target?: ComposerCommandDirectory,
): Command[] => {
  const directory = target?.status === 'resolved' ? target.directory : usePiCatalogStore.getState().currentDirectory
  return catalogOf(directory).commands
}

export const selectCommandsForDirectory = (directory?: string | null): Command[] => {
  const target = directory === undefined ? usePiCatalogStore.getState().currentDirectory : directory
  return catalogOf(target).commands
}
export const isCommandOfferedInComposer = (_command?: Command): boolean => true

export const selectAvailableSkillsForDirectory = (directory?: string | null): SkillCatalogEntry[] => {
  const target = directory === undefined ? usePiCatalogStore.getState().currentDirectory : directory
  return catalogOf(target).skills
}
export const selectCatalogLoadedForDirectory = (directory?: string | null): boolean => {
  const target = directory === undefined ? usePiCatalogStore.getState().currentDirectory : directory
  return catalogOf(target).loaded
}
export const selectCatalogErrorForDirectory = (directory?: string | null): string | null => {
  const target = directory === undefined ? usePiCatalogStore.getState().currentDirectory : directory
  return catalogOf(target).error
}
