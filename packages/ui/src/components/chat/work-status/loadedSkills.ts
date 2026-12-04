import { z } from 'zod';
import type { Message, Part } from '@/lib/pi/model';
import { isSkillTool, normalizeToolName, toolInputPath, PIALO_TOOLS } from '@/lib/pi/tools';
import { normalizePath } from '@/lib/pathNormalization';

type LoadedSkillSource = 'command' | 'read' | 'tool' | 'attached';

export type LoadedSkill = {
  id: string;
  name: string;
  path?: string;
  directory?: string;
  description?: string;
  source?: LoadedSkillSource;
};

type CatalogSkillInfo = {
  name: string;
  path: string;
  description?: string;
  scope?: string;
};

type RawPartSkill =
  | { kind: 'pi-block'; name: string; location: string }
  | { kind: 'read'; path: string; frontmatterName?: string; frontmatterDescription?: string }
  | { kind: 'tool'; id: string; name: string; directory?: string };

const optionalText = z.string().trim().min(1).optional().catch(undefined);
const skillCallInput = z.object({ id: optionalText }).catch({});
const skillCallMetadata = z.object({ name: optionalText, directory: optionalText }).catch({});
const piSkillBlock = /^<skill name="([^"\n]+)" location="([^"\n]+)">\n[\s\S]*?\n<\/skill>(?:\n\n|$)/;
const SKILL_PATH_PATTERN = /(?:^|\/)skills\/(?:[^/]+\/)*([^/]+)\/SKILL\.md$/;
const WINDOWS_DRIVE_PREFIX = /^([A-Za-z]:)\/(.*)$/;
const LINE_NUMBER_PREFIX = /^\s*\d+(?::\s?|→|\|)/;
const YAML_BLOCK_SCALAR = /^[|>][+-]?\d*(?:\s.*)?$/;

const rawSkillsByParts = new WeakMap<Part[], RawPartSkill[]>();

const collapseSegments = (segments: readonly string[], keepLeadingDotDot: boolean): string[] => {
  const out: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') {
        out.pop();
      } else if (keepLeadingDotDot) {
        out.push('..');
      }
      continue;
    }
    out.push(segment);
  }
  return out;
};

export const resolveSkillReadPath = (rawPath: string, directory?: string | null): string | null => {
  const normalizedRaw = normalizePath(rawPath);
  if (!normalizedRaw) return null;

  if (normalizedRaw === '~' || normalizedRaw.startsWith('~/')) {
    const rest = normalizedRaw.slice(2);
    const collapsed = collapseSegments(rest.split('/'), false).join('/');
    return collapsed ? `~/${collapsed}` : '~';
  }

  const driveMatch = WINDOWS_DRIVE_PREFIX.exec(normalizedRaw);
  if (driveMatch) {
    const [, drive, rest] = driveMatch;
    return `${drive}/${collapseSegments(rest.split('/'), false).join('/')}`;
  }

  if (normalizedRaw.startsWith('/')) {
    return `/${collapseSegments(normalizedRaw.slice(1).split('/'), false).join('/')}`;
  }

  const normalizedDir = normalizePath(directory);
  if (normalizedDir) {
    const dirDrive = WINDOWS_DRIVE_PREFIX.exec(normalizedDir);
    if (dirDrive) {
      const [, drive, rest] = dirDrive;
      const combined = [...rest.split('/'), ...normalizedRaw.split('/')];
      return `${drive}/${collapseSegments(combined, false).join('/')}`;
    }
    if (normalizedDir.startsWith('/')) {
      const combined = [...normalizedDir.slice(1).split('/'), ...normalizedRaw.split('/')];
      return `/${collapseSegments(combined, false).join('/')}`;
    }
    const combined = [...normalizedDir.split('/'), ...normalizedRaw.split('/')];
    return collapseSegments(combined, true).join('/');
  }

  return collapseSegments(normalizedRaw.split('/'), true).join('/');
};

const stripQuotes = (value: string): string => {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
    || (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
};

type SkillFrontmatter = {
  name?: string;
  description?: string;
};

const extractSkillFrontmatter = (output: string | undefined): SkillFrontmatter => {
  if (!output) return {};
  const lines = output.split(/\r?\n/, 40).map((line) => line.replace(LINE_NUMBER_PREFIX, ''));
  let index = 0;
  while (index < lines.length && lines[index]?.trim() === '') index += 1;
  if (lines[index]?.trim() !== '---') return {};
  index += 1;
  let name: string | undefined;
  let description: string | undefined;
  for (; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const trimmed = line.trim();
    if (trimmed === '---') break;
    if (/^\s/.test(line)) continue;
    if (trimmed.startsWith('name:')) {
      const raw = trimmed.slice('name:'.length).trim();
      if (!YAML_BLOCK_SCALAR.test(raw)) {
        const parsed = stripQuotes(raw);
        if (parsed) name = parsed;
      }
    } else if (trimmed.startsWith('description:')) {
      const raw = trimmed.slice('description:'.length).trim();
      if (!YAML_BLOCK_SCALAR.test(raw)) {
        const parsed = stripQuotes(raw);
        if (parsed) description = parsed;
      }
    }
  }
  return { name, description };
};

const extractRawPartsSkills = (partList: Part[]): RawPartSkill[] => {
  const cached = rawSkillsByParts.get(partList);
  if (cached) return cached;

  const extracted: RawPartSkill[] = [];
  for (const part of partList) {
    if (part.type === 'text') {
      const match = piSkillBlock.exec(part.text);
      if (match) {
        extracted.push({ kind: 'pi-block', name: match[1], location: match[2] });
      }
      continue;
    }
    if (part.type !== 'tool' || part.state.status !== 'completed') continue;
    if (normalizeToolName(part.tool) === PIALO_TOOLS.read) {
      const path = toolInputPath(part.state.input);
      if (!path) continue;
      const frontmatter = extractSkillFrontmatter(part.state.output);
      extracted.push({
        kind: 'read',
        path,
        frontmatterName: frontmatter.name,
        frontmatterDescription: frontmatter.description,
      });
      continue;
    }
    if (!isSkillTool(part.tool)) continue;
    const { id } = skillCallInput.parse(part.state.input);
    if (!id) continue;
    const { name, directory } = skillCallMetadata.parse(part.state.metadata ?? {});
    extracted.push({ kind: 'tool', id, name: name ?? id, directory });
  }
  rawSkillsByParts.set(partList, extracted);
  return extracted;
};

export const selectLoadedSkills = (
  messages: readonly Message[],
  parts: Record<string, Part[] | undefined>,
  catalog: readonly CatalogSkillInfo[] = [],
  directory?: string | null,
): LoadedSkill[] => {
  const loaded = new Map<string, LoadedSkill>();
  const skillsByPath = new Map<string, CatalogSkillInfo>();
  const skillsByName = new Map<string, CatalogSkillInfo>();
  for (const skill of catalog) {
    const normalized = normalizePath(skill.path);
    if (normalized) skillsByPath.set(normalized, skill);
    if (!skillsByName.has(skill.name)) skillsByName.set(skill.name, skill);
  }

  const normalizedDir = normalizePath(directory);

  const findCatalogByPath = (resolvedPath: string): CatalogSkillInfo | undefined => {
    const direct = skillsByPath.get(resolvedPath);
    if (direct) return direct;
    if (resolvedPath.startsWith('~/')) {
      const suffix = resolvedPath.slice(1);
      for (const [catalogPath, entry] of skillsByPath) {
        if (entry.scope && entry.scope !== 'user') continue;
        if (normalizedDir && catalogPath.startsWith(`${normalizedDir}/`)) continue;
        if (catalogPath.endsWith(suffix)) return entry;
      }
    }
    return undefined;
  };

  const add = (skill: LoadedSkill) => {
    const first = loaded.get(skill.id);
    if (!first) {
      loaded.set(skill.id, skill);
      return;
    }
    loaded.set(skill.id, {
      id: skill.id,
      name: first.name === first.id ? skill.name : first.name,
      path: first.path ?? skill.path,
      directory: first.directory ?? skill.directory,
      description: first.description ?? skill.description,
      source: first.source ?? skill.source,
    });
  };

  for (const message of messages) {
    if (message.role === 'user') {
      message.skills?.forEach((skill) => {
        const entry = skillsByName.get(skill.name);
        add({
          id: skill.id,
          name: skill.name,
          path: entry?.path,
          description: entry?.description,
          source: 'command',
        });
      });
      const partList = parts[message.id];
      if (!partList) continue;
      for (const raw of extractRawPartsSkills(partList)) {
        if (raw.kind !== 'pi-block') continue;
        const resolved = resolveSkillReadPath(raw.location, directory) ?? raw.location;
        const entry = findCatalogByPath(resolved) ?? skillsByName.get(raw.name);
        add({
          id: raw.name,
          name: raw.name,
          path: entry?.path ?? resolved,
          description: entry?.description,
          source: 'command',
        });
      }
    } else if (message.role === 'skill') {
      const entry = skillsByName.get(message.name);
      add({
        id: message.skill,
        name: message.name,
        path: entry?.path,
        description: entry?.description,
        source: 'command',
      });
    } else if (message.role === 'assistant') {
      const partList = parts[message.id];
      if (!partList) continue;
      for (const raw of extractRawPartsSkills(partList)) {
        if (raw.kind === 'read') {
          const resolved = resolveSkillReadPath(raw.path, directory);
          if (!resolved) continue;
          const entry = findCatalogByPath(resolved);
          if (entry) {
            add({
              id: entry.name,
              name: entry.name,
              path: entry.path,
              description: entry.description ?? raw.frontmatterDescription,
              source: 'read',
            });
            continue;
          }
          const pathMatch = SKILL_PATH_PATTERN.exec(resolved);
          if (pathMatch) {
            const name = raw.frontmatterName ?? pathMatch[1];
            add({
              id: name,
              name,
              path: resolved,
              description: raw.frontmatterDescription,
              source: 'read',
            });
          }
        } else if (raw.kind === 'tool') {
          const entry = skillsByName.get(raw.name) ?? skillsByName.get(raw.id);
          add({
            id: raw.id,
            name: raw.name,
            path: entry?.path,
            directory: raw.directory,
            description: entry?.description,
            source: 'tool',
          });
        }
      }
    }
  }
  return [...loaded.values()];
};

export const sameLoadedSkills = (left: readonly LoadedSkill[], right: readonly LoadedSkill[]): boolean => (
  left.length === right.length
  && left.every((skill, index) => (
    skill.id === right[index]?.id
    && skill.name === right[index]?.name
    && skill.path === right[index]?.path
    && skill.directory === right[index]?.directory
    && skill.description === right[index]?.description
    && skill.source === right[index]?.source
  ))
);
