const SKILL_MENTION_PREFIX = "The user explicitly mentioned these skills in their message: "
const SKILL_MENTION_SUFFIX = ". Read the matching SKILL.md from Pi's available skills directory and use the skill when it is relevant to accomplishing the user's request."

export const buildSkillMentionInstruction = (skillNames: readonly string[]): string | null => {
  if (skillNames.length === 0) return null
  const formatted = skillNames.map((name) => `$${name}`).join(", ")
  return `${SKILL_MENTION_PREFIX}${formatted}${SKILL_MENTION_SUFFIX}`
}

export const stripTrailingSkillMentionInstruction = (text: string): string => {
  if (!text.endsWith(SKILL_MENTION_SUFFIX)) return text
  const separator = `\n\n${SKILL_MENTION_PREFIX}`
  const start = text.lastIndexOf(separator)
  if (start === -1) return text
  const middle = text.slice(start + separator.length, text.length - SKILL_MENTION_SUFFIX.length)
  if (!middle || middle.includes("\n")) return text
  return text.slice(0, start)
}
