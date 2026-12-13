import React from 'react';
import { Icon } from "@/components/icon/Icon";
import { cn, formatPathForDisplay } from '@/lib/utils';
import type { Session } from '@/lib/pi/model';
import type { WorktreeMetadata } from '@/types/worktree';
import type { UncommittedChangesCheck } from '@/lib/worktrees/worktreeStatus';
import { useI18n } from '@/lib/i18n';
import { DeletionScope } from './sidebar/shell/ConfirmDialogs';
import type { DeletionFlow } from './sidebar/sessions/sessionSubtreeActions';

export const SessionDeleteDialogBody: React.FC<{
    sessions: Session[];
    worktree: WorktreeMetadata | null;
    uncommittedCheck: UncommittedChangesCheck['outcome'] | 'checking';
    homeDirectory: Parameters<typeof formatPathForDisplay>[1];
    isWorktreeDelete: boolean;
    flow: DeletionFlow | null;
}> = ({ sessions, worktree, uncommittedCheck, homeDirectory, isWorktreeDelete, flow }) => {
    const { t } = useI18n();

    return (
    <div className={cn(isWorktreeDelete ? 'space-y-3' : 'space-y-2')}>
        {sessions.length > 0 && (
            <div className={cn(
                isWorktreeDelete ? 'tr-tile rounded-lg p-3' : 'tr-tile space-y-1.5 rounded-lg p-3'
            )}>
                {isWorktreeDelete && (
                    <div className="flex items-center gap-2">
                        <span className="typography-meta font-medium text-foreground">
                            {sessions.length === 1
                                ? t('sessions.sidebar.sessionDialogs.linkedSessionSingle')
                                : t('sessions.sidebar.sessionDialogs.linkedSessionPlural')}
                        </span>
                        <span className="typography-micro text-muted-foreground">
                            {sessions.length}
                        </span>
                    </div>
                )}
                <ul className={cn(isWorktreeDelete ? 'mt-2 space-y-1' : 'space-y-0.5')}>
                    {sessions.slice(0, 5).map((session) => (
                        <li
                            key={session.id}
                            className={cn(
                                isWorktreeDelete
                                    ? 'flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground'
                                    : 'typography-micro text-muted-foreground'
                            )}
                        >
                            <span className={cn(!isWorktreeDelete && 'hidden')}>
                                •
                            </span>
                            <span dir="auto" className="tr-ui-start-align truncate">
                                {session.title || t('sessions.sidebar.session.untitled')}
                            </span>
                        </li>
                    ))}
                    {sessions.length > 5 && (
                        <li className={cn(
                            isWorktreeDelete
                                ? 'px-2.5 py-1 text-xs text-muted-foreground'
                                : 'typography-micro text-muted-foreground'
                        )}>
                            {t('sessions.sidebar.dialogs.sessionList.more', { count: sessions.length - 5 })}
                        </li>
                    )}
                </ul>
            </div>
        )}

        {isWorktreeDelete ? (
            <div className="tr-tile space-y-2 rounded-lg p-3">
                <div className="flex items-center gap-2">
                    <Icon name="worktree" className="h-4 w-4 text-muted-foreground" />
                    <span className="typography-meta font-medium text-foreground">{t('sessions.sidebar.sessionDialogs.worktree.label')}</span>
                    {worktree?.label ? (
                        <span className="typography-micro text-muted-foreground">{worktree.label}</span>
                    ) : null}
                </div>
                <p className="typography-micro text-muted-foreground break-all">
                    {worktree
                        ? formatPathForDisplay(worktree.path, homeDirectory)
                        : t('sessions.sidebar.sessionDialogs.worktree.pathUnavailable')}
                </p>
                {uncommittedCheck === 'dirty' && (
                    <p className="typography-micro text-status-warning">{t('sessions.sidebar.sessionDialogs.worktree.uncommittedWarning')}</p>
                )}
                {uncommittedCheck === 'failed' && (
                    <p className="typography-micro text-status-warning">{t('sessions.sidebar.sessionDialogs.worktree.uncommittedCheckFailedWarning')}</p>
                )}

            </div>
        ) : (
            <div className="tr-tile rounded-lg p-3">
                <p className="typography-meta text-muted-foreground">
                    {t('sessions.sidebar.sessionDialogs.delete.note')}
                </p>
            </div>
        )}
        {!isWorktreeDelete ? <DeletionScope flow={flow} /> : null}
    </div>
    );
};
