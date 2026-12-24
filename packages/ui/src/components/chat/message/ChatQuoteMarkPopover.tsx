import React from 'react';
import { createPortal } from 'react-dom';

import { ChatQuoteNumberCapsule } from '@/components/chat/message/parts/ChatQuoteNumberCapsule';
import { useEmojiPicker } from '@/components/emoji/useEmojiPicker';
import { Icon } from '@/components/icon/Icon';
import { useCommentEnterSubmit } from '@/components/comments/useCommentEnterSubmit';
import { toast } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { HoverTooltip } from '@/components/ui/row-tooltip';
import { useI18n } from '@/lib/i18n';
import { isIMECompositionEvent } from '@/lib/ime';
import { cn } from '@/lib/utils';


const POPOVER_GAP_PX = 8;
const VIEWPORT_MARGIN_PX = 12;
const PLACE_BELOW_THRESHOLD_PX = 140;

const ACTION_CLASS = 'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-[var(--interactive-hover)] hover:text-foreground';

export interface ChatQuoteMarkPopoverProps {
    ref?: React.Ref<HTMLDivElement>;
    anchorRect: DOMRect;
    number?: number | undefined;
    readOnly?: boolean | undefined;
    comment: string;
    editing: boolean;
    onEditingChange: (editing: boolean) => void;
    onSave?: ((text: string) => boolean) | undefined;
    onRemove?: (() => void) | undefined;
    onJumpToMessage?: (() => void) | undefined;
    portalTarget?: HTMLElement | null;
}

export function ChatQuoteMarkPopover({
    ref,
    anchorRect,
    number,
    readOnly = false,
    comment,
    editing,
    onEditingChange,
    onSave,
    onRemove,
    onJumpToMessage,
    portalTarget,
}: ChatQuoteMarkPopoverProps) {
    const { t } = useI18n();
    const [draft, setDraft] = React.useState(comment);
    const inputRef = React.useRef<HTMLTextAreaElement>(null);
    const editingMode = !readOnly && editing && Boolean(onSave);
    const emojiPicker = useEmojiPicker(inputRef, editingMode);
    const commentKeys = useCommentEnterSubmit();

    const resizeInput = React.useCallback(() => {
        const element = inputRef.current;
        if (!element) return;
        element.style.height = 'auto';
        element.style.height = `${Math.min(element.scrollHeight, 120)}px`;
    }, []);

    React.useEffect(() => {
        if (!editingMode) return;
        setDraft(comment);
        queueMicrotask(() => {
            const element = inputRef.current;
            if (!element) return;
            element.focus();
            element.setSelectionRange(element.value.length, element.value.length);
            resizeInput();
        });
        // oxlint-disable-next-line react-hooks/exhaustive-deps
    }, [editingMode]);

    const save = () => {
        if (!onSave) return;
        if (!onSave(draft.trim())) {
            toast.error(t('inlineComment.toast.noRoom'));
            return;
        }
        onEditingChange(false);
    };

    const placeBelow = anchorRect.top < PLACE_BELOW_THRESHOLD_PX;
    const left = anchorRect.left + anchorRect.width / 2;
    const translateX = `clamp(${VIEWPORT_MARGIN_PX - left}px, -50%, calc(100vw - ${left + VIEWPORT_MARGIN_PX}px - 100%))`;

    const content = readOnly ? (
        <div className="tr-glass-popover tr-glass-floating flex max-w-[min(360px,80vw)] flex-col gap-1 rounded-2xl py-1 ps-3 pe-2">
            {comment ? (
                <div className="min-w-0 flex-1 whitespace-pre-wrap break-words py-1 text-sm text-foreground">{comment}</div>
            ) : null}
            {onJumpToMessage ? (
                <div className="flex justify-end">
                    <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        className="shrink-0"
                        onClick={onJumpToMessage}
                    >
                        <Icon name="arrow-down" className="size-3" />
                        {t('chat.message.context.jumpToUserMessage')}
                    </Button>
                </div>
            ) : null}
        </div>
    ) : editingMode ? (
        <div className="tr-glass-popover tr-glass-floating flex items-end gap-2 rounded-3xl py-1 ps-2.5 pe-1">
            {number !== undefined ? <ChatQuoteNumberCapsule number={number} className="mb-2" /> : null}
            <textarea
                ref={inputRef}
                rows={1}
                value={draft}
                onChange={(event) => {
                    setDraft(event.target.value);
                    resizeInput();
                }}
                onKeyDown={(event) => {
                    if (isIMECompositionEvent(event)) return;
                    if (event.key === 'Enter' && commentKeys.shouldSubmit(event)) {
                        event.preventDefault();
                        save();
                    } else if (event.key === 'Escape') {
                        event.preventDefault();
                        onEditingChange(false);
                    }
                }}
                enterKeyHint={commentKeys.returnKeySends ? 'send' : undefined}
                placeholder={t('chat.textSelection.comment.placeholder')}
                className="min-w-0 w-64 max-w-[70vw] flex-1 resize-none bg-transparent py-1.5 ps-1.5 text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground placeholder:opacity-60"
                style={{ minHeight: 0, height: 'auto' }}
            />
            {emojiPicker}
            <HoverTooltip label={t('chat.textSelection.comment.save')}>
                <button
                    type="button"
                    onClick={save}
                    className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--primary-base)] text-[var(--primary-foreground)] transition-opacity duration-150 hover:opacity-90"
                    aria-label={t('chat.textSelection.comment.save')}
                >
                    <Icon name="check" className="h-4 w-4" />
                </button>
            </HoverTooltip>
        </div>
    ) : (
        <div className="tr-glass-popover tr-glass-floating flex max-w-[min(360px,80vw)] items-start gap-1.5 rounded-2xl py-1 ps-2 pe-1">
            {number !== undefined ? <ChatQuoteNumberCapsule number={number} className="ms-1 mt-1.25" /> : null}
            {comment ? (
                <div className="min-w-0 flex-1 whitespace-pre-wrap break-words py-1 text-sm text-foreground">{comment}</div>
            ) : null}
            <div className={cn('flex shrink-0 items-center', !comment && '-ms-1.5')}>
                {onSave ? (
                    <HoverTooltip label={t('chat.chatInput.contextPreview.edit')}>
                        <button
                            type="button"
                            className={ACTION_CLASS}
                            style={{ minHeight: 0, minWidth: 0 }}
                            onClick={() => onEditingChange(true)}
                            aria-label={t('chat.chatInput.contextPreview.edit')}
                        >
                            <Icon name="pencil" className="h-3.5 w-3.5" />
                        </button>
                    </HoverTooltip>
                ) : null}
                {onRemove ? (
                    <HoverTooltip label={t('chat.chatInput.contextPreview.remove')}>
                        <button
                            type="button"
                            className={ACTION_CLASS}
                            style={{ minHeight: 0, minWidth: 0 }}
                            onClick={onRemove}
                            aria-label={t('chat.chatInput.contextPreview.remove')}
                        >
                            <Icon name="delete-bin" className="h-3.5 w-3.5" />
                        </button>
                    </HoverTooltip>
                ) : null}
            </div>
        </div>
    );

    return createPortal(
        <div
            ref={ref}
            className={cn(
                'app-region-no-drag fixed z-50 w-max max-w-[calc(100vw-24px)]',
                editingMode ? 'rounded-3xl' : 'rounded-2xl',
            )}
            style={{
                left,
                top: placeBelow ? anchorRect.bottom + POPOVER_GAP_PX : anchorRect.top - POPOVER_GAP_PX,
                transform: `translate(${translateX}, ${placeBelow ? '0' : '-100%'})`,
            }}
        >
            {content}
        </div>,
        portalTarget ?? document.body,
    );
}
