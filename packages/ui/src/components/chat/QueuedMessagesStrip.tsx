import React, { memo } from 'react';
import {
    DndContext,
    MouseSensor,
    TouchSensor,
    useSensor,
    useSensors,
    closestCenter,
    type DragEndEvent,
} from '@dnd-kit/core';
import {
    SortableContext,
    useSortable,
    verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { getMessageQueueKey, useMessageQueueStore, type MessageQueueTarget, type QueuedMessage } from '@/stores/messageQueueStore';
import { useUIStore } from '@/stores/useUIStore';
import { useI18n } from '@/lib/i18n';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { getQueuedMessagePreview } from '@/lib/messages/queuedMessagePreview';
import { withAttachmentChips } from './message/parts/attachmentCitationChips';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { countShownAttachments } from '@/sync/attachment-files';

const ROW_ACTION_CLASS = 'shrink-0 typography-meta text-muted-foreground hover:bg-transparent hover:text-foreground';

const isSteeringMessage = (message: QueuedMessage): boolean => (
    message.lane === 'steering' || message.submitted === true
);

interface QueuedMessageRowProps {
    message: QueuedMessage;
    target: MessageQueueTarget;
    onEdit: (message: QueuedMessage) => void;
    onSend: (message: QueuedMessage) => void;
    onDefer?: (message: QueuedMessage) => void;
    lead: React.ReactNode;
}

const QueuedMessageRow: React.FC<QueuedMessageRowProps> = ({ message, target, onEdit, onSend, onDefer, lead }) => {
    const { t } = useI18n();
    const removeFromQueue = useMessageQueueStore((state) => state.removeFromQueue);
    const steering = isSteeringMessage(message);
    const firstLine = getQueuedMessagePreview(message);
    const attachmentCount = countShownAttachments(message.attachments ?? []);
    const attachmentFilenames = React.useMemo(
        () => (message.attachments ?? []).map((file) => file.filename),
        [message.attachments],
    );

    return (
        <>
            {lead}
            {message.goal ? (
                <span
                    role="img"
                    className="flex shrink-0 text-[var(--status-info)]"
                    title={t('chat.queuedMessage.goal')}
                    aria-label={t('chat.queuedMessage.goal')}
                >
                    <Icon name="target-fill" className="size-3.5" aria-hidden="true" />
                </span>
            ) : null}
            {steering ? (
                <span className="shrink-0 rounded-full bg-[var(--status-info-background)] px-1.5 py-0.5 text-[0.6875rem] font-medium leading-none text-[var(--status-info-text)]">
                    {t('chat.queuedMessage.steeringBadge')}
                </span>
            ) : null}
            <span className="min-w-0 flex-1 truncate typography-meta text-foreground">
                {firstLine ? withAttachmentChips(firstLine, attachmentFilenames, `queued-${message.id}`) : t('chat.queuedMessage.empty')}
                {attachmentCount > 0 && (
                    <span className="ms-1 text-muted-foreground">{t('chat.queuedMessage.attachments', { count: attachmentCount })}</span>
                )}
            </span>
            {!message.scheduledTask && !message.action ? (
                <>
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => onEdit(message)}
                                onMouseDown={(event) => event.preventDefault()}
                                className={ROW_ACTION_CLASS}
                            >
                                <Icon name="edit" className="size-3.5" aria-hidden="true" />
                                {t('chat.queuedMessage.edit')}
                            </Button>
                        </TooltipTrigger>
                        <TooltipContent side="top" sideOffset={6}>{t('contextTooltips.chat.queueEdit')}</TooltipContent>
                    </Tooltip>
                    {steering && onDefer ? (
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => onDefer(message)}
                                    onMouseDown={(event) => event.preventDefault()}
                                    className={ROW_ACTION_CLASS}
                                >
                                    <Icon name="time" className="size-3.5" aria-hidden="true" />
                                    {t('chat.queuedMessage.deferToFollowUp')}
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent side="top" sideOffset={6}>{t('contextTooltips.chat.queueDefer')}</TooltipContent>
                        </Tooltip>
                    ) : !steering ? (
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => onSend(message)}
                                    onMouseDown={(event) => event.preventDefault()}
                                    className={ROW_ACTION_CLASS}
                                >
                                    <Icon name="send-plane" className="size-3.5" aria-hidden="true" />
                                    {t('chat.queuedMessage.send')}
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent side="top" sideOffset={6}>{t('contextTooltips.chat.queueSend')}</TooltipContent>
                        </Tooltip>
                    ) : null}
                </>
            ) : null}
            <Tooltip>
                <TooltipTrigger asChild>
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => removeFromQueue(target, message.id)}
                        onMouseDown={(event) => event.preventDefault()}
                        aria-label={t('chat.queuedMessage.removeAria')}
                        className={ROW_ACTION_CLASS}
                    >
                        <Icon name="close" className="size-4" aria-hidden="true" />
                    </Button>
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={6}>{t('chat.queuedMessage.removeAria')}</TooltipContent>
            </Tooltip>
        </>
    );
};

const ROW_CLASS = 'flex tr-composer-row min-w-0 items-center gap-2 ps-3 pe-1.5';

const SortableQueuedMessageRow = memo((props: Omit<QueuedMessageRowProps, 'lead'>) => {
    const { t } = useI18n();
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: props.message.id });

    return (
        <div
            ref={setNodeRef}
            style={{ transform: CSS.Translate.toString(transform), transition }}
            className={cn(ROW_CLASS, isDragging && 'relative z-10 opacity-60')}
        >
            <QueuedMessageRow
                {...props}
                lead={(
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <button
                                type="button"
                                {...attributes}
                                {...listeners}
                                className="flex size-3.5 flex-shrink-0 cursor-grab touch-none select-none items-center justify-center text-muted-foreground hover:text-foreground active:cursor-grabbing"
                                aria-label={t('chat.queuedMessage.reorderAria')}
                            >
                                <Icon name="draggable" className="size-3.5" aria-hidden="true" />
                            </button>
                        </TooltipTrigger>
                        <TooltipContent side="top" sideOffset={6}>{t('chat.queuedMessage.reorderAria')}</TooltipContent>
                    </Tooltip>
                )}
            />
        </div>
    );
});

SortableQueuedMessageRow.displayName = 'SortableQueuedMessageRow';

interface QueuedMessagesStripProps {
    target: MessageQueueTarget | null;
    onEditMessage: (messageId: string) => void;
    onSendMessage: (messageId: string) => void;
    onDeferMessage?: (messageId: string) => void;
}

const EMPTY_QUEUE: QueuedMessage[] = [];

export const QueuedMessagesStrip = memo(({ target, onEditMessage, onSendMessage, onDeferMessage }: QueuedMessagesStripProps) => {
    const { t } = useI18n();
    const expanded = useUIStore((state) => state.messageQueueExpanded);
    const setMessageQueueExpanded = useUIStore((state) => state.setMessageQueueExpanded);
    const listId = React.useId();
    const queueKey = target ? getMessageQueueKey(target) : null;
    const queuedMessages = useMessageQueueStore(
        React.useCallback(
            (state) => {
                if (!queueKey) return EMPTY_QUEUE;
                return state.queuedMessages[queueKey] ?? EMPTY_QUEUE;
            },
            [queueKey]
        )
    );
    const reorderQueue = useMessageQueueStore((state) => state.reorderQueue);

    const sensors = useSensors(
        useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
        useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    );

    const handleDragEnd = React.useCallback((event: DragEndEvent) => {
        const { active, over } = event;
        if (!over || active.id === over.id || !target) return;
        reorderQueue(target, String(active.id), String(over.id));
    }, [target, reorderQueue]);

    const handleEdit = React.useCallback((message: QueuedMessage) => {
        onEditMessage(message.id);
    }, [onEditMessage]);

    const handleSend = React.useCallback((message: QueuedMessage) => {
        onSendMessage(message.id);
    }, [onSendMessage]);

    const handleDefer = React.useCallback((message: QueuedMessage) => {
        onDeferMessage?.(message.id);
    }, [onDeferMessage]);

    if (!target || queuedMessages.length === 0) return null;

    if (queuedMessages.length === 1) {
        const single = queuedMessages[0];
        const steering = isSteeringMessage(single);
        return (
            <div role="group" className={cn(ROW_CLASS, 'border-b border-edge')} aria-label={t('chat.queuedMessage.title')}>
                <QueuedMessageRow
                    message={single}
                    target={target}
                    onEdit={handleEdit}
                    onSend={handleSend}
                    onDefer={onDeferMessage ? handleDefer : undefined}
                    lead={(
                        <Icon
                            name={steering ? 'send-plane' : 'time'}
                            className={cn('size-3.5 shrink-0', steering ? 'text-[var(--status-info)]' : 'text-muted-foreground')}
                            aria-hidden="true"
                        />
                    )}
                />
            </div>
        );
    }

    return (
        <div role="group" className="border-b border-edge" aria-label={t('chat.queuedMessage.title')}>
            <div className="flex tr-composer-row items-center ps-3 pe-3">
                <Tooltip>
                    <TooltipTrigger asChild>
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setMessageQueueExpanded(!expanded)}
                            onMouseDown={(event) => event.preventDefault()}
                            aria-expanded={expanded}
                            aria-controls={expanded ? listId : undefined}
                            className="min-w-0 flex-1 shrink justify-start gap-2 px-0 typography-meta font-normal normal-case text-muted-foreground hover:!bg-transparent hover:text-foreground has-[>svg]:px-0"
                        >
                            <Icon name="time" className="size-3.5 shrink-0" aria-hidden="true" />
                            <span className="min-w-0 flex-1 truncate text-start">
                                {t('chat.queuedMessage.title')} {queuedMessages.length}
                            </span>
                            <Icon name={expanded ? 'arrow-up-s' : 'arrow-down-s'} className="size-4 shrink-0" aria-hidden="true" />
                        </Button>
                    </TooltipTrigger>
                    <TooltipContent side="top" sideOffset={6}>{t(expanded ? 'contextTooltips.chat.queueHide' : 'contextTooltips.chat.queueShow')}</TooltipContent>
                </Tooltip>
            </div>
            {expanded ? (
                <DndContext
                    sensors={sensors}
                    collisionDetection={closestCenter}
                    onDragEnd={handleDragEnd}
                >
                    <SortableContext
                        items={queuedMessages.map((m) => m.id)}
                        strategy={verticalListSortingStrategy}
                    >
                        <ScrollableOverlay id={listId} outerClassName="max-h-40" className="overscroll-contain" disableHorizontal>
                            {queuedMessages.map((message) => (
                                <SortableQueuedMessageRow
                                    key={message.id}
                                    message={message}
                                    target={target}
                                    onEdit={handleEdit}
                                    onSend={handleSend}
                                    onDefer={onDeferMessage ? handleDefer : undefined}
                                />
                            ))}
                        </ScrollableOverlay>
                    </SortableContext>
                </DndContext>
            ) : null}
        </div>
    );
});

QueuedMessagesStrip.displayName = 'QueuedMessagesStrip';
