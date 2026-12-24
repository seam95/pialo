import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { SessionContextBreakdown } from '@pialo/contracts';

import { I18nProvider } from '@/lib/i18n';
import { piClient } from '@/lib/pi/client';
import type { Message } from '@/lib/pi/model';
import { usePiCatalogStore } from '@/stores/piCatalog';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useUIStore } from '@/stores/useUIStore';
import { useProjectCapabilityViewStore } from '@/components/sections/projects/projectSettingsTabs';
import { SyncProvider } from '@/sync/sync-context';
import { getSyncChildStores } from '@/sync/sync-refs';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { WorkStatusSkillsSection } from './WorkStatusSkillsSection';

const DIRECTORY = '/repo/app';
const SESSION_ID = 'ses_skills_test';

const GLOBAL_NAMES = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'Element',
  'Node',
  'SVGElement',
  'Event',
  'KeyboardEvent',
  'MouseEvent',
  'ResizeObserver',
  'MutationObserver',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

describe('WorkStatusSkillsSection', () => {
  let dom: Window;
  let host: HTMLDivElement;
  let root: Root;
  const descriptors = new Map<string, PropertyDescriptor | undefined>();
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    dom = new Window({ url: 'http://localhost/' });
    descriptors.clear();
    const values = {
      window: dom,
      document: dom.document,
      navigator: dom.navigator,
      HTMLElement: dom.HTMLElement,
      Element: dom.Element,
      Node: dom.Node,
      SVGElement: dom.SVGElement,
      Event: dom.Event,
      KeyboardEvent: dom.KeyboardEvent,
      MouseEvent: dom.MouseEvent,
      ResizeObserver: dom.ResizeObserver,
      MutationObserver: dom.MutationObserver,
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const name of GLOBAL_NAMES) {
      descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: values[name] });
    }
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    useUIStore.setState({ workStatusExpandedSections: {} });
    useProjectsStore.setState({ projects: [{ id: 'proj-1', path: DIRECTORY, label: 'App' }] });
    useSessionUIStore.setState({ availableWorktreesByProject: new Map() });
    usePiCatalogStore.setState({
      directories: new Map([
        [DIRECTORY, {
          commands: [],
          skills: [
            { name: 'theme-system', path: `${DIRECTORY}/.agents/skills/theme-system/SKILL.md`, description: 'Theme rules', scope: 'project' },
          ],
          loaded: true,
          error: null,
        }],
      ]),
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    for (const spy of spies.splice(0)) spy.mockRestore();
    useUIStore.setState({ workStatusExpandedSections: {} });
    useProjectCapabilityViewStore.setState({ view: 'skills' });
    usePiCatalogStore.setState({ directories: new Map() });
    useProjectsStore.setState({ projects: [] });
    await dom.happyDOM.abort();
    dom.close();
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    descriptors.clear();
  });

  test('shows loaded and injected counts side by side, expands flat rows without subheadings, and navigates to settings', async () => {
    const messages: Message[] = [
      { id: 'u1', sessionID: SESSION_ID, role: 'user', time: { created: 1 } },
      { id: 'a1', sessionID: SESSION_ID, role: 'assistant', agent: 'build', providerID: 'p', modelID: 'm', time: { created: 2, completed: 3 } },
    ];
    const parts = {
      u1: [{ id: 'p1', sessionID: SESSION_ID, messageID: 'u1', type: 'text' as const, text: '<skill name="review" location="/repo/app/.agents/skills/review/SKILL.md">\nReview it.\n</skill>\n\nGo' }],
      a1: [{
        id: 'p2',
        sessionID: SESSION_ID,
        messageID: 'a1',
        type: 'tool' as const,
        callID: 'c1',
        tool: 'read',
        state: {
          status: 'completed' as const,
          input: { path: `${DIRECTORY}/.agents/skills/theme-system/SKILL.md` },
          output: '---\nname: theme-system\ndescription: Theme rules\n---\nBody',
          time: { start: 2, end: 3 },
        },
      }],
    };
    const breakdown: SessionContextBreakdown = {
      model: 'm',
      contextWindow: 100_000,
      usedTokens: 10_000,
      compacted: false,
      measured: true,
      categories: [{ id: 'skills', kind: 'used', tokens: 4_100 }],
      memoryFiles: [],
      mcpTools: [],
      mcpInstructions: [],
      skills: [
        { name: 'theme-system', path: `${DIRECTORY}/.agents/skills/theme-system/SKILL.md`, scope: 'project', tokens: 1_500 },
        { name: 'user-skill-1', path: '/home/.agents/skills/user-skill-1/SKILL.md', scope: 'user', tokens: 1_000 },
        { name: 'user-skill-2', path: '/home/.agents/skills/user-skill-2/SKILL.md', scope: 'user', tokens: 1_000 },
        { name: 'builtin-skill', path: '/app/built-in/SKILL.md', scope: 'builtin', tokens: 600 },
      ],
    };

    spies.push(
      spyOn(piClient, 'getSessionContextBreakdown').mockResolvedValue(breakdown),
    );
    const openSettingsAt = spyOn(useUIStore.getState(), 'openSettingsAt');
    spies.push(openSettingsAt);

    await act(async () => {
      root.render(
        <I18nProvider>
          <SyncProvider sdk={{}} directory={DIRECTORY}>
            <WorkStatusSkillsSection sessionId={SESSION_ID} directory={DIRECTORY} />
          </SyncProvider>
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const child = getSyncChildStores().ensureChild(DIRECTORY, { bootstrap: false });
    await act(async () => {
      child.setState((state) => ({
        ...state,
        message: { ...state.message, [SESSION_ID]: messages },
        part: { ...state.part, ...parts },
      }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(host.textContent).toContain('Skills');
    expect(host.textContent).toContain('2 used');
    expect(host.textContent).toContain('4 injected');
    expect(host.textContent).not.toContain('theme-system');

    const toggle = host.querySelector<HTMLButtonElement>('button[aria-expanded]');
    if (!toggle) throw new Error('Missing skills toggle');
    await act(async () => {
      toggle.click();
    });

    expect(host.textContent).toContain('review');
    expect(host.textContent).toContain('Command');
    expect(host.textContent).toContain('theme-system');
    expect(host.textContent).toContain('Read');
    expect(host.textContent).toContain('4.1K tok');
    expect(host.textContent).toContain('Global 2');
    expect(host.textContent).toContain('Project 1');

    const globalBtn = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('Global 2'));
    const projectBtn = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('Project 1'));
    if (!globalBtn || !projectBtn) throw new Error('Missing scope jump buttons');

    await act(async () => globalBtn.click());
    expect(openSettingsAt.mock.calls.at(-1)).toEqual(['skills.installed']);

    await act(async () => projectBtn.click());
    expect(openSettingsAt.mock.calls.at(-1)).toEqual(['projects', 'projects.capability.skills']);
    expect(useProjectCapabilityViewStore.getState().view).toBe('skills');
  });

  test('renders nothing when no skills are loaded or injected', async () => {
    spies.push(
      spyOn(piClient, 'getSessionContextBreakdown').mockResolvedValue({
        model: 'm',
        contextWindow: 100_000,
        usedTokens: 0,
        compacted: false,
        measured: true,
        categories: [],
        memoryFiles: [],
        mcpTools: [],
        mcpInstructions: [],
        skills: [],
      }),
    );

    await act(async () => {
      root.render(
        <I18nProvider>
          <SyncProvider sdk={{}} directory={DIRECTORY}>
            <WorkStatusSkillsSection sessionId={SESSION_ID} directory={DIRECTORY} />
          </SyncProvider>
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(host.textContent).toBe('');
  });
});
