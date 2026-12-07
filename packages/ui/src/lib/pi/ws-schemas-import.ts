import { z } from "zod"
import type {
  CatalogRefreshResult,
  GithubSkillScanResult,
  ManagedSkillView,
  McpImportRunResult,
  PackagesCatalogResult,
  PackagesUpdateCheckResult,
  McpScanResult,
  McpStatusSnapshot,
  ManagedPromptView,
  PromptDocument,
  PromptSettingsSnapshot,
  SkillDocument,
  SkillSettingsSnapshot,
  SkillUpdateFromSourceResult,
  SkillUpdatesCheckResult,
  WireSkillEntry,
  McpTestServerResult,
  SkillImportCandidate,
  SkillImportRunResult,
  SkillImportSource,
  SkillScanResult,
} from "@pialo/contracts"


export const wireSkillSchema = z.object({
  name: z.string(),
  description: z.string(),
  path: z.string(),
  scope: z.enum(["project", "builtin", "user", "alias"]),
  disableModelInvocation: z.boolean(),
}) satisfies z.ZodType<WireSkillEntry>

export const wirePackagesSchema = z.object({
  packages: z.array(z.object({
    source: z.string(),
    scope: z.enum(["user", "project"]),
    enabled: z.boolean(),
    installedPath: z.string().optional(),
  })),
  extensions: z.array(z.object({
    path: z.string(),
    tools: z.array(z.string()),
    commands: z.array(z.string()),
    toolDetails: z.array(z.object({
      name: z.string(),
      description: z.string(),
    })).optional(),
    error: z.string().optional(),
    mtimeMs: z.number().optional(),
    id: z.string().optional(),
    enabled: z.boolean().optional(),
    activationState: z.enum(["enabled", "disabled", "applying", "failed"]).optional(),
    readOnly: z.boolean().optional(),
    scope: z.enum(["user", "project"]).optional(),
    packageSource: z.string().optional(),
  })),
  skills: z.array(wireSkillSchema),
  prompts: z.array(z.object({
    name: z.string(),
    description: z.string(),
    path: z.string(),
    argumentHint: z.string().optional(),
  })),
  themes: z.array(z.object({ name: z.string(), path: z.string() })),
  installFailures: z.array(z.object({
    source: z.string(),
    scope: z.enum(["user", "project"]),
    message: z.string(),
  })),
}) satisfies z.ZodType<PackagesCatalogResult>

export const packagesUpdateCheckResultSchema = z.object({
  updates: z.array(z.object({
    source: z.string(),
    displayName: z.string(),
    type: z.enum(["npm", "git"]),
    scope: z.enum(["user", "project"]),
  })),
  checkedAt: z.number(),
  fromCache: z.boolean(),
  offline: z.boolean(),
  error: z.string().optional(),
}) satisfies z.ZodType<PackagesUpdateCheckResult>

const mcpScanTool = z.enum(["claude-desktop", "claude-code", "cursor", "codex", "opencode"])

export const mcpScanSchema = z.object({
  scanId: z.string(),
  sources: z.array(z.object({
    tool: mcpScanTool,
    label: z.string(),
    path: z.string(),
    count: z.number(),
    error: z.string().optional(),
  })),
  candidates: z.array(z.object({
    id: z.string(),
    name: z.string(),
    tool: mcpScanTool,
    source: z.string(),
    path: z.string(),
    transport: z.enum(["stdio", "http"]),
    target: z.string(),
    risk: z.array(z.enum(["credentials", "value-commands", "plain-http"])),
    disabled: z.boolean(),
  })),
}) satisfies z.ZodType<McpScanResult>

export const mcpImportRunSchema = z.object({
  imported: z.array(z.object({
    id: z.string(),
    name: z.string(),
    scope: z.enum(["user", "project"]),
    target: z.string(),
  })),
  skipped: z.array(z.object({ id: z.string(), name: z.string(), reason: z.string() })),
  failed: z.array(z.object({ id: z.string(), name: z.string(), reason: z.string() })),
  status: z.custom<McpStatusSnapshot>(() => true),
}) satisfies z.ZodType<McpImportRunResult>

export const mcpTestServerSchema = z.object({
  scope: z.enum(["user", "project"]),
  directory: z.string().nullable(),
  name: z.string(),
  fingerprint: z.string(),
  ok: z.boolean(),
  status: z.enum(["ok", "failed", "timeout", "needs-auth"]),
  durationMs: z.number(),
  toolCount: z.number(),
  tools: z.array(z.string()),
  error: z.string().optional(),
}) satisfies z.ZodType<McpTestServerResult>

export const catalogRefreshSchema = z.object({
  completed: z.array(z.string()),
  deferred: z.array(z.string()),
  failed: z.array(z.object({ directory: z.string(), error: z.string() })),
}) satisfies z.ZodType<CatalogRefreshResult>

const skillOriginSchema = z.object({
  kind: z.literal("github"),
  repository: z.string(),
  ref: z.string(),
  commit: z.string(),
  repoPath: z.string(),
  pluginName: z.string().optional(),
  importedAt: z.number(),
  updatedAt: z.number(),
})

export const managedSkillSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  path: z.string(),
  scope: z.enum(["project", "builtin", "user", "alias"]),
  enabled: z.boolean(),
  readOnly: z.boolean(),
  shadowed: z.boolean(),
  effective: z.boolean(),
  admitted: z.boolean(),
  globalEnabled: z.boolean(),
  projectOverride: z.boolean().nullable(),
  disableModelInvocation: z.boolean(),
  packageSource: z.string().optional(),
  origin: skillOriginSchema.optional(),
}) satisfies z.ZodType<ManagedSkillView>

export const skillSettingsSnapshotSchema = z.object({
  directory: z.string().nullable(),
  skills: z.array(managedSkillSchema),
  sourcesStatus: z.enum(["ok", "unreadable"]).optional(),
  sourcesError: z.string().optional(),
}) satisfies z.ZodType<SkillSettingsSnapshot>

export const skillSettingsWithRefreshSchema = skillSettingsSnapshotSchema.extend({ refresh: catalogRefreshSchema })

export const skillDocumentSchema = z.object({
  id: z.string(),
  content: z.string(),
  metadata: z.object({
    name: z.string(),
    description: z.string(),
    scope: z.enum(["project", "builtin", "user", "alias"]),
    path: z.string(),
    readOnly: z.boolean(),
    mtimeMs: z.number(),
    disableModelInvocation: z.boolean(),
  }),
}) satisfies z.ZodType<SkillDocument>

export const managedPromptSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  path: z.string(),
  scope: z.enum(["user", "project"]),
  readOnly: z.boolean(),
  argumentHint: z.string().optional(),
  packageSource: z.string().optional(),
}) satisfies z.ZodType<ManagedPromptView>

export const promptSettingsSnapshotSchema = z.object({
  directory: z.string().nullable(),
  prompts: z.array(managedPromptSchema),
}) satisfies z.ZodType<PromptSettingsSnapshot>

export const promptDocumentSchema = z.object({
  id: z.string(),
  content: z.string(),
  metadata: z.object({
    name: z.string(),
    description: z.string(),
    scope: z.enum(["user", "project"]),
    path: z.string(),
    readOnly: z.boolean(),
    mtimeMs: z.number(),
    argumentHint: z.string().optional(),
  }),
}) satisfies z.ZodType<PromptDocument>


export const skillImportRunSchema = z.object({
  imported: z.array(z.object({
    id: z.string(),
    name: z.string(),
    scope: z.enum(["user", "project"]),
    path: z.string(),
  })),
  skipped: z.array(z.object({ id: z.string(), name: z.string(), reason: z.string() })),
  failed: z.array(z.object({ id: z.string(), name: z.string(), reason: z.string() })),
  skills: z.array(managedSkillSchema),
  refresh: catalogRefreshSchema,
}) satisfies z.ZodType<SkillImportRunResult>

const skillImportTool = z.enum([
  "claude-code",
  "claude-plugin",
  "codex",
  "copilot",
  "gemini",
  "agents",
  "project-claude",
  "project-copilot",
  "project-gemini",
  "github",
])

const skillImportSourceSchema = z.object({
  tool: skillImportTool,
  label: z.string(),
  path: z.string(),
  count: z.number(),
  error: z.string().optional(),
}) satisfies z.ZodType<SkillImportSource>

const skillImportCandidateSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  tool: skillImportTool,
  source: z.string(),
  path: z.string(),
  slug: z.string().optional(),
  alreadyExists: z.boolean().optional(),
  pluginName: z.string().optional(),
  repository: z.string().optional(),
  ref: z.string().optional(),
  commit: z.string().optional(),
}) satisfies z.ZodType<SkillImportCandidate>

export const skillScanSchema = z.object({
  scanId: z.string(),
  sources: z.array(skillImportSourceSchema),
  candidates: z.array(skillImportCandidateSchema),
}) satisfies z.ZodType<SkillScanResult>

export const githubSkillScanSchema = z.object({
  scanId: z.string(),
  repository: z.string(),
  ref: z.string(),
  commit: z.string(),
  subpath: z.string().nullable(),
  discoveryMode: z.enum(["marketplace", "scan"]),
  totalCount: z.number(),
  truncated: z.boolean(),
  warnings: z.array(z.string()),
  candidates: z.array(skillImportCandidateSchema),
}) satisfies z.ZodType<GithubSkillScanResult>

export const skillUpdatesCheckSchema = z.object({
  checkedAt: z.number(),
  sourcesStatus: z.enum(["ok", "unreadable"]),
  sourcesError: z.string().optional(),
  items: z.array(z.object({
    id: z.string(),
    name: z.string(),
    scope: z.enum(["user", "project"]),
    repository: z.string(),
    ref: z.string(),
    currentCommit: z.string(),
    latestCommit: z.string().optional(),
    status: z.enum(["up-to-date", "update-available", "error"]),
    error: z.string().optional(),
  })),
}) satisfies z.ZodType<SkillUpdatesCheckResult>

export const skillUpdateFromSourceSchema = z.union([
  z.object({
    status: z.literal("updated"),
    id: z.string(),
    name: z.string(),
    previousCommit: z.string(),
    commit: z.string(),
    skills: z.array(managedSkillSchema),
    refresh: catalogRefreshSchema,
  }),
  z.object({
    status: z.literal("up-to-date"),
    id: z.string(),
    name: z.string(),
    commit: z.string(),
    skills: z.array(managedSkillSchema),
  }),
  z.object({
    status: z.literal("local-changes-conflict"),
    id: z.string(),
    name: z.string(),
    currentCommit: z.string(),
    latestCommit: z.string(),
  }),
]) satisfies z.ZodType<SkillUpdateFromSourceResult>
