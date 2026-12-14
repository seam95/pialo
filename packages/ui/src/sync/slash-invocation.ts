import { piClient } from "@/lib/pi/client"
import type { Command } from "@/lib/pi/model"
import {
  selectAvailableSkillsForDirectory,
  selectCommandsForDirectory,
  type SkillCatalogEntry,
} from "@/stores/piCatalog"

export type ParsedLeadingSlash = {
  name: string
  argumentsText: string
  rest: string
}

export type SlashTargetMatch<TCommand extends { name: string }, TSkill extends { name: string }> =
  | { kind: "command"; command: TCommand; exact: boolean }
  | { kind: "skill"; skill: TSkill; exact: boolean }
  | { kind: "ambiguous" }
  | { kind: "none" }

export function parseLeadingSlash(content: string): ParsedLeadingSlash | null {
  if (!content.startsWith("/")) return null
  const separatorIndex = content.indexOf(" ")
  if (separatorIndex === -1) {
    const name = content.slice(1)
    return name ? { name, argumentsText: "", rest: "" } : null
  }
  const name = content.slice(1, separatorIndex)
  if (!name) return null
  return { name, argumentsText: content.slice(separatorIndex + 1), rest: content.slice(separatorIndex) }
}

export function resolveSlashTarget<
  TCommand extends { name: string },
  TSkill extends { name: string },
>(
  typedName: string,
  commands: readonly TCommand[],
  skills: readonly TSkill[],
): SlashTargetMatch<TCommand, TSkill> {
  if (!typedName) return { kind: "none" }

  const exactCommand = commands.find((candidate) => candidate.name === typedName)
  if (exactCommand) return { kind: "command", command: exactCommand, exact: true }

  const exactSkill = skills.find((candidate) => candidate.name === typedName)
  if (exactSkill) return { kind: "skill", skill: exactSkill, exact: true }

  const lowered = typedName.toLowerCase()
  let matchedCommand: TCommand | null = null
  let matchedSkill: TSkill | null = null
  let matchedRegisteredName: string | null = null

  for (const candidate of commands) {
    if (candidate.name.toLowerCase() !== lowered) continue
    if (matchedRegisteredName !== null && matchedRegisteredName !== candidate.name) {
      return { kind: "ambiguous" }
    }
    matchedRegisteredName = candidate.name
    if (!matchedCommand) matchedCommand = candidate
  }

  for (const candidate of skills) {
    if (candidate.name.toLowerCase() !== lowered) continue
    if (matchedRegisteredName !== null && matchedRegisteredName !== candidate.name) {
      return { kind: "ambiguous" }
    }
    matchedRegisteredName = candidate.name
    if (!matchedSkill) matchedSkill = candidate
  }

  if (matchedCommand) return { kind: "command", command: matchedCommand, exact: false }
  if (matchedSkill) return { kind: "skill", skill: matchedSkill, exact: false }
  return { kind: "none" }
}

export async function resolveSlashInvocationForDirectory(
  parsed: ParsedLeadingSlash,
  directory: string | null | undefined,
  sessionId?: string,
): Promise<SlashTargetMatch<Command, SkillCatalogEntry>> {
  const cachedCommands = selectCommandsForDirectory(directory)
  const cachedSkills = selectAvailableSkillsForDirectory(directory)
  const cached = resolveSlashTarget(parsed.name, cachedCommands, cachedSkills)

  if ((cached.kind === "command" || cached.kind === "skill") && cached.exact) {
    return cached
  }

  if (!directory) {
    return cached
  }

  const [commandsResult, skillsResult] = await Promise.allSettled([
    piClient.listSessionCommands(directory, sessionId),
    piClient.listSkills(directory),
  ])

  if (commandsResult.status !== "fulfilled") {
    throw new Error(`Could not load commands to resolve /${parsed.name}`)
  }

  const liveCommands: Command[] = commandsResult.value.map((command) => {
    const entry: Command = { name: command.name, description: command.description, source: command.source }
    if (command.source === "builtin") entry.isBuiltIn = true
    return entry
  })

  const exactLiveCommand = liveCommands.find((candidate) => candidate.name === parsed.name)
  if (exactLiveCommand) {
    return { kind: "command", command: exactLiveCommand, exact: true }
  }

  if (skillsResult.status !== "fulfilled") {
    throw new Error(`Could not load skills to resolve /${parsed.name}`)
  }

  const liveSkills: SkillCatalogEntry[] = skillsResult.value
    .filter((skill) => !skill.disableModelInvocation)
    .map((skill) => ({
      name: skill.name,
      path: skill.path,
      scope: skill.scope === "project" ? "project" : "user",
      description: skill.description,
      source: skill.scope,
    }))

  return resolveSlashTarget(parsed.name, liveCommands, liveSkills)
}
