import type { McpScope, WireJson } from '@pialo/contracts'

export interface ServerDraft {
  scope: McpScope
  name: string
  transport: 'stdio' | 'http'
  command: string
  args: string
  url: string
  headers: string
  env: string
}

export interface McpConfig {
  [key: string]: WireJson
}

export const EMPTY_DRAFT: ServerDraft = {
  scope: 'project',
  name: '',
  transport: 'stdio',
  command: '',
  args: '',
  url: '',
  headers: '',
  env: '',
}

const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]+$/

export function isValidMcpServerName(name: string): boolean {
  return SERVER_NAME_PATTERN.test(name)
}

const isText = (value: WireJson): value is string => Object.prototype.toString.call(value) === '[object String]'

const isConfigObject = (value: WireJson): value is Record<string, WireJson> => (
  value !== null && Object.prototype.toString.call(value) === '[object Object]'
)

function parseKeyValueLines(raw: string) {
  const entries: Array<[string, string]> = []
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const separator = trimmed.indexOf('=')
    if (separator <= 0) continue
    const key = trimmed.slice(0, separator).trim()
    if (!key) continue
    entries.push([key, trimmed.slice(separator + 1).trim()])
  }
  return Object.fromEntries(entries)
}

export function splitArgs(raw: string): string[] {
  const args: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  for (const char of raw) {
    if (quote !== null) {
      if (char === quote) quote = null
      else current += char
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (/\s/.test(char)) {
      if (current) {
        args.push(current)
        current = ''
      }
      continue
    }
    current += char
  }
  if (current) args.push(current)
  return args
}

export function isPlainHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:') return false
    return !['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname)
  } catch {
    return false
  }
}

export interface McpPreset {
  id: string
  name: string
  config: McpConfig
}

export const MCP_PRESETS: readonly McpPreset[] = [
  {
    id: 'context7',
    name: 'Context7',
    config: { command: 'npx', args: ['-y', '@upstash/context7-mcp'], exposure: 'deferred' },
  },
  {
    id: 'deepwiki',
    name: 'DeepWiki',
    config: { command: 'npx', args: ['-y', 'mcp-remote', 'https://mcp.deepwiki.com/mcp'], exposure: 'deferred' },
  },
  {
    id: 'linear',
    name: 'Linear',
    config: { command: 'npx', args: ['-y', '@tacticlaunch/mcp-linear'], exposure: 'deferred' },
  },
  {
    id: 'sentry',
    name: 'Sentry',
    config: { command: 'npx', args: ['-y', '@sentry/mcp-server'], exposure: 'deferred' },
  },
  {
    id: 'playwright',
    name: 'Playwright',
    config: { command: 'npx', args: ['-y', '@playwright/mcp'], exposure: 'deferred' },
  },
]

const textOf = (value: WireJson): string => (isText(value) ? value : '')

const linesOf = (value: WireJson): string => {
  if (!isConfigObject(value)) return ''
  return Object.entries(value)
    .map(([key, entry]) => `${key}=${isText(entry) ? entry : String(entry)}`)
    .join('\n')
}

export function configOf(draft: ServerDraft, baseConfig: WireJson = undefined): McpConfig {
  const base = isConfigObject(baseConfig) ? baseConfig : {}
  const config: McpConfig = { ...base }
  delete config.command
  delete config.args
  delete config.env
  delete config.url
  delete config.headers

  const baseCommand = textOf(base.command)
  const baseUrl = textOf(base.url)
  const baseArgs = Array.isArray(base.args) ? base.args.filter(isText) : []

  if (draft.transport === 'http') {
    const url = draft.url.trim()
    if (url || baseUrl) config.url = url
    const headers = parseKeyValueLines(draft.headers)
    if (Object.keys(headers).length > 0) config.headers = headers
  } else {
    const command = draft.command.trim()
    if (command || baseCommand) config.command = command
    const args = draft.args.trim()
    if (args) config.args = baseArgs.length > 0 && args === baseArgs.join(' ') ? baseArgs : splitArgs(args)
    else if (baseArgs.length > 0) config.args = []
    const env = parseKeyValueLines(draft.env)
    if (Object.keys(env).length > 0) config.env = env
  }

  const hasTransport = draft.transport === 'http' ? Boolean(draft.url.trim() || baseUrl) : Boolean(draft.command.trim() || baseCommand)
  if (config.exposure === undefined && hasTransport) config.exposure = 'deferred'
  return config
}

export function hasServerTransport(rawConfig: WireJson): boolean {
  const raw = isConfigObject(rawConfig) ? rawConfig : {}
  return isText(raw.command) || isText(raw.url)
}

export function hasConfiguredTransport(rawConfig: WireJson): boolean {
  const raw = isConfigObject(rawConfig) ? rawConfig : {}
  const command = raw.command
  const url = raw.url
  return (isText(command) && command.trim().length > 0) || (isText(url) && url.trim().length > 0)
}

export function serverConfigOf(rawFile: WireJson, name: string): McpConfig {
  if (!isConfigObject(rawFile) || !isConfigObject(rawFile.mcpServers)) return {}
  const entry = rawFile.mcpServers[name]
  return isConfigObject(entry) ? entry : {}
}

export function canonicalMcpConfigJson(value: WireJson): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalMcpConfigJson(entry)).join(',')}]`
  }
  if (isConfigObject(value)) {
    const keys = Object.keys(value).sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalMcpConfigJson(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export function draftFromConfig(scope: McpScope, name: string, rawConfig: WireJson): ServerDraft {
  const raw = isConfigObject(rawConfig) ? rawConfig : {}
  const transport = isText(raw.url) || isConfigObject(raw.headers) ? 'http' : 'stdio'
  return {
    scope,
    name,
    transport,
    command: textOf(raw.command),
    args: Array.isArray(raw.args) ? raw.args.filter(isText).join(' ') : '',
    url: textOf(raw.url),
    headers: linesOf(raw.headers),
    env: linesOf(raw.env),
  }
}
