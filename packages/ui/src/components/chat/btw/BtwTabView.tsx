import React from 'react';

import { ChatInput } from '@/components/chat/ChatInput';
import { ChatView } from '@/components/views/ChatView';
import { ChatColumnActionsContext, ChatColumnSessionContext, type ChatColumnActions } from '@/components/chat/chatColumnSession';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { useSessionUIStore } from '@/sync/session-ui-store';

import { Button } from '@/components/ui/button';

import { BtwComposerOwnerContext } from './btwComposerScope';
import { BtwTabPromoteButton } from './BtwTabPromoteButton';
import { closeBtwTab } from './closeBtwTab';
import { useBtwPanelState } from './useBtwPanelState';

const focusBtwInput = (): void => {
  document.querySelector<HTMLElement>('[data-btw-composer="true"] .cm-content')?.focus();
};

const NOOP = () => undefined;

const useBtwColumnActions = (): ChatColumnActions => {
  const setCurrentSession = useSessionUIStore((state) => state.setCurrentSession);
  return React.useMemo(() => ({
    pinned: true,
    openSession: (sessionId, directory) => setCurrentSession(sessionId, directory),
    openTimelineDialog: NOOP,
    focusInput: focusBtwInput,
  }), [setCurrentSession]);
};

export const BtwTabView: React.FC<{
  parentSessionId: string;
  directory: string | null;
}> = ({ parentSessionId, directory }) => {
  const { t } = useI18n();
  const panel = useBtwPanelState(parentSessionId, directory ?? undefined);
  const actions = useBtwColumnActions();

  if (!panel.parentKnown) {
    return (
      <div className="flex h-full items-center justify-center gap-2 px-6 text-muted-foreground">
        <Icon name="loader-4" className="size-4 animate-spin" />
        <span className="typography-meta">{t('common.loading')}</span>
      </div>
    );
  }

  if (panel.destroying) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <Icon
          name={panel.destroyFailed ? 'error-warning' : 'loader-4'}
          className={panel.destroyFailed ? 'size-8 text-muted-foreground' : 'size-4 animate-spin text-muted-foreground'}
        />
        <p className="typography-meta text-muted-foreground">
          {panel.destroyFailed ? t('chat.btw.toast.destroyFailed') : t('common.loading')}
        </p>
        {panel.destroyFailed ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => { if (directory) void closeBtwTab(directory, parentSessionId); }}
          >
            <Icon name="refresh" className="size-3.5" />
            {t('chat.container.sessionLoadError.retry')}
          </Button>
        ) : null}
      </div>
    );
  }

  if (panel.btwSessionId && panel.btwDirectory) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-background">
        <div
          data-subview-toolbar="btw"
          className="flex h-10 shrink-0 items-center justify-end border-b border-edge-muted bg-background px-2"
        >
          <BtwTabPromoteButton parentSessionId={parentSessionId} directory={directory} />
        </div>
        <div className="min-h-0 flex-1 overflow-hidden">
          <BtwComposerOwnerContext.Provider value={{ owner: 'side', parentSessionId }}>
            <ChatView
              pinnedSession={{ sessionId: panel.btwSessionId, directory: panel.btwDirectory }}
              btwBoundaryMessageID={panel.boundaryMessageID}
              active
            />
          </BtwComposerOwnerContext.Provider>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex min-h-0 flex-1 flex-col justify-end">
        <div className="mx-auto w-full max-w-2xl px-4 pb-2">
          <div className="flex items-center gap-2 text-muted-foreground">
            {panel.creating ? (
              <Icon name="loader-4" className="size-3.5 animate-spin" />
            ) : (
              <Icon name="chat-ai-3" className="size-3.5" />
            )}
            <span className="typography-micro">
              {panel.creating ? t('chat.btw.loading') : t('chat.btw.draftHint')}
            </span>
          </div>
        </div>
        <div className={panel.creating ? 'pointer-events-none opacity-60' : undefined}>
          <BtwComposerOwnerContext.Provider value={{ owner: 'side', parentSessionId }}>
            <ChatColumnSessionContext.Provider value={{ sessionId: parentSessionId, directory }}>
              <ChatColumnActionsContext.Provider value={actions}>
                <ChatInput active scrollToBottom={NOOP} />
              </ChatColumnActionsContext.Provider>
            </ChatColumnSessionContext.Provider>
          </BtwComposerOwnerContext.Provider>
        </div>
      </div>
    </div>
  );
};
