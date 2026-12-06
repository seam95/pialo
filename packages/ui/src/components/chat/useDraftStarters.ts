import React from 'react';
import { arrayMove } from '@dnd-kit/sortable';
import { useUIStore } from '@/stores/useUIStore';
import { isCommandOfferedInComposer, selectCommandsForComposer, selectAvailableSkillsForDirectory, selectCatalogLoadedForDirectory, usePiCatalogRevision } from '@/stores/piCatalog';
import { loadPiCatalog } from '@/hooks/usePiCatalog';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { useComposerConfigDirectory } from '@/hooks/useComposerConfigDirectory';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { updateDesktopSettings } from '@/lib/persistence';
import { getProjectDraftStarters, saveProjectDraftStarters, updateSharedProjectSetup, type ProjectDraftStarter } from '@/lib/pialoConfig';
import type { IconName } from '@/components/icon/icons';
import {
    COMMAND_FALLBACK_ICON,
    SKILL_FALLBACK_ICON,
    normalizeStarterLabel,
    sameStarter,
    starterKey,
    type DraftStarterRef,
    type DraftStarterType,
} from '@/lib/draftStarters';

type StarterGroup = 'global' | 'project';

export type ResolvedStarter = {
    id: string;
    ref: DraftStarterRef;
    group: StarterGroup;
    label: string;
    icon: IconName;
    submitText: string;
    shared: boolean;
};

export type PinnableSection = 'command' | 'skill';

export type PinnableItem = {
    type: DraftStarterType;
    name: string;
    label: string;
    icon: IconName;
    section: PinnableSection;
    scope: 'user' | 'project';
};

const chipId = (group: StarterGroup, ref: DraftStarterRef): string => `${group}:${starterKey(ref)}`;
const EMPTY_SKILLS: [] = [];
const EMPTY_COMMANDS: [] = [];
const EMPTY_STARTERS: DraftStarterRef[] = [];

export type UseDraftStartersResult = {
    global: ResolvedStarter[];
    project: ResolvedStarter[];
    pinnable: PinnableItem[];
    hasProject: boolean;
    ensureLoaded: () => void;
    addStarter: (item: PinnableItem) => void;
    removeStarter: (group: StarterGroup, ref: DraftStarterRef) => void;
    reorder: (group: StarterGroup, fromId: string, toId: string) => void;
    shareStarter: (ref: DraftStarterRef) => void;
    unshareStarter: (ref: DraftStarterRef) => void;
};

export function useDraftStarters(): UseDraftStartersResult {
    const globalRaw = useUIStore((s) => s.globalDraftStarters);
    const target = useComposerConfigDirectory(useEffectiveDirectory());
    const catalogRevision = usePiCatalogRevision();
    const commands = React.useMemo(
        () => (target?.status === 'pending'
            ? EMPTY_COMMANDS
            : selectCommandsForComposer(undefined, target)),
        [catalogRevision, target],
    );
    const skills = React.useMemo(
        () => (target?.status === 'pending'
            ? EMPTY_SKILLS
            : selectAvailableSkillsForDirectory(target?.status === 'resolved' ? target.directory : undefined)),
        [catalogRevision, target],
    );
    const activeProjectId = useProjectsStore((s) => s.activeProjectId);
    const projects = useProjectsStore((s) => s.projects);

    const ensureLoaded = React.useCallback(() => {
        if (target?.status !== 'resolved' || !target.directory) return;
        if (selectCatalogLoadedForDirectory(target.directory)) return;
        void loadPiCatalog(target.directory).catch(() => undefined);
    }, [target]);

    const projectRef = React.useMemo(() => {
        if (!activeProjectId) return null;
        const found = projects.find((p) => p.id === activeProjectId);
        if (!found?.path) return null;
        return { id: found.id, path: found.path };
    }, [activeProjectId, projects]);

    const [projectStarters, setProjectStarters] = React.useState<ProjectDraftStarter[]>([]);
    const personalProjectStarters = React.useMemo<DraftStarterRef[]>(
        () => projectStarters.filter((r) => r.source === 'personal').map(({ type, name }) => ({ type, name })),
        [projectStarters],
    );

    React.useEffect(() => {
        let cancelled = false;
        if (!projectRef) {
            setProjectStarters([]);
            return;
        }
        getProjectDraftStarters(projectRef)
            .then((refs) => { if (!cancelled) setProjectStarters(refs); })
            .catch(() => { if (!cancelled) setProjectStarters([]); });
        return () => { cancelled = true; };
        // oxlint-disable-next-line react-hooks/exhaustive-deps
    }, [projectRef?.id]);

    const commandNames = React.useMemo(() => new Set(commands.map((c) => c.name)), [commands]);
    const skillNames = React.useMemo(() => new Set(skills.map((s) => s.name)), [skills]);

    const resolve = React.useCallback((ref: DraftStarterRef, group: StarterGroup, shared = false): ResolvedStarter | null => {
        const plain: DraftStarterRef = { type: ref.type, name: ref.name };
        if (ref.type === 'command') {
            if (!commandNames.has(ref.name)) return null;
            return { id: chipId(group, plain), ref: plain, group, label: normalizeStarterLabel(ref.name), icon: COMMAND_FALLBACK_ICON, submitText: `/${ref.name}`, shared };
        }
        if (!skillNames.has(ref.name)) return null;
        return { id: chipId(group, plain), ref: plain, group, label: normalizeStarterLabel(ref.name), icon: SKILL_FALLBACK_ICON, submitText: `$${ref.name}`, shared };
    }, [commandNames, skillNames]);

    const globalRefs = React.useMemo<readonly DraftStarterRef[]>(
        () => globalRaw ?? EMPTY_STARTERS,
        [globalRaw],
    );

    const global = React.useMemo(
        () => globalRefs.map((r) => resolve(r, 'global')).filter((x): x is ResolvedStarter => x !== null),
        [globalRefs, resolve],
    );
    const project = React.useMemo(
        () => projectStarters.map((r) => resolve(r, 'project', r.source === 'shared')).filter((x): x is ResolvedStarter => x !== null),
        [projectStarters, resolve],
    );

    const pinnedKeys = React.useMemo(() => {
        const set = new Set<string>();
        for (const r of globalRefs) set.add(starterKey(r));
        for (const r of projectStarters) set.add(starterKey(r));
        return set;
    }, [globalRefs, projectStarters]);

    const pinnable = React.useMemo<PinnableItem[]>(() => {
        const items: PinnableItem[] = [];
        for (const c of commands) {
            if (c.isBuiltIn || c.source === 'skill' || !isCommandOfferedInComposer(c)) continue;
            items.push({ type: 'command', name: c.name, label: normalizeStarterLabel(c.name), icon: COMMAND_FALLBACK_ICON, section: 'command', scope: c.scope === 'project' ? 'project' : 'user' });
        }
        for (const sk of skills) {
            items.push({ type: 'skill', name: sk.name, label: normalizeStarterLabel(sk.name), icon: SKILL_FALLBACK_ICON, section: 'skill', scope: sk.scope === 'project' ? 'project' : 'user' });
        }
        return items.filter((item) => !pinnedKeys.has(`${item.type}:${item.name}`));
    }, [commands, skills, pinnedKeys]);

    const persistGlobal = React.useCallback((next: DraftStarterRef[]) => {
        useUIStore.getState().setGlobalDraftStarters(next);
        void updateDesktopSettings({
            draftStarters: next,
        });
    }, []);

    const persistProject = React.useCallback((next: DraftStarterRef[]) => {
        setProjectStarters((current) => [
            ...current.filter((r) => r.source === 'shared'),
            ...next.map((r) => ({ ...r, source: 'personal' as const })),
        ]);
        if (projectRef) void saveProjectDraftStarters(projectRef, next);
    }, [projectRef]);

    const addStarter = React.useCallback((item: PinnableItem) => {
        const ref: DraftStarterRef = { type: item.type, name: item.name };
        if (item.scope === 'project') {
            if (!projectRef || projectStarters.some((r) => sameStarter(r, ref))) return;
            persistProject([...personalProjectStarters, ref]);
        } else {
            const base = globalRaw ?? EMPTY_STARTERS;
            if (base.some((r) => sameStarter(r, ref))) return;
            persistGlobal([...base, ref]);
        }
    }, [projectRef, projectStarters, personalProjectStarters, globalRaw, persistProject, persistGlobal]);

    const removeStarter = React.useCallback((group: StarterGroup, ref: DraftStarterRef) => {
        if (group === 'project') {
            if (!personalProjectStarters.some((r) => sameStarter(r, ref))) return;
            persistProject(personalProjectStarters.filter((r) => !sameStarter(r, ref)));
        } else {
            const base = globalRaw ?? EMPTY_STARTERS;
            persistGlobal(base.filter((r) => !sameStarter(r, ref)));
        }
    }, [personalProjectStarters, globalRaw, persistProject, persistGlobal]);

    const reloadProjectStarters = React.useCallback(() => {
        if (!projectRef) return;
        void getProjectDraftStarters(projectRef).then(setProjectStarters).catch(() => undefined);
    }, [projectRef]);

    const shareStarter = React.useCallback((ref: DraftStarterRef) => {
        if (!projectRef) return;
        const shared = projectStarters.filter((r) => r.source === 'shared').map(({ type, name }) => ({ type, name }));
        if (shared.some((r) => sameStarter(r, ref))) return;
        void (async () => {
            if (!(await updateSharedProjectSetup(projectRef, { draftStarters: [...shared, ref] }))) return;
            await saveProjectDraftStarters(projectRef, personalProjectStarters.filter((r) => !sameStarter(r, ref)));
            reloadProjectStarters();
        })();
    }, [personalProjectStarters, projectRef, projectStarters, reloadProjectStarters]);

    const unshareStarter = React.useCallback((ref: DraftStarterRef) => {
        if (!projectRef) return;
        const shared = projectStarters.filter((r) => r.source === 'shared').map(({ type, name }) => ({ type, name }));
        if (!shared.some((r) => sameStarter(r, ref))) return;
        void (async () => {
            if (!(await updateSharedProjectSetup(projectRef, { draftStarters: shared.filter((r) => !sameStarter(r, ref)) }))) return;
            await saveProjectDraftStarters(projectRef, [...personalProjectStarters.filter((r) => !sameStarter(r, ref)), ref]);
            reloadProjectStarters();
        })();
    }, [personalProjectStarters, projectRef, projectStarters, reloadProjectStarters]);

    const reorder = React.useCallback((group: StarterGroup, fromId: string, toId: string) => {
        const base = group === 'project' ? personalProjectStarters : (globalRaw ?? EMPTY_STARTERS);
        const from = base.findIndex((r) => chipId(group, r) === fromId);
        const to = base.findIndex((r) => chipId(group, r) === toId);
        if (from < 0 || to < 0 || from === to) return;
        const next = arrayMove([...base], from, to);
        if (group === 'project') persistProject(next); else persistGlobal(next);
    }, [personalProjectStarters, globalRaw, persistProject, persistGlobal]);

    return { global, project, pinnable, hasProject: !!projectRef, ensureLoaded, addStarter, removeStarter, reorder, shareStarter, unshareStarter };
}
