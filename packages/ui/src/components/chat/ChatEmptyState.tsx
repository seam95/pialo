import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { PialoLogo } from '@/components/ui/PialoLogo';
import { renderGreetingPunctuation } from '@/components/chat/composer/input/ComposerDraftTitle';
import { useThemeSystem } from '@/contexts/useThemeSystem';
import { useI18n } from '@/lib/i18n';
import { sessionEvents } from '@/lib/sessionEvents';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useGlobalSyncStore } from '@/sync/global-sync-store';
import { useSessionUIStore } from '@/sync/session-ui-store';

const ChatEmptyState: React.FC = () => {
    const { t } = useI18n();
    const { currentTheme } = useThemeSystem();
    const initError = useGlobalSyncStore((s) => s.error);
    const hasProjects = useProjectsStore((s) => s.projects.length > 0);
    const openNewSessionDraft = useSessionUIStore((s) => s.openNewSessionDraft);

    const textColor = currentTheme?.colors?.surface?.mutedForeground || 'var(--muted-foreground)';

    return (
        <div className="flex flex-col items-center justify-center min-h-full w-full gap-4 px-6">
            <PialoLogo width={44} height={44} className="opacity-85" />
            {initError ? (
                <div className="flex flex-col items-center gap-2 max-w-md text-center px-4">
                    <span className="typography-ui-header font-medium text-destructive">{t('chat.emptyState.hostUnreachable')}</span>
                    <span className="typography-meta" style={{ color: textColor }}>
                        {initError.message}
                    </span>
                </div>
            ) : (
                <div className="flex max-w-sm flex-col items-center gap-3 text-center">
                    <span className="typography-greeting text-2xl text-foreground">
                        {renderGreetingPunctuation(t('chat.emptyState.startNewChat'))}
                    </span>
                    <p className="typography-meta text-muted-foreground">
                        {t(hasProjects ? 'chat.emptyState.hasProjectsHint' : 'chat.emptyState.noProjectsHint')}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                        {hasProjects ? (
                            <>
                                <Button
                                    type="button"
                                    size="sm"
                                    onClick={() => openNewSessionDraft()}
                                >
                                    <Icon name="chat-new" className="size-3.5" />
                                    {t('chat.emptyState.newSession')}
                                </Button>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => sessionEvents.requestDirectoryDialog()}
                                >
                                    <Icon name="folder-add" className="size-3.5" />
                                    {t('chat.emptyState.addProject')}
                                </Button>
                            </>
                        ) : (
                            <>
                                <Button
                                    type="button"
                                    size="sm"
                                    onClick={() => sessionEvents.requestDirectoryDialog()}
                                >
                                    <Icon name="folder-add" className="size-3.5" />
                                    {t('chat.emptyState.addProject')}
                                </Button>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => openNewSessionDraft({ target: 'chat' })}
                                >
                                    <Icon name="chat-new" className="size-3.5" />
                                    {t('chat.emptyState.startChat')}
                                </Button>
                            </>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

export default React.memo(ChatEmptyState);
