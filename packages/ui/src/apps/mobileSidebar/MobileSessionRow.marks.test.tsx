import { afterEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import type { SessionSidebarRow } from '@/components/session/sidebar/sessionSidebarRowModel';
import type { SessionGroup, SessionNode } from '@/components/session/sidebar/types';
import { clearChatDraft, createChatDraftIdentity, writeChatDraft } from '@/lib/chatDraftPersistence';
import { I18nProvider } from '@/lib/i18n';
import type { Session } from '@/lib/pi/model';
import { getRuntimeKey } from '@/lib/runtime-switch';
import type { WorktreeMetadata } from '@/types/worktree';
import { MobileSessionRow } from './MobileSessionRow';
import { MobileWorktreeRow } from './MobileWorkRows';
import { MOBILE_TREE_GEOMETRY } from './mobileSidebarGeometry';
import { MobileSidebarActionsProvider, useMobileSidebarRowsStore } from './mobileSidebarState';

const dom = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
  window: dom,
  document: dom.document,
  navigator: dom.navigator,
  localStorage: dom.localStorage,
  Node: dom.Node,
  Element: dom.Element,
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

const leadSession: Session = {
  id: 's-lead-wt',
  projectID: 'proj-1',
  directory: worktree.path,
  title: 'Lead worktree task',
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
  metadata: { pialo: { lead: { active: true, at: 1 } } },
};

const leadNode: SessionNode = { session: leadSession, children: [], worktree };

const actions = {
  close: () => {},
  openProjectEdit: () => {},
  openNewWorktree: () => {},
  requestWorktreeDelete: () => {},
  openId: 1,
};

const sessionRow = (detailed: boolean): Extract<SessionSidebarRow, { kind: 'session' }> => ({
  key: 'proj:s-lead-wt',
  estimateSize: detailed ? 52 : 36,
  kind: 'session',
  node: leadNode,
  depth: 0,
  ownsWork: true,
  projectId: 'proj-1',
  ownerProjectId: 'proj-1',
  groupDirectory: worktree.path,
  ownerKey: worktree.path,
  selectionScopeKey: worktree.path,
  archived: false,
  renderContext: 'project',
  secondaryMeta: { branchLabel: worktree.branch },
  detailed,
});

const worktreeGroup: SessionGroup = {
  id: 'worktree:wt-feature',
  label: 'Feature task',
  branch: worktree.branch,
  description: null,
  isMain: false,
  worktree: { ...worktree, title: 'Feature task' },
  directory: worktree.path,
  sessions: [leadNode],
};

const worktreeRow: Extract<SessionSidebarRow, { kind: 'group-header' }> = {
  key: 'wt:wt-feature',
  estimateSize: 36,
  kind: 'group-header',
  group: worktreeGroup,
  groupKey: 'wt-key',
  projectId: 'proj-1',
  collapsed: true,
  empty: false,
  allSessions: [leadSession],
  depth: 0,
  mixed: false,
  detailed: false,
};

describe('mobile sidebar leading marks', () => {
  const roots: Array<ReturnType<typeof createRoot>> = [];

  afterEach(async () => {
    while (roots.length > 0) {
      const root = roots.pop();
      if (root) await act(async () => root.unmount());
    }
    const identity = createChatDraftIdentity(getRuntimeKey(), worktree.path, leadSession.id);
    if (identity) clearChatDraft(identity);
    useMobileSidebarRowsStore.getState().reset();
    document.body.innerHTML = '';
  });

  for (const detailed of [false, true]) {
    test(`orders Lead, worktree, unsent input, then title with 12px marks (detailed=${String(detailed)})`, async () => {
      const identity = createChatDraftIdentity(getRuntimeKey(), worktree.path, leadSession.id);
      writeChatDraft(identity, 'draft message', []);

      const host = document.createElement('div');
      document.body.appendChild(host);
      const root = createRoot(host);
      roots.push(root);

      await act(async () => {
        root.render(
          <I18nProvider>
          <MobileSidebarActionsProvider value={actions}>
            <MobileSessionRow row={sessionRow(detailed)} geometry={MOBILE_TREE_GEOMETRY} toggleParent={() => {}} />
          </MobileSidebarActionsProvider>
          </I18nProvider>,
        );
      });

      const leadMark = host.querySelector('[aria-label="This session is your Lead"]');
      const worktreeMark = host.querySelector('[aria-label="feature/icons"]');
      const unsentMark = host.querySelector('[aria-label="Unsent input"]');
      const title = Array.from(host.querySelectorAll('span')).find((el) => el.textContent === 'Lead worktree task');

      expect(leadMark).not.toBeNull();
      expect(leadMark?.getAttribute('class')).toContain('size-3.5');
      expect(leadMark?.querySelector('svg')?.getAttribute('class')).toContain('size-3');

      expect(worktreeMark).not.toBeNull();
      expect(worktreeMark?.getAttribute('class')).toContain('size-3');
      expect(worktreeMark?.parentElement?.getAttribute('class')).toContain('size-3.5');

      expect(unsentMark).not.toBeNull();
      expect(title ?? null).not.toBeNull();

      if (leadMark && worktreeMark && unsentMark && title) {
        expect(leadMark.compareDocumentPosition(worktreeMark) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(worktreeMark.compareDocumentPosition(unsentMark) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(unsentMark.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
    });
  }

  test('keeps a 12px branch mark before the title on an expandable one-line worktree row', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);

    await act(async () => {
      root.render(
        <I18nProvider>
        <MobileSidebarActionsProvider value={actions}>
          <MobileWorktreeRow row={worktreeRow} geometry={MOBILE_TREE_GEOMETRY} onToggle={() => {}} />
        </MobileSidebarActionsProvider>
        </I18nProvider>,
      );
    });

    const branchMark = host.querySelector('[aria-label="Worktree"]');
    const title = Array.from(host.querySelectorAll('span')).find((el) => el.textContent === 'Feature task');
    expect(branchMark).not.toBeNull();
    expect(branchMark?.getAttribute('class')).toContain('size-3');
    expect(branchMark?.parentElement?.getAttribute('class')).toContain('size-3.5');
    expect(title ?? null).not.toBeNull();
    if (branchMark && title) {
      expect(branchMark.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });
});
