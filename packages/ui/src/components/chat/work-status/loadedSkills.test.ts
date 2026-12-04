import { describe, expect, test } from 'bun:test';
import type { AssistantMessage, Message, Part, ToolPart, ToolState } from '@/lib/pi/model';
import {
  resolveSkillReadPath,
  sameLoadedSkills,
  selectLoadedSkills,
} from './loadedSkills';

const sessionID = 'ses_1';

const assistant = (id: string): AssistantMessage => ({
  id, sessionID, role: 'assistant', time: { created: 1 }, agent: 'build', providerID: 'p', modelID: 'm',
});

const skillCall = (messageID: string, callID: string, state: ToolState): ToolPart => ({
  id: `${messageID}:${callID}`, sessionID, messageID, type: 'tool', callID, tool: 'skill', state,
});

const completed = (id: string, metadata: Record<string, string>): ToolState => ({
  status: 'completed', input: { id }, output: '<skill_content/>', metadata, time: { start: 1, end: 2 },
});

describe('selectLoadedSkills', () => {
  test('lists each skill once, where it first loaded, from every way a skill loads', () => {
    const messages: Message[] = [
      { id: 'u1', sessionID, role: 'user', time: { created: 1 }, skills: [{ id: 'attached', name: 'attached' }] },
      assistant('a1'),
      { id: 's1', sessionID, role: 'skill', time: { created: 3 }, skill: 'activated', name: 'Activated', text: '' },
      assistant('a2'),
    ];
    const parts = {
      a1: [
        skillCall('a1', 'c1', completed('demo', { name: 'demo', directory: '/p/.agents/skills/demo' })),
        skillCall('a1', 'c2', completed('attached', { name: 'attached', directory: '/p/.agents/skills/attached' })),
      ],
      a2: [skillCall('a2', 'c3', completed('demo', { name: 'demo', directory: '/p/.agents/skills/demo' }))],
    } satisfies Record<string, Part[]>;

    const loaded = selectLoadedSkills(messages, parts);
    expect(loaded.map((skill) => skill.id)).toEqual(['attached', 'demo', 'activated']);
    expect(loaded[2]).toEqual({ id: 'activated', name: 'Activated', path: undefined, description: undefined, source: 'command' });
  });

  test('a skill attached first still opens from the folder a later call reported', () => {
    const messages: Message[] = [
      { id: 'u1', sessionID, role: 'user', time: { created: 1 }, skills: [{ id: 'attached', name: 'attached' }] },
      assistant('a1'),
    ];
    const parts = {
      a1: [skillCall('a1', 'c1', completed('attached', { name: 'attached', directory: '/p/.agents/skills/attached' }))],
    } satisfies Record<string, Part[]>;
    const [attached] = selectLoadedSkills(messages, parts);
    expect(attached).toMatchObject({ id: 'attached', directory: '/p/.agents/skills/attached' });
  });

  test('a call that has not completed loaded nothing', () => {
    const parts = {
      a1: [
        skillCall('a1', 'pending', { status: 'pending', input: { id: 'pending' }, raw: '' }),
        skillCall('a1', 'running', { status: 'running', input: { id: 'running' }, time: { start: 1 } }),
        skillCall('a1', 'failed', { status: 'error', input: { id: 'failed' }, error: 'Skill not found', time: { start: 1, end: 2 } }),
      ],
    } satisfies Record<string, Part[]>;
    expect(selectLoadedSkills([assistant('a1')], parts)).toEqual([]);
    expect(selectLoadedSkills([], {})).toEqual([]);
  });

  test('recognizes Pi skill expansions and successful reads of catalog skill files', () => {
    const messages: Message[] = [{ id: 'u1', sessionID, role: 'user', time: { created: 1 } }, assistant('a1')];
    const parts = {
      u1: [{ id: 'text', sessionID, messageID: 'u1', type: 'text', text: '<skill name="plan" location="/p/plan/SKILL.md">\nPlan the change.\n</skill>\n\nGo ahead' }],
      a1: [
        { ...skillCall('a1', 'read', completed('review', {})), tool: 'read', state: { ...completed('review', {}), input: { path: './review/SKILL.md' } } },
        { ...skillCall('a1', 'other', completed('other', {})), tool: 'read', state: { ...completed('other', {}), input: { path: '/elsewhere/review/SKILL.md' } } },
      ],
    } satisfies Record<string, Part[]>;
    const catalog = [{ name: 'plan', path: '/p/plan/SKILL.md', description: 'Plan work' }, { name: 'review', path: '/p/review/SKILL.md' }];
    const loaded = selectLoadedSkills(messages, parts, catalog, '/p');
    expect(loaded.map((skill) => skill.name)).toEqual(['plan', 'review']);
    expect(loaded[0]).toMatchObject({ path: '/p/plan/SKILL.md', description: 'Plan work', source: 'command' });
    expect(loaded[1]).toMatchObject({ path: '/p/review/SKILL.md', source: 'read' });
  });

  test('recognizes Pi skill blocks and Read File skill paths outside catalog while rejecting non-skills paths', () => {
    const messages: Message[] = [{ id: 'u1', sessionID, role: 'user', time: { created: 1 } }, assistant('a1')];
    const parts = {
      u1: [{
        id: 'text',
        sessionID,
        messageID: 'u1',
        type: 'text',
        text: '<skill name="outside-cmd" location="/ext/.agents/skills/outside-cmd/SKILL.md">\nRun it.\n</skill>\n\nNow',
      }],
      a1: [
        {
          ...skillCall('a1', 'r1', {
            status: 'completed',
            input: { file_path: '.agents/skills/../skills/pialo-change-discipline/SKILL.md' },
            output: '1: ---\n2: name: pialo-change-discipline\n3: description: "Change rules"\n4: ---\n5: body',
            time: { start: 1, end: 2 },
          }),
          tool: 'Read',
        },
        {
          ...skillCall('a1', 'r2', {
            status: 'completed',
            input: { filePath: '~/.claude/skills/custom-audit/SKILL.md' },
            output: '# Custom audit',
            time: { start: 3, end: 4 },
          }),
          tool: 'read',
        },
        {
          ...skillCall('a1', 'r3', {
            status: 'completed',
            input: { path: '/elsewhere/review/SKILL.md' },
            output: 'not a skills directory',
            time: { start: 5, end: 6 },
          }),
          tool: 'read',
        },
      ],
    } satisfies Record<string, Part[]>;

    const loaded = selectLoadedSkills(messages, parts, [], '/repo');
    expect(loaded).toEqual([
      {
        id: 'outside-cmd',
        name: 'outside-cmd',
        path: '/ext/.agents/skills/outside-cmd/SKILL.md',
        description: undefined,
        source: 'command',
      },
      {
        id: 'pialo-change-discipline',
        name: 'pialo-change-discipline',
        path: '/repo/.agents/skills/pialo-change-discipline/SKILL.md',
        description: 'Change rules',
        source: 'read',
      },
      {
        id: 'custom-audit',
        name: 'custom-audit',
        path: '~/.claude/skills/custom-audit/SKILL.md',
        description: undefined,
        source: 'read',
      },
    ]);
  });

  test('ignores nested frontmatter keys and YAML block scalars, and does not match ~/ reads against project catalog entries', () => {
    const messages: Message[] = [assistant('a1')];
    const parts = {
      a1: [
        {
          ...skillCall('a1', 'r1', {
            status: 'completed',
            input: { path: '~/.agents/skills/review/SKILL.md' },
            output: '---\nname: review\ndescription: |-\n  Multiline text\nmetadata:\n  name: nested-name\n  description: nested-desc\n---\n',
            time: { start: 1, end: 2 },
          }),
          tool: 'read',
        },
        {
          ...skillCall('a1', 'r2', {
            status: 'completed',
            input: { path: '/tmp/skills/block-desc/SKILL.md' },
            output: '---\nname: block-desc\ndescription: >-\n  Folded text\n---\n',
            time: { start: 3, end: 4 },
          }),
          tool: 'read',
        },
      ],
    } satisfies Record<string, Part[]>;
    const catalog = [
      { name: 'review', path: '/repo/.agents/skills/review/SKILL.md', description: 'Project review', scope: 'project' },
    ];
    const loaded = selectLoadedSkills(messages, parts, catalog, '/repo');
    expect(loaded).toEqual([
      {
        id: 'review',
        name: 'review',
        path: '~/.agents/skills/review/SKILL.md',
        description: undefined,
        source: 'read',
      },
      {
        id: 'block-desc',
        name: 'block-desc',
        path: '/tmp/skills/block-desc/SKILL.md',
        description: undefined,
        source: 'read',
      },
    ]);
  });
});

describe('resolveSkillReadPath and sameLoadedSkills', () => {
  test('collapses dot segments across absolute, tilde, and project-relative paths', () => {
    expect(resolveSkillReadPath('./.agents/skills/../skills/demo/SKILL.md', '/repo/work/')).toBe('/repo/work/.agents/skills/demo/SKILL.md');
    expect(resolveSkillReadPath('../shared/skills/demo/SKILL.md', '/repo/sub')).toBe('/repo/shared/skills/demo/SKILL.md');
    expect(resolveSkillReadPath('~/.agents/skills/./demo/SKILL.md', '/repo')).toBe('~/.agents/skills/demo/SKILL.md');
  });

  test('compares all fields in sameLoadedSkills', () => {
    const base = [{ id: 'a', name: 'a', path: '/p/a/SKILL.md', description: 'desc', source: 'read' as const }];
    expect(sameLoadedSkills(base, [{ ...base[0] }])).toBe(true);
    expect(sameLoadedSkills(base, [{ ...base[0], source: 'command' }])).toBe(false);
    expect(sameLoadedSkills(base, [{ ...base[0], description: 'other' }])).toBe(false);
  });
});
