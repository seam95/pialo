import React, { act } from 'react';
import { Window } from 'happy-dom';
import { describe, expect, test } from 'bun:test';

import type { DraftTargetProject } from '../state/useDraftTarget';

const project: DraftTargetProject = { id: 'p1', path: '/repo', label: 'repo', kind: 'project' };
const chatTarget: DraftTargetProject = { id: 'pialo:chats', path: '', label: 'Standalone chat', kind: 'chat' };

let domReady = false;
const ensureDom = () => {
    if (domReady) {
        document.body.innerHTML = '';
        return;
    }
    const win = new Window({ url: 'http://localhost' });
    const values = {
        window: win,
        document: win.document, Event: win.Event, CustomEvent: win.CustomEvent,
        MouseEvent: win.MouseEvent, PointerEvent: win.PointerEvent, KeyboardEvent: win.KeyboardEvent,
        HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement, Element: win.Element, Node: win.Node,
        navigator: win.navigator,
        localStorage: win.localStorage,
        ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
        MutationObserver: win.MutationObserver,
        getComputedStyle: win.getComputedStyle.bind(win),
        requestAnimationFrame: win.requestAnimationFrame.bind(win),
        cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
        IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, value });
    domReady = true;
};

const loadDraftTargetSelectors = async () => {
    ensureDom();
    const [selectors, i18n, themes, tooltip, events, reactDom] = await Promise.all([
        import('./DraftTargetSelectors'),
        import('@/lib/i18n'),
        import('@/lib/theme/themes'),
        import('@/components/ui/tooltip'),
        import('@/lib/sessionEvents'),
        import('react-dom/client'),
    ]);
    return {
        ...selectors,
        I18nProvider: i18n.I18nProvider,
        theme: themes.themes[0],
        TooltipProvider: tooltip.TooltipProvider,
        sessionEvents: events.sessionEvents,
        createRoot: reactDom.createRoot,
    };
};

const renderBranchSheet = (onCreateCustomWorktree?: () => void) => renderSheet('branch', onCreateCustomWorktree);

const renderSheet = async (
    openPicker: 'project' | 'branch',
    onCreateCustomWorktree?: () => void,
    options?: { projects?: readonly DraftTargetProject[]; selectedProject?: DraftTargetProject },
) => {
    const { MobileDraftTargetSheets, I18nProvider, theme, createRoot } = await loadDraftTargetSelectors();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const projects = options?.projects ?? [project];
    const selectedProject = options?.selectedProject ?? project;
    let pickerChanges = 0;
    let pickerOpen: string | null = openPicker;
    await act(async () => root.render(
        <I18nProvider>
            <MobileDraftTargetSheets
                projects={projects}
                selectedProject={selectedProject}
                selectedDirectory={selectedProject.kind === 'chat' ? null : '/repo'}
                selectedBranchLabel={selectedProject.kind === 'chat' ? null : 'main'}
                selectedBranchIsKnown
                hasUncommittedChanges={false}
                projectRootBranchOption={selectedProject.kind === 'chat' ? null : { value: '/repo', label: 'main' }}
                worktreeBranchOptions={[]}
                branchItems={selectedProject.kind === 'chat' ? [] : [{ value: '/repo', label: 'main' }]}
                showBranchSelector={selectedProject.kind !== 'chat'}
                onProjectChange={() => {}}
                onDirectoryChange={() => {}}
                onCreateCustomWorktree={onCreateCustomWorktree}
                theme={theme}
                openPicker={openPicker}
                onOpenPickerChange={(next) => { pickerChanges += 1; pickerOpen = next; }}
            />
        </I18nProvider>,
    ));
    const button = (label: string) => [...document.body.querySelectorAll('button')].find((node) => node.textContent?.trim() === label) ?? null;
    return { root, button, picker: () => ({ changes: pickerChanges, open: pickerOpen }) };
};

describe('draft worktree actions', () => {
    test('offer a quick worktree and the dialog, and the dialog entry closes the sheet', async () => {
        let opened = 0;
        const { root, picker, button } = await renderBranchSheet(() => { opened += 1; });
        expect(button('Quick worktree')).not.toBeNull();
        const custom = button('New worktree…');
        expect(custom).not.toBeNull();
        await act(async () => { custom?.click(); });
        expect(opened).toBe(1);
        expect(picker()).toEqual({ changes: 1, open: null });
        await act(async () => root.unmount());
    });

    test('leave the dialog entry out where the draft cannot open it', async () => {
        const { root, button } = await renderBranchSheet();
        expect(button('Quick worktree')).not.toBeNull();
        expect(button('New worktree…')).toBeNull();
        await act(async () => root.unmount());
    });
});

describe('draft project picker', () => {
    test('ends with Add project…, which closes the sheet and asks for a folder', async () => {
        const { sessionEvents } = await loadDraftTargetSelectors();
        let requested = 0;
        const stop = sessionEvents.onDirectoryRequest(() => { requested += 1; });
        const { root, picker, button } = await renderSheet('project');
        const add = button('Add project…');
        expect(add).not.toBeNull();
        await act(async () => { add?.click(); });
        expect(requested).toBe(1);
        expect(picker()).toEqual({ changes: 1, open: null });
        stop();
        await act(async () => root.unmount());
    });

    test('shows Standalone chat on desktop and mobile triggers when chat is selected', async () => {
        const { DraftTargetSelectors, MobileDraftTargetTriggers, I18nProvider, TooltipProvider, theme, createRoot } = await loadDraftTargetSelectors();
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        await act(async () => root.render(
            <I18nProvider>
                <TooltipProvider>
                    <DraftTargetSelectors
                        projects={[chatTarget, project]}
                        selectedProject={chatTarget}
                        selectedDirectory={null}
                        selectedBranchLabel={null}
                        selectedBranchIsKnown
                        hasUncommittedChanges={false}
                        projectRootBranchOption={null}
                        worktreeBranchOptions={[]}
                        branchItems={[]}
                        showBranchSelector={false}
                        onProjectChange={() => {}}
                        onDirectoryChange={() => {}}
                        theme={theme}
                    />
                    <MobileDraftTargetTriggers
                        selectedProject={chatTarget}
                        selectedBranchLabel={null}
                        showBranchSelector={false}
                        theme={theme}
                        onOpenPicker={() => {}}
                    />
                </TooltipProvider>
            </I18nProvider>,
        ));
        const desktopTrigger = container.querySelector('button[aria-haspopup="dialog"]');
        const mobileTrigger = [...container.querySelectorAll('button')].find((node) => node !== desktopTrigger);
        expect(desktopTrigger?.textContent?.trim()).toBe('Standalone chat');
        expect(mobileTrigger?.textContent?.trim()).toBe('Standalone chat');
        await act(async () => root.unmount());
    });

    test('separates Standalone chat, Projects, and Add project… and filters chat by keyword', async () => {
        const { DraftTargetSelectors, I18nProvider, TooltipProvider, theme, createRoot } = await loadDraftTargetSelectors();
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        await act(async () => root.render(
            <I18nProvider>
                <TooltipProvider>
                    <DraftTargetSelectors
                        projects={[chatTarget, project]}
                        selectedProject={chatTarget}
                        selectedDirectory={null}
                        selectedBranchLabel={null}
                        selectedBranchIsKnown
                        hasUncommittedChanges={false}
                        projectRootBranchOption={null}
                        worktreeBranchOptions={[]}
                        branchItems={[]}
                        showBranchSelector={false}
                        onProjectChange={() => {}}
                        onDirectoryChange={() => {}}
                        theme={theme}
                    />
                </TooltipProvider>
            </I18nProvider>,
        ));
        const trigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]');
        await act(async () => { trigger?.click(); });

        const list = document.body.querySelector('[cmdk-list]');
        expect(list?.querySelectorAll('[cmdk-separator]').length).toBe(2);
        expect(list?.querySelector('[cmdk-group-heading]')?.textContent?.trim()).toBe('Projects');
        const chatOption = list?.querySelector('[cmdk-item][data-value="pialo:chats"]');
        expect(chatOption?.getAttribute('data-selected')).toBe('true');
        expect(chatOption?.getAttribute('aria-current')).toBe('true');

        const input = document.body.querySelector<HTMLInputElement>('[cmdk-input]');
        expect(input?.getAttribute('placeholder')).toBe('Search projects or chats...');
        const setQuery = async (value: string) => {
            await act(async () => {
                if (!input) return;
                const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                setter?.call(input, value);
                input.dispatchEvent(new window.Event('input', { bubbles: true }));
            });
        };

        await setQuery('repo');
        expect(list?.querySelector('[cmdk-item][data-value="pialo:chats"]') === null).toBe(true);
        expect(list?.querySelector('[cmdk-item][data-value="p1"]') !== null).toBe(true);
        expect(list?.querySelectorAll('[cmdk-separator]').length).toBe(1);

        await setQuery('chat');
        expect(list?.querySelector('[cmdk-item][data-value="pialo:chats"]') !== null).toBe(true);
        expect(list?.querySelector('[cmdk-item][data-value="p1"]') === null).toBe(true);
        expect(list?.querySelectorAll('[cmdk-separator]').length).toBe(1);

        await setQuery('zzzz-nomatch');
        expect(list?.querySelector('[role="status"]')?.textContent?.trim()).toBe('No projects or chats found.');

        await act(async () => root.unmount());
    });

    test('mobile sheet groups projects only when a chat option is present', async () => {
        const withChat = await renderSheet('project', undefined, {
            projects: [chatTarget, project],
            selectedProject: chatTarget,
        });
        expect(document.body.querySelector('[role="group"][aria-label="Projects"]')).not.toBeNull();
        expect(document.body.querySelector('input[placeholder="Search projects or chats..."]')).not.toBeNull();
        await act(async () => withChat.root.unmount());

        const { ProjectPickerSheet, I18nProvider, theme, createRoot } = await loadDraftTargetSelectors();
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        await act(async () => root.render(
            <I18nProvider>
                <ProjectPickerSheet
                    open
                    onClose={() => {}}
                    projects={[project]}
                    selectedProjectId={project.id}
                    onSelectProject={() => {}}
                    theme={theme}
                    title="Project"
                    searchPlaceholder="Search projects..."
                />
            </I18nProvider>,
        ));
        expect(document.body.querySelector('[role="group"][aria-label="Projects"]')).toBeNull();
        await act(async () => root.unmount());
    });

    test('shows working tree diff count next to branch selector and opens diff panel on click', async () => {
        const { DraftTargetSelectors, I18nProvider, TooltipProvider, theme, createRoot } = await loadDraftTargetSelectors();
        const [{ useGitStore }, { useUIStore, normalizeContextPanelDirectoryKey }] = await Promise.all([
            import('@/stores/useGitStore'),
            import('@/stores/useUIStore'),
        ]);
        const dirKey = normalizeContextPanelDirectoryKey('/repo');
        const nextDirectories = new Map(useGitStore.getState().directories);
        nextDirectories.set(dirKey, {
            isGitRepo: true,
            repoUnreadable: null,
            status: {
                current: 'fix/token-refresh',
                tracking: null,
                ahead: 0,
                behind: 0,
                files: [],
                isClean: false,
                diffStats: {
                    staged: {},
                    working: { 'src/auth/session.ts': { insertions: 14, deletions: 6 } },
                },
            },
            branches: null,
            log: null,
            identity: null,
            diffCache: new Map(),
            indexRevision: 0,
            lastRepoCheckAt: Date.now(),
            isLoadingStatus: false,
            isLoadingBranches: false,
            isLoadingLog: false,
            isLoadingIdentity: false,
            lastStatusFetch: Date.now(),
            lastStatusChange: Date.now(),
            lastLogFetch: 0,
            lastBranchesFetch: 0,
            lastIdentityFetch: 0,
            logMaxCount: 25,
            askedRemoteOnlyBranches: [],
        });
        useGitStore.setState({ directories: nextDirectories });

        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        await act(async () => root.render(
            <I18nProvider>
                <TooltipProvider>
                    <DraftTargetSelectors
                        projects={[project]}
                        selectedProject={project}
                        selectedDirectory="/repo"
                        selectedBranchLabel="fix/token-refresh"
                        selectedBranchIsKnown
                        hasUncommittedChanges
                        projectRootBranchOption={{ value: '/repo', label: 'fix/token-refresh' }}
                        worktreeBranchOptions={[]}
                        branchItems={[{ value: '/repo', label: 'fix/token-refresh' }]}
                        showBranchSelector
                        onProjectChange={() => {}}
                        onDirectoryChange={() => {}}
                        theme={theme}
                    />
                </TooltipProvider>
            </I18nProvider>,
        ));

        const diffBtn = container.querySelector<HTMLButtonElement>('[data-draft-working-diff="true"]');
        expect(diffBtn).not.toBeNull();
        expect(diffBtn?.getAttribute('aria-pressed')).toBe('false');
        expect(diffBtn?.textContent).toContain('+14');
        expect(diffBtn?.textContent).toContain('6');

        await act(async () => { diffBtn?.click(); });
        const panel = useUIStore.getState().contextPanelByDirectory[dirKey];
        expect(panel?.isOpen).toBe(true);
        expect(panel?.tabs.some((tab) => tab.mode === 'diff')).toBe(true);
        expect(diffBtn?.getAttribute('aria-pressed')).toBe('true');

        await act(async () => { diffBtn?.click(); });
        expect(useUIStore.getState().contextPanelByDirectory[dirKey]?.isOpen).toBe(false);
        expect(diffBtn?.getAttribute('aria-pressed')).toBe('false');

        await act(async () => root.unmount());
    });
});
