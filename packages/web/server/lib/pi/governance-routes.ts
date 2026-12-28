import { z } from 'zod';
import type {
  CatalogRefreshResult,
  PackagesCatalogResult,
  ProjectTrustSummary,
  SaveAgentDefinitionInput,
  WireJson,
  WireSkillEntry,
  WsMethodName,
} from '@pialo/contracts';
import { SUBAGENTS_PLUGIN_ID, SUBSESSIONS_PLUGIN_ID } from '@pialo/contracts';

import { agentDefinitionFieldsSchema, toAgentDefinitionFields } from './agent-definitions.js';
import type { CatalogResources } from './catalog-resources.js';
import { PiHostError } from './errors.js';
import type { PackagesCatalogRuntime } from './packages-catalog.js';
import type { ProjectTrustRuntime } from './project-trust.js';
import type { SessionForkOptions, SessionTreeRuntime } from './session-tree.js';

const directory = z.string().min(1);
const trust = z.enum(['granted', 'untrusted']);

const schemas = {
  trustSummary: z.object({ directory }),
  setPiResourceTrust: z.object({ directory, trust }),
  setAliasSkillTrust: z.object({ directory, trusted: z.boolean() }),
  acknowledgeAliasSkills: z.object({ directory, names: z.array(z.string().min(1)).max(200) }),
  deferTrustReview: z.object({ directory }),
  skillsList: z.object({ directory: directory.optional() }),
  skillsListManaged: z.object({ directory: directory.optional() }),
  skillsSetEnabled: z.object({
    id: z.string().min(1),
    scope: z.enum(['global', 'project']),
    directory: directory.optional(),
    enabled: z.boolean().nullable(),
  }),
  skillsRead: z.object({ id: z.string().min(1), directory: directory.optional() }),
  skillsSave: z.discriminatedUnion('mode', [
    z.object({
      mode: z.literal('create'),
      scope: z.enum(['user', 'project']),
      directory: directory.optional(),
      name: z.string().min(1),
      content: z.string(),
    }),
    z.object({
      mode: z.literal('edit'),
      id: z.string().min(1),
      directory: directory.optional(),
      content: z.string(),
      expectedMtimeMs: z.number(),
    }),
  ]),
  skillsRemove: z.object({ id: z.string().min(1), directory: directory.optional(), expectedMtimeMs: z.number() }),
  agentsList: z.object({ directory: directory.optional() }),
  agentsSave: z.object({
    scope: z.enum(['user', 'project']),
    directory: directory.optional(),
    sourceName: z.string().min(1).optional(),
    expectedVersion: z.string().min(1).optional(),
    definition: agentDefinitionFieldsSchema,
  }),
  agentsRemove: z.object({
    scope: z.enum(['user', 'project']),
    directory: directory.optional(),
    sourceName: z.string().min(1),
    expectedVersion: z.string().min(1),
  }),
  packagesList: z.object({ directory: directory.optional() }),
  packagesSetEnabled: z.object({ source: z.string().min(1), scope: z.enum(['user', 'project']).optional(), directory: directory.optional(), enabled: z.boolean() }),
  packagesSetResourceEnabled: z.object({ id: z.string().min(1), scope: z.enum(['user', 'project']), directory: directory.optional(), enabled: z.boolean() }),
  packagesCheckUpdates: z.object({ directory: directory.optional(), force: z.boolean().optional() }),
  packagesInstall: z.object({ scope: z.enum(['user', 'project']), directory: directory.optional(), source: z.string().min(1) }),
  packagesRemove: z.object({ scope: z.enum(['user', 'project']), directory: directory.optional(), source: z.string().min(1) }),
  packagesUpdate: z.object({ scope: z.enum(['user', 'project']), directory: directory.optional(), source: z.string().min(1) }),
  getTree: z.object({ sessionId: z.string().min(1), directory: directory.optional() }),
  navigateTree: z.object({
    sessionId: z.string().min(1),
    targetId: z.string().min(1),
    summarize: z.boolean().optional(),
    customInstructions: z.string().optional(),
    expectedLeafId: z.string().min(1).nullable().optional(),
  }),
  fork: z.object({
    sessionId: z.string().min(1),
    entryId: z.string().min(1),
    directory: directory.optional(),
    title: z.string().optional(),
  }),
  getCommands: z.object({ directory, sessionId: z.string().min(1).optional() }),
} satisfies Record<string, z.ZodType<unknown>>;

export const GOVERNANCE_METHODS: ReadonlySet<WsMethodName> = new Set<WsMethodName>([
  'project.trustSummary',
  'project.setPiResourceTrust',
  'project.setAliasSkillTrust',
  'project.acknowledgeAliasSkills',
  'project.deferTrustReview',
  'skills.list',
  'skills.listManaged',
  'skills.setEnabled',
  'skills.read',
  'skills.save',
  'skills.remove',
  'agents.list',
  'agents.save',
  'agents.remove',
  'packages.list',
  'packages.setEnabled',
  'packages.setResourceEnabled',
  'packages.checkUpdates',
  'packages.install',
  'packages.remove',
  'packages.update',
  'session.getTree',
  'session.navigateTree',
  'session.fork',
  'session.getCommands',
]);

function parse<Schema extends z.ZodType>(schema: Schema, params: WireJson): z.infer<Schema> {
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    throw new PiHostError('INVALID_PARAMS', parsed.error.issues.map((issue) => issue.message).join('; '));
  }
  return parsed.data;
}

function wire<Value>(value: Value): WireJson {
  // SAFETY: governance results are assembled from contract values and JSON primitives.
  return value as WireJson;
}

interface NavigateOptions {
  summarize?: boolean;
  customInstructions?: string;
  expectedLeafId?: string | null;
}

export interface GovernanceRoutesDependencies {
  trust: ProjectTrustRuntime;
  packages: PackagesCatalogRuntime;
  catalog: CatalogResources;
  tree: SessionTreeRuntime;
  agentDir: string;
  reloadDirectory?: (directory: string) => Promise<void>;
  refreshCatalog: (scope: 'global' | 'project', directory: string | null) => Promise<CatalogRefreshResult>;
  publishCatalogChanged: (scope: 'global' | 'project', directory: string | null) => void;
  publishMcpStatus?: (directory: string) => void;
}

export interface GovernanceRoutes {
  handles: (method: WsMethodName) => boolean;
  handleRequest: (method: WsMethodName, params: WireJson) => Promise<WireJson>;
}

export function createGovernanceRoutes(dependencies: GovernanceRoutesDependencies): GovernanceRoutes {
  const refreshAndPublish = async (
    scope: 'global' | 'project',
    targetDirectory: string | null,
  ): Promise<CatalogRefreshResult> => {
    const refresh = await dependencies.refreshCatalog(scope, targetDirectory);
    dependencies.publishCatalogChanged(scope, targetDirectory);
    return refresh;
  };
  const publishPackageChange = (scope: 'user' | 'project', directory: string | undefined): void => {
    if (scope === 'project') dependencies.publishCatalogChanged('project', directory ?? null);
    else dependencies.publishCatalogChanged('global', null);
  };

  return {
    handles: (method) => GOVERNANCE_METHODS.has(method),
    handleRequest: async (method, params) => {
      switch (method) {
        case 'project.trustSummary': {
          const input = parse(schemas.trustSummary, params);
          return wire(dependencies.trust.summary(input.directory));
        }
        case 'project.setPiResourceTrust': {
          const input = parse(schemas.setPiResourceTrust, params);
          const summary = dependencies.trust.setPiResourceTrust(input.directory, input.trust);
          await dependencies.reloadDirectory?.(summary.directory);
          dependencies.publishMcpStatus?.(summary.directory);
          dependencies.publishCatalogChanged('project', summary.directory);
          return wire(summary);
        }
        case 'project.setAliasSkillTrust': {
          const input = parse(schemas.setAliasSkillTrust, params);
          const summary = dependencies.trust.setAliasSkillTrust(input.directory, input.trusted);
          await dependencies.reloadDirectory?.(summary.directory);
          return wire(summary);
        }
        case 'project.acknowledgeAliasSkills': {
          const input = parse(schemas.acknowledgeAliasSkills, params);
          const summary = dependencies.trust.acknowledgeAliasSkills(input.directory, input.names);
          await dependencies.reloadDirectory?.(summary.directory);
          return wire(summary);
        }
        case 'project.deferTrustReview': {
          const input = parse(schemas.deferTrustReview, params);
          return wire(dependencies.trust.deferTrustReview(input.directory));
        }
        case 'skills.list': {
          const input = parse(schemas.skillsList, params);
          if (input.directory === undefined) {
            const empty: WireSkillEntry[] = [];
            return wire({ skills: empty });
          }
          const snapshot = await dependencies.catalog.skills.listManaged(input.directory);
          const skills: WireSkillEntry[] = snapshot.skills
            .filter((entry) => entry.effective)
            .map((entry) => ({
              name: entry.name,
              description: entry.description,
              path: entry.path,
              scope: entry.scope,
              disableModelInvocation: entry.disableModelInvocation,
            }));
          return wire({ skills });
        }
        case 'skills.listManaged': {
          const input = parse(schemas.skillsListManaged, params);
          return wire(await dependencies.catalog.skills.listManaged(input.directory));
        }
        case 'skills.setEnabled': {
          const input = parse(schemas.skillsSetEnabled, params);
          const snapshot = await dependencies.catalog.skills.setEnabled(input);
          const target = input.scope === 'global'
            ? { scope: 'global' as const, directory: null }
            : { scope: 'project' as const, directory: snapshot.directory };
          const refresh = await refreshAndPublish(target.scope, target.directory);
          return wire({ ...snapshot, refresh });
        }
        case 'skills.read': {
          const input = parse(schemas.skillsRead, params);
          return wire(await dependencies.catalog.skills.read(input));
        }
        case 'skills.save': {
          const input = parse(schemas.skillsSave, params);
          const result = await dependencies.catalog.skills.save(input);
          const scope = input.mode === 'create'
            ? input.scope
            : result.snapshot.skills.find((entry) => entry.id === input.id)?.scope;
          const target = scope === 'user' || scope === 'builtin' || scope === undefined
            ? { scope: 'global' as const, directory: null }
            : { scope: 'project' as const, directory: result.snapshot.directory };
          const refresh = await refreshAndPublish(target.scope, target.directory);
          return wire({ ...result, refresh });
        }
        case 'skills.remove': {
          const input = parse(schemas.skillsRemove, params);
          const result = await dependencies.catalog.skills.remove(input);
          const target = input.id.startsWith('project')
            ? { scope: 'project' as const, directory: result.snapshot.directory }
            : { scope: 'global' as const, directory: null };
          const refresh = await refreshAndPublish(target.scope, target.directory);
          return wire({ ...result, refresh });
        }
        case 'agents.list': {
          const input = parse(schemas.agentsList, params);
          return wire(await dependencies.catalog.agents.load(input.directory));
        }
        case 'agents.save': {
          const parsed = parse(schemas.agentsSave, params);
          const input: SaveAgentDefinitionInput = { scope: parsed.scope, definition: toAgentDefinitionFields(parsed.definition) };
          if (parsed.directory !== undefined) input.directory = parsed.directory;
          if (parsed.sourceName !== undefined) input.sourceName = parsed.sourceName;
          if (parsed.expectedVersion !== undefined) input.expectedVersion = parsed.expectedVersion;
          const definition = await dependencies.catalog.agents.save(input);
          const snapshot = await dependencies.catalog.agents.load(input.directory);
          if (input.scope === 'project') dependencies.publishCatalogChanged('project', snapshot.directory);
          else dependencies.publishCatalogChanged('global', null);
          return wire({ definition, snapshot });
        }
        case 'agents.remove': {
          const input = parse(schemas.agentsRemove, params);
          const snapshot = await dependencies.catalog.agents.remove(input);
          if (input.scope === 'project') dependencies.publishCatalogChanged('project', snapshot.directory);
          else dependencies.publishCatalogChanged('global', null);
          return wire({ removed: true as const, snapshot });
        }
        case 'packages.list': {
          const input = parse(schemas.packagesList, params);
          return wire(await dependencies.packages.list(input.directory));
        }
        case 'packages.setEnabled': {
          const input = parse(schemas.packagesSetEnabled, params);
          const result = await dependencies.packages.setEnabled(input.source, input.enabled, input.directory);
          dependencies.publishCatalogChanged('global', null);
          return wire(result);
        }
        case 'packages.setResourceEnabled': {
          const input = parse(schemas.packagesSetResourceEnabled, params);
          const result = await dependencies.packages.setResourceEnabled(input.id, input.scope, input.directory, input.enabled);
          const selfPublishing = input.id === SUBAGENTS_PLUGIN_ID || input.id === SUBSESSIONS_PLUGIN_ID;
          if (!selfPublishing) publishPackageChange(input.scope, input.directory);
          return wire(result);
        }
        case 'packages.checkUpdates': {
          const input = parse(schemas.packagesCheckUpdates, params);
          return wire(await dependencies.packages.checkUpdates(input.directory, input.force));
        }
        case 'packages.install': {
          const input = parse(schemas.packagesInstall, params);
          const result = await dependencies.packages.install(input.scope, input.directory, input.source);
          publishPackageChange(input.scope, input.directory);
          return wire(result);
        }
        case 'packages.remove': {
          const input = parse(schemas.packagesRemove, params);
          const result = await dependencies.packages.remove(input.scope, input.directory, input.source);
          publishPackageChange(input.scope, input.directory);
          return wire(result);
        }
        case 'packages.update': {
          const input = parse(schemas.packagesUpdate, params);
          const result = await dependencies.packages.update(input.scope, input.directory, input.source);
          publishPackageChange(input.scope, input.directory);
          return wire(result);
        }
        case 'session.getTree': {
          const input = parse(schemas.getTree, params);
          return wire(await dependencies.tree.getTree(input.sessionId, input.directory));
        }
        case 'session.navigateTree': {
          const input = parse(schemas.navigateTree, params);
          const navigate: NavigateOptions = {};
          if (input.summarize !== undefined) navigate.summarize = input.summarize;
          if (input.customInstructions !== undefined) navigate.customInstructions = input.customInstructions;
          if (input.expectedLeafId !== undefined) navigate.expectedLeafId = input.expectedLeafId;
          return wire(await dependencies.tree.navigateTree(input.sessionId, input.targetId, navigate));
        }
        case 'session.fork': {
          const input = parse(schemas.fork, params);
          const forkOptions: SessionForkOptions = {};
          if (input.directory !== undefined) forkOptions.directory = input.directory;
          if (input.title !== undefined) forkOptions.title = input.title;
          return wire(await dependencies.tree.fork(input.sessionId, input.entryId, forkOptions));
        }
        case 'session.getCommands': {
          const input = parse(schemas.getCommands, params);
          return wire(await dependencies.tree.getCommands(input.directory, input.sessionId));
        }
        default:
          throw new PiHostError('UNKNOWN_METHOD', `Unknown governance method: ${String(method)}`);
      }
    },
  };
}

export type { PackagesCatalogResult, ProjectTrustSummary };
