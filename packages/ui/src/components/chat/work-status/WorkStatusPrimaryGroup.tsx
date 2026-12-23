import React from 'react';
import type { SessionContextBreakdown } from '@pialo/contracts';

import { useI18n } from '@/lib/i18n';
import { useGitStore } from '@/stores/useGitStore';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { useNestedGitDirectory } from '@/hooks/useNestedGitDirectory';
import { useWorktreeBootstrapPending } from '@/hooks/useWorktreeBootstrapPending';
import { runBackgroundNetworkTask } from '@/lib/background-network';
import { useUIStore } from '@/stores/useUIStore';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { resolveProjectForSessionDirectory } from '@/lib/projectResolution';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { sessionEvents } from '@/lib/sessionEvents';
import { normalizePath } from '@/lib/pathNormalization';
import { WorkStatusSessionSection } from './WorkStatusSessionSection';
import {
  WorkStatusCallout,
  WorkStatusRow,
  WorkStatusSection,
  WorkStatusValue,
} from './WorkStatusPrimitives';
import { useReportWorkStatusPresence } from './presenceContext';
import { WorkStatusTouchContext } from './touchContext';
import { DiffCount } from '@/components/ui/diff-count';

type Props = {
  sessionId: string | null;
  directory: string | null;
  showSession: boolean;
  showRepository: boolean;
  mergedAt: 'session' | 'repository' | null;
  breakdown?: SessionContextBreakdown | null;
  children: (sections: { session: React.ReactNode; repository: React.ReactNode }) => React.ReactNode;
};

export const WorkStatusPrimaryGroup: React.FC<Props> = ({ sessionId, directory, showSession, showRepository, mergedAt, breakdown, children }) => {
  const { t } = useI18n();
  const touch = React.useContext(WorkStatusTouchContext);
  const { git } = useRuntimeAPIs();
  const ensureStatus = useGitStore((state) => state.ensureStatus);
  const fetchStatus = useGitStore((state) => state.fetchStatus);
  const clearDiffCache = useGitStore((state) => state.clearDiffCache);

  const repositoryDirectory = directory;
  const { gitDirectory } = useNestedGitDirectory(repositoryDirectory, { enabled: showRepository });

  const gitStatus = useGitStore(
    React.useCallback(
      (state) => (gitDirectory ? state.directories.get(gitDirectory)?.status ?? null : null),
      [gitDirectory],
    ),
  );

  const worktreeCreationPending = useWorktreeBootstrapPending(gitDirectory);
  const [postBootstrapRefreshDirectory, setPostBootstrapRefreshDirectory] = React.useState<string | null>(null);
  const awaitingPostBootstrapStatus = postBootstrapRefreshDirectory !== null
    && postBootstrapRefreshDirectory === gitDirectory;

  React.useEffect(() => {
    if (!showRepository || !gitDirectory || !git) return;
    if (worktreeCreationPending) {
      setPostBootstrapRefreshDirectory(gitDirectory);
      return;
    }
    if (awaitingPostBootstrapStatus) {
      let cancelled = false;
      void runBackgroundNetworkTask(() => fetchStatus(gitDirectory, git, {
        force: true,
        silent: true,
        throwOnError: true,
      }))
        .then(() => {
          if (!cancelled) {
            setPostBootstrapRefreshDirectory((current) => (current === gitDirectory ? null : current));
          }
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }
    void runBackgroundNetworkTask(() => ensureStatus(gitDirectory, git));
  }, [gitDirectory, git, ensureStatus, fetchStatus, showRepository, worktreeCreationPending, awaitingPostBootstrapStatus]);

  React.useEffect(() => {
    if (!showRepository || !gitDirectory || !git) return;
    return sessionEvents.onGitRefreshHint((hint) => {
      if (normalizePath(hint.directory) !== normalizePath(gitDirectory)) return;
      if (hint.paths?.length) {
        clearDiffCache(gitDirectory, hint.paths);
      }
      void fetchStatus(gitDirectory, git, { silent: true });
    });
  }, [clearDiffCache, gitDirectory, fetchStatus, git, showRepository]);

  const branch = gitStatus?.current?.trim() || null;

  const nestedRepoLabel = React.useMemo(() => {
    if (!repositoryDirectory || !gitDirectory || gitDirectory === repositoryDirectory) return null;
    const rootPrefix = `${repositoryDirectory}/`;
    return gitDirectory.startsWith(rootPrefix) ? gitDirectory.slice(rootPrefix.length) : gitDirectory;
  }, [gitDirectory, repositoryDirectory]);

  const availableWorktreesByProject = useSessionUIStore((state) => state.availableWorktreesByProject);
  const projectLabel = useProjectsStore(
    React.useCallback((state) => {
      const project = resolveProjectForSessionDirectory(
        state.projects,
        availableWorktreesByProject,
        directory,
      );
      if (!project) return null;
      return project.label?.trim()
        || project.path.split('/').filter(Boolean).pop()
        || project.path;
    }, [availableWorktreesByProject, directory]),
  );

  const openContextSurface = useUIStore((state) => state.openContextSurface);
  const openContextPanelTab = useUIStore((state) => state.openContextPanelTab);

  const openSurface = React.useCallback(() => {
    if (directory) openContextSurface(directory, 'diff');
  }, [directory, openContextSurface]);

  const openChanges = React.useCallback(() => {
    if (!directory) return;
    openContextPanelTab(directory, { mode: 'diff', diffScope: 'working' });
  }, [directory, openContextPanelTab]);

  const changed = React.useMemo(() => {
    if (worktreeCreationPending || awaitingPostBootstrapStatus) return null;
    const files = gitStatus?.files ?? [];
    if (files.length === 0) return null;
    const stats = gitStatus?.diffStats;
    let additions = 0;
    let deletions = 0;
    if (stats) {
      for (const entry of [...Object.values(stats.staged ?? {}), ...Object.values(stats.working ?? {})]) {
        additions += entry?.insertions ?? 0;
        deletions += entry?.deletions ?? 0;
      }
    }
    return { files: files.length, additions, deletions, hasStats: Boolean(stats) };
  }, [gitStatus?.files, gitStatus?.diffStats, worktreeCreationPending, awaitingPostBootstrapStatus]);

  const attentionReason = gitStatus?.attentionReason
    ?? (gitStatus?.rebaseInProgress ? 'rebase' : null)
    ?? (gitStatus?.mergeInProgress ? 'merge' : null);
  const attentionLabel = attentionReason === 'merge' ? t('chat.workStatus.attention.merge')
    : attentionReason === 'rebase' ? t('chat.workStatus.attention.rebase')
      : attentionReason === 'cherry-pick' ? t('chat.workStatus.attention.cherryPick')
        : attentionReason === 'revert' ? t('chat.workStatus.attention.revert')
          : attentionReason === 'bisect' ? t('chat.workStatus.attention.bisect')
            : null;

  const hasRepository = showRepository && Boolean(branch || changed || attentionLabel);
  useReportWorkStatusPresence('repository', hasRepository);

  const repositoryRows = (
    <>
      {attentionLabel ? <WorkStatusCallout>{attentionLabel}</WorkStatusCallout> : null}

      {branch ? (
        <WorkStatusRow
          icon="git-branch"
          onClick={directory ? openSurface : undefined}
          ariaLabel={t('chat.workStatus.action.openGit')}
          label={branch}
          labelDir="ltr"
          value={(gitStatus?.ahead ?? 0) > 0 || (gitStatus?.behind ?? 0) > 0 ? (
            <>
              {(gitStatus?.ahead ?? 0) > 0
                ? <WorkStatusValue tone="muted">{`↑${gitStatus?.ahead}`}</WorkStatusValue> : null}
              {(gitStatus?.behind ?? 0) > 0
                ? <WorkStatusValue tone="muted">{`↓${gitStatus?.behind}`}</WorkStatusValue> : null}
            </>
          ) : undefined}
        />
      ) : null}

      {nestedRepoLabel ? (
        <WorkStatusRow
          icon="folder"
          onClick={directory ? openSurface : undefined}
          ariaLabel={t('chat.workStatus.action.openGit')}
          label={nestedRepoLabel}
          labelDir="ltr"
          muted
        />
      ) : null}

      {changed ? (
        <WorkStatusRow
          icon="file-edit"
          onClick={directory ? openChanges : undefined}
          ariaLabel={t('chat.workStatus.action.openChanges')}
          label={changed.files === 1
            ? t('chat.workStatus.git.changedFileSingle', { count: changed.files })
            : t('chat.workStatus.git.changedFilePlural', { count: changed.files })}
          value={changed.hasStats && (changed.additions > 0 || changed.deletions > 0) ? (
            <DiffCount added={changed.additions} removed={changed.deletions} />
          ) : undefined}
        />
      ) : null}
    </>
  );

  const sessionTitle = t('chat.workStatus.section.session');
  const projectTitle = t('chat.workStatus.section.project');
  if (!touch && mergedAt && showSession && hasRepository) {
    const sessionContent = (
      <WorkStatusSessionSection
        sessionId={sessionId}
        directory={directory}
        embedded
        spacer={mergedAt === 'repository' ? 'before' : 'after'}
        breakdown={breakdown}
      />
    );
    const combined = (
      <WorkStatusSection sectionId={mergedAt} title={`${projectTitle} · ${sessionTitle}`} headless>
        {mergedAt === 'repository' ? (
          <>
            {repositoryRows}
            {sessionContent}
          </>
        ) : (
          <>
            {sessionContent}
            {repositoryRows}
          </>
        )}
      </WorkStatusSection>
    );
    return children(mergedAt === 'session' ? { session: combined, repository: null } : { session: null, repository: combined });
  }

  return children({
    session: showSession ? <WorkStatusSessionSection sessionId={sessionId} directory={directory} breakdown={breakdown} /> : null,
    repository: hasRepository ? (
      <WorkStatusSection
        sectionId="repository"
        title={projectTitle}
        icon="folder"
        subject={touch ? projectLabel : undefined}
        headless={!touch}
      >
        {repositoryRows}
      </WorkStatusSection>
    ) : null,
  });
};
