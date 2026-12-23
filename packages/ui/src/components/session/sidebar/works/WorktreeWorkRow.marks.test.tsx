import { afterEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { I18nProvider } from '@/lib/i18n';
import type { Session } from '@/lib/pi/model';
import type { WorktreeMetadata } from '@/types/worktree';
import type { SessionGroup } from '../types';
import { WorktreeWorkRow } from './WorktreeWorkRow';

const dom = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
  window: dom,
  document: dom.document,
  navigator: dom.navigator,
  Node: dom.Node,
  HTMLElement: dom.HTMLElement,
  SVGElement: dom.SVGElement,
  Event: dom.Event,
  CustomEvent: dom.CustomEvent,
  MouseEvent: dom.MouseEvent,
  DOMRect: dom.DOMRect,
  IS_REACT_ACT_ENVIRONMENT: true,
});

const worktree: WorktreeMetadata = {
  name: 'wt-feature',
  path: '/repo/.worktrees/feature',
  projectDirectory: '/repo',
  branch: 'feature/icons',
  label: 'Feature task',
};

const session: Session = {
  id: 's-wt-1',
  projectID: 'proj-1',
  directory: worktree.path,
  title: 'Feature task',
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
};

const group: SessionGroup = {
  id: 'worktree:wt-feature',
  label: 'Feature task',
  branch: worktree.branch,
  description: null,
  isMain: false,
  worktree,
  directory: worktree.path,
  sessions: [{ session, children: [], worktree }],
};

describe('WorktreeWorkRow leading marks', () => {
  const roots: Array<ReturnType<typeof createRoot>> = [];

  afterEach(async () => {
    while (roots.length > 0) {
      const root = roots.pop();
      if (root) await act(async () => root.unmount());
    }
    document.body.innerHTML = '';
  });

  test('keeps the 12px worktree mark visible inside a 14px box with an overlaid toggle on always-show-actions rows', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);
    let toggled = '';

    await act(async () => {
      root.render(
        <I18nProvider>
        <WorktreeWorkRow
          group={group}
          groupKey="wt-key"
          projectId={null}
          depth={0}
          detailed={false}
          mixed={false}
          inPinnedZone={false}
          collapsed
          empty={false}
          alwaysShowActions
          mobileVariant
          onToggle={(key) => { toggled = key; }}
          setSessionSwitcherOpen={() => {}}
        />
        </I18nProvider>,
      );
    });

    const mark = host.querySelector('[aria-label="Worktree"]');
    expect(mark).not.toBeNull();
    expect(mark?.getAttribute('class')).toContain('size-3');
    expect(mark?.parentElement?.getAttribute('class')).toContain('size-3.5');
    expect(mark?.parentElement?.parentElement?.getAttribute('class')).not.toContain('opacity-0');

    const toggle = host.querySelector('[aria-expanded="false"]');
    expect(toggle).not.toBeNull();
    expect(toggle?.getAttribute('class')).toContain('absolute inset-0');
    expect(toggle?.getAttribute('class')).toContain('opacity-0');

    await act(async () => {
      toggle?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(toggled).toBe('wt-key');
  });

  test('sizes the worktree mark at 12px inside a 14px box on hover-reveal rows', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);

    await act(async () => {
      root.render(
        <I18nProvider>
        <WorktreeWorkRow
          group={group}
          groupKey="wt-key"
          projectId={null}
          depth={0}
          detailed={false}
          mixed={false}
          inPinnedZone={false}
          collapsed
          empty={false}
          alwaysShowActions={false}
          mobileVariant={false}
          onToggle={() => {}}
          setSessionSwitcherOpen={() => {}}
        />
        </I18nProvider>,
      );
    });

    const mark = host.querySelector('[aria-label="Worktree"]');
    expect(mark).not.toBeNull();
    expect(mark?.getAttribute('class')).toContain('size-3');
    expect(mark?.parentElement?.getAttribute('class')).toContain('size-3.5');
  });
});
