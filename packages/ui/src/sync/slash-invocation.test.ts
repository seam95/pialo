import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { piClient } from '@/lib/pi/client'
import { setPiCatalog, usePiCatalogStore } from '@/stores/piCatalog'
import {
  parseLeadingSlash,
  resolveSlashInvocationForDirectory,
  resolveSlashTarget,
} from './slash-invocation'

const projectPath = '/workspace/slash-project'

describe('parseLeadingSlash', () => {
  test('splits only on the first space and preserves newlines, tabs, and extra spaces', () => {
    expect(parseLeadingSlash('plain text')).toBeNull()
    expect(parseLeadingSlash('/')).toBeNull()
    expect(parseLeadingSlash('/   args')).toBeNull()
    expect(parseLeadingSlash('/reflect')).toEqual({ name: 'reflect', argumentsText: '', rest: '' })
    expect(parseLeadingSlash('/reflect\nAuth')).toEqual({ name: 'reflect\nAuth', argumentsText: '', rest: '' })
    expect(parseLeadingSlash('/reflect\tAuth')).toEqual({ name: 'reflect\tAuth', argumentsText: '', rest: '' })
    expect(parseLeadingSlash('/reflect  Auth')).toEqual({ name: 'reflect', argumentsText: ' Auth', rest: '  Auth' })
  })
})

describe('resolveSlashTarget', () => {
  test('prefers exact match and resolves unique case-insensitive variants while rejecting ambiguity', () => {
    const commands = [{ name: 'reflect' }]
    const skills = [{ name: 'Reflect' }]
    expect(resolveSlashTarget('reflect', commands, skills)).toEqual({ kind: 'command', command: { name: 'reflect' }, exact: true })
    expect(resolveSlashTarget('Reflect', commands, skills)).toEqual({ kind: 'skill', skill: { name: 'Reflect' }, exact: true })
    expect(resolveSlashTarget('REFLECT', commands, skills)).toEqual({ kind: 'ambiguous' })
    expect(resolveSlashTarget('REFLECT', commands, [])).toEqual({ kind: 'command', command: { name: 'reflect' }, exact: false })
    expect(resolveSlashTarget('REFLECT', [], skills)).toEqual({ kind: 'skill', skill: { name: 'Reflect' }, exact: false })
  })
})

describe('resolveSlashInvocationForDirectory', () => {
  let listSessionCommandsSpy: ReturnType<typeof spyOn<typeof piClient, 'listSessionCommands'>>
  let listSkillsSpy: ReturnType<typeof spyOn<typeof piClient, 'listSkills'>>

  beforeEach(() => {
    usePiCatalogStore.setState({ currentDirectory: null, revision: 0, directories: new Map() })
    listSessionCommandsSpy = spyOn(piClient, 'listSessionCommands').mockResolvedValue([
      { name: 'reflect', description: 'Reflect', source: 'prompt' },
    ])
    listSkillsSpy = spyOn(piClient, 'listSkills').mockResolvedValue([])
  })

  afterEach(() => {
    listSessionCommandsSpy.mockRestore()
    listSkillsSpy.mockRestore()
  })

  const resolve = async (content: string) => {
    const parsed = parseLeadingSlash(content)
    if (!parsed) throw new Error('Expected slash invocation')
    return resolveSlashInvocationForDirectory(parsed, projectPath, 'ses_1')
  }

  test('resolves an exact cached match without calling live RPC', async () => {
    setPiCatalog(projectPath, [{ name: 'reflect', description: 'Reflect', source: 'prompt' }], [])
    const matched = await resolve('/reflect Auth')
    expect(matched).toMatchObject({ kind: 'command', command: { name: 'reflect' }, exact: true })
    expect(listSessionCommandsSpy).not.toHaveBeenCalled()
    expect(listSkillsSpy).not.toHaveBeenCalled()
  })

  test('resolves a capitalized command to its registered spelling using live catalogs', async () => {
    const matched = await resolve('/Reflect Auth')
    expect(matched).toMatchObject({ kind: 'command', command: { name: 'reflect' }, exact: false })
  })

  test('keeps an exact-case skill over a differently cased command', async () => {
    listSkillsSpy.mockResolvedValue([
      { name: 'Reflect', description: 'Reflect skill', path: `${projectPath}/.agents/skills/Reflect/SKILL.md`, scope: 'project', disableModelInvocation: false },
    ])
    const matched = await resolve('/Reflect Auth')
    expect(matched).toMatchObject({ kind: 'skill', skill: { name: 'Reflect' }, exact: true })
  })

  test('throws when skills fail to load and no exact-case live command matches', async () => {
    listSkillsSpy.mockRejectedValue(new Error('skills offline'))
    await expect(resolve('/Reflect Auth')).rejects.toThrow('Could not load skills to resolve /Reflect')
    expect(await resolve('/reflect Auth')).toMatchObject({ kind: 'command', command: { name: 'reflect' }, exact: true })
  })

  test('throws when live commands fail to load instead of falling back to an empty cache', async () => {
    listSessionCommandsSpy.mockRejectedValue(new Error('commands offline'))
    listSkillsSpy.mockResolvedValue([
      { name: 'reflect', description: 'Reflect skill', path: `${projectPath}/.agents/skills/reflect/SKILL.md`, scope: 'project', disableModelInvocation: false },
    ])
    await expect(resolve('/Reflect Auth')).rejects.toThrow('Could not load commands to resolve /Reflect')
  })
})
