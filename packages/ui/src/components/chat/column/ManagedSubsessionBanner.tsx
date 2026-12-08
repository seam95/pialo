import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { isOperatorChildSession, operatorChildParentId } from '@/lib/sessionOperatorChild';
import { takeOverSession } from '@/sync/session-take-over';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';

interface ManagedSubsessionBannerProps {
  sessionId: string | null;
  directory?: string;
}

export const ManagedSubsessionBanner: React.FC<ManagedSubsessionBannerProps> = ({ sessionId, directory }) => {
  const { t } = useI18n();
  const session = useGlobalSessionsStore((state) => (sessionId ? state.entityById.get(sessionId) : undefined));
  const parentId = operatorChildParentId(session?.metadata);
  const parentTitle = useGlobalSessionsStore((state) => (parentId ? state.entityById.get(parentId)?.title : undefined));
  const [pending, setPending] = React.useState(false);

  const handleTakeOver = React.useCallback(() => {
    if (pending || !sessionId) return;
    setPending(true);
    void takeOverSession(sessionId, directory ?? null)
      .catch(() => { toast.error(t('sessions.sidebar.session.takeOver.failed')); })
      .finally(() => { setPending(false); });
  }, [directory, pending, sessionId, t]);

  if (!sessionId || !session || !isOperatorChildSession(session)) return null;

  return (
    <div role="status" className="flex tr-composer-row items-center gap-2 ps-3 pe-1.5 border-b border-edge">
      <Icon name="chat-ai-3" className="size-3.5 shrink-0 text-muted-foreground" />
      <span dir="auto" className="min-w-0 flex-1 truncate typography-meta text-muted-foreground">
        {parentTitle ? t('chat.managedSubsession.parent', { title: parentTitle }) : ''}
      </span>
      <span dir="auto" className="shrink-0 typography-meta text-muted-foreground">
        {t('chat.managedSubsession.notice')}
      </span>
      <Button
        type="button"
        size="xs"
        variant="outline"
        className="shrink-0"
        disabled={pending}
        onClick={handleTakeOver}
        aria-label={t('chat.managedSubsession.takeOverAria')}
      >
        {pending ? t('chat.managedSubsession.takingOver') : t('chat.managedSubsession.takeOver')}
      </Button>
    </div>
  );
};
