import React from 'react';
import { createChatDraftIdentity } from '@/lib/chatDraftPersistence';
import { createPortal, flushSync } from 'react-dom';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useChatColumnActions, useChatSessionSelection } from '../chatColumnSession';
import { BtwComposerOwnerContext } from '../btw/btwComposerScope';
import { useInlineCommentDraftStore } from '@/stores/useInlineCommentDraftStore';
import { TimelineRowContext } from '../timeline/timelineRowContext';
import { useInputStore } from '@/sync/input-store';
import { useUIStore } from '@/stores/useUIStore';
import { cn } from '@/lib/utils';
import { toast } from '@/components/ui';
import { Icon } from "@/components/icon/Icon";
import { HoverTooltip } from '@/components/ui/row-tooltip';
import { useI18n } from '@/lib/i18n';
import { isIMECompositionEvent } from '@/lib/ime';
import { getTypeToCommentText } from '@/lib/typeToComment';
import { useCommentImagePaste } from '@/components/comments/useCommentImagePaste';
import { CommentTextEditor } from '@/components/comments/CommentTextEditor';
import { useMessageTTS } from '@/hooks/useMessageTTS';
import {
    useMobileCommentComposerController,
    useMobileCommentDraft,
} from '../composer/comment/MobileCommentComposerContext';
import { appendWithLineBreaks } from '../composer/text';
import { SelectionApprovalButton } from './SelectionApprovalButton';
import { useSelectionCommentState } from './useSelectionCommentState';
import { rangeToMarkdown, trimSelectionValue, wrapMarkdownSelectionForChat } from './selectionMarkdown';
import { resolveShadowSelectionRange } from './shadowSelection';
import { registerActiveSelectionToolbar } from '@/lib/addSelectionToChat';
import { TooltipLabelWithShortcut } from '@/components/ui/action-toolbar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { collectSelectionOverlayRects } from '@/lib/selectionOverlayRects';
import { frameRectInApp, onFrameSelection } from './frameSelection';
import { captureChatQuoteAnchor, findChatQuoteRoots, type ChatQuoteAnchor } from '@/lib/chatQuoteAnchor';
import {
  DESKTOP_MENU_FALLBACK_HEIGHT_PX,
  DESKTOP_MENU_FALLBACK_WIDTH_PX,
  getDesktopClampedX,
  getDesktopMenuY,
  type DesktopMenuPlacement,
} from './selectionMenuPosition';

interface TextSelectionMenuProps {
  containerRef: React.RefObject<HTMLElement | null>;
  readingKey: string;
  canReadAloud: boolean;
  frameSelections?: boolean;
}

interface MenuPosition {
  x: number;
  y: number;
  placement: DesktopMenuPlacement;
  show: boolean;
}

interface SelectionPayload {
  plainText: string;
  markdownText: string;
  rect: DOMRect;
  messageId: string | null;
  range?: Range;
  measureRect?: () => DOMRect;
  anchor?: ChatQuoteAnchor;
  clear?: () => void;
}

const messageIdOf = (node: Node): string | null => (
  (node instanceof Element ? node : node.parentElement)?.closest('[data-message-id]')?.getAttribute('data-message-id') ?? null
);

const addsNothingAfter = (container: HTMLElement, range: Range): boolean => {
  if (range.endOffset !== 0) return false;
  const tail = range.cloneRange();
  tail.setStart(container, container.childNodes.length);
  tail.setEnd(range.endContainer, range.endOffset);
  return tail.toString().length === 0;
};

const ownsSelection = (container: HTMLElement, range: Range): boolean => {
  if (container.contains(range.commonAncestorContainer)) return true;
  if (!container.contains(range.startContainer)) return false;
  const messageId = messageIdOf(container);
  return (messageId !== null && messageId === messageIdOf(range.endContainer)) || addsNothingAfter(container, range);
};

const rowKeyOfNode = (node: Node | null | undefined): string | null => {
  const el = (node instanceof Element ? node : node?.parentElement)?.closest('[data-message-id]');
  if (!el) return null;
  const messageId = el.getAttribute('data-message-id');
  if (!messageId) return null;
  const slice = el.getAttribute('data-message-slice');
  return slice ? `step:${messageId}:${slice}` : `step:${messageId}`;
};

const collectCommentRowKeys = (container: HTMLElement | null, range: Range | undefined): string[] => {
  const keys = new Set<string>();
  const scope = container?.closest('[data-scrollbar="chat"]') ?? null;
  if (scope && range && typeof range.intersectsNode === 'function') {
    for (const el of scope.querySelectorAll('[data-message-id]')) {
      try {
        if (range.intersectsNode(el)) {
          const key = rowKeyOfNode(el);
          if (key) keys.add(key);
        }
      } catch {
        continue;
      }
    }
  }
  if (keys.size === 0) {
    const startKey = rowKeyOfNode(range?.startContainer);
    const endKey = rowKeyOfNode(range?.endContainer);
    const containerKey = rowKeyOfNode(container);
    if (startKey) keys.add(startKey);
    if (endKey) keys.add(endKey);
    if (keys.size === 0 && containerKey) keys.add(containerKey);
  }
  return [...keys];
};

const TextSelectionMenuImpl: React.FC<TextSelectionMenuProps> = ({ containerRef, readingKey, canReadAloud, frameSelections = false }) => {
  const { t } = useI18n();
  const commentHoldOwnerKey = React.useId();
  const onCommentHold = React.useContext(TimelineRowContext)?.onCommentHold;
  const onCommentHoldRef = React.useRef(onCommentHold);
  onCommentHoldRef.current = onCommentHold;
  const hasCommentHoldRef = React.useRef(false);
  const releaseCommentHold = React.useCallback(() => {
    if (!hasCommentHoldRef.current) return;
    hasCommentHoldRef.current = false;
    onCommentHoldRef.current?.(commentHoldOwnerKey, null);
  }, [commentHoldOwnerKey]);
  const [position, setPosition] = React.useState<MenuPosition>({ x: 0, y: 0, placement: 'above', show: false });
  const [anchorVisible, setAnchorVisible] = React.useState(true);
  const [selectedText, setSelectedText] = React.useState('');
  const [selectedTextMarkdown, setSelectedTextMarkdown] = React.useState('');
  const [selectedMessageId, setSelectedMessageId] = React.useState<string | null>(null);
  const { isPlaying: isReading, play: playReading, stop: stopReading } = useMessageTTS(readingKey);
  const [selectedAnchor, setSelectedAnchor] = React.useState<ChatQuoteAnchor | null>(null);
  const { commentMode, commentModeRef, commentText, setCommentMode, setCommentText, resetComment, isCommentProtected } = useSelectionCommentState();

  const [commentRects, setCommentRects] = React.useState<DOMRect[] | null>(null);
  const updateCommentRects = React.useCallback(() => {
    const range = pendingSelectionRef.current?.range;
    if (!range) {
      setCommentRects(null);
      return;
    }

    setCommentRects(collectSelectionOverlayRects(range));
  }, []);

  React.useEffect(() => {
    if (!commentMode) return;
    let frame: number | null = null;
    const scheduleUpdate = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        updateCommentRects();
      });
    };
    document.addEventListener('scroll', scheduleUpdate, { capture: true, passive: true });
    window.addEventListener('resize', scheduleUpdate);
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      document.removeEventListener('scroll', scheduleUpdate, { capture: true });
      window.removeEventListener('resize', scheduleUpdate);
    };
  }, [commentMode, updateCommentRects]);

  const commentImagePaste = useCommentImagePaste();
  const { attachCitedImages, discardPastedImages } = commentImagePaste;
  const isDraggingRef = React.useRef(false);
  const [isOpening, setIsOpening] = React.useState(false);
  const [closeTooltipOpen, setCloseTooltipOpen] = React.useState(false);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const menuWidthRef = React.useRef(DESKTOP_MENU_FALLBACK_WIDTH_PX);
  const menuHeightRef = React.useRef(DESKTOP_MENU_FALLBACK_HEIGHT_PX);
  const anchorRectRef = React.useRef<DOMRect | null>(null);
  const pendingSelectionRef = React.useRef<SelectionPayload | null>(null);
  const openRafRef = React.useRef<number | null>(null);
  const mouseUpTimeoutRef = React.useRef<number | null>(null);
  const isMenuVisibleRef = React.useRef(false);
  const activeAddToChatCleanupRef = React.useRef<(() => void) | null>(null);
  const currentSessionId = useChatSessionSelection().sessionId;
  const btwScope = React.useContext(BtwComposerOwnerContext);
  const btwParentSessionId = btwScope.owner === 'side' ? btwScope.parentSessionId : currentSessionId;
  const { focusInput: focusColumnInput, pinned: columnPinned } = useChatColumnActions();
  const newSessionDraftOpen = useSessionUIStore((state) => state.newSessionDraft?.open);
  const addContextDraft = useInlineCommentDraftStore((state) => state.addDraft);
  const setPendingInputText = useInputStore((state) => state.setPendingInputText);
  const requestBtwComposer = useInputStore((state) => state.requestBtwComposer);
  const isMobile = useUIStore((state) => state.isMobile);
  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
  const mobileCommentController = useMobileCommentComposerController();
  const mobileCommentDraft = useMobileCommentDraft(mobileCommentController);
  const mobileCommentActive = mobileCommentDraft.status === 'open';

  React.useEffect(() => {
    isMenuVisibleRef.current = position.show;
  }, [position.show]);

  React.useEffect(() => {
    return () => {
      releaseCommentHold();
      activeAddToChatCleanupRef.current?.();
      activeAddToChatCleanupRef.current = null;
      if (openRafRef.current !== null) {
        window.cancelAnimationFrame(openRafRef.current);
        openRafRef.current = null;
      }
      if (mouseUpTimeoutRef.current !== null) {
        window.clearTimeout(mouseUpTimeoutRef.current);
        mouseUpTimeoutRef.current = null;
      }
    };
  }, [releaseCommentHold]);

  const hideMenu = React.useCallback(() => {
    releaseCommentHold();
    const ended = pendingSelectionRef.current;
    pendingSelectionRef.current = null;
    anchorRectRef.current = null;
    activeAddToChatCleanupRef.current?.();
    activeAddToChatCleanupRef.current = null;
    setCommentRects(null);
    ended?.clear?.();

    if (!isMenuVisibleRef.current) {
      return;
    }

    if (openRafRef.current !== null) {
      window.cancelAnimationFrame(openRafRef.current);
      openRafRef.current = null;
    }
    setIsOpening(false);

    setPosition((prev) => ({ ...prev, show: false }));
    setAnchorVisible(true);
    setSelectedText('');
    setSelectedTextMarkdown('');
    setSelectedMessageId(null);
    setSelectedAnchor(null);
    resetComment();
    isMenuVisibleRef.current = false;
  }, [releaseCommentHold, resetComment]);

  React.useEffect(() => hideMenu, [currentSessionId, newSessionDraftOpen, hideMenu]);

  const mobileCommentActiveRef = React.useRef(false);
  React.useEffect(() => {
    mobileCommentActiveRef.current = mobileCommentActive;
    if (!mobileCommentActive && isMobile && commentModeRef.current) {
      hideMenu();
    }
  }, [commentModeRef, hideMenu, isMobile, mobileCommentActive]);

  const getDesktopPosition = React.useCallback((rect: DOMRect) => {
    const boundary = containerRef.current?.closest('[data-scrollbar="chat"], [data-selection-menu-boundary]');
    const { y, placement } = getDesktopMenuY({
      selectionTop: rect.top,
      selectionBottom: rect.bottom,
      menuHeight: menuHeightRef.current,
      viewportHeight: window.innerHeight,
      boundaryTop: boundary ? boundary.getBoundingClientRect().top : 0,
    });
    const centerX = getDesktopClampedX(rect.left + rect.width / 2, window.innerWidth, menuWidthRef.current);
    return {
      x: Math.round(centerX - menuWidthRef.current / 2),
      y: Math.round(placement === 'above' ? y - menuHeightRef.current : y),
      placement,
    };
  }, [containerRef]);

  const addMarkdownToChat = React.useCallback((markdownText: string) => {
    const markdownBlock = wrapMarkdownSelectionForChat(markdownText);
    setPendingInputText(markdownBlock, 'append', columnPinned ? currentSessionId : null);

    hideMenu();

    window.getSelection()?.removeAllRanges();
    queueMicrotask(() => {
      focusColumnInput();
    });
  }, [columnPinned, currentSessionId, focusColumnInput, hideMenu, setPendingInputText]);

  const showMenu = React.useCallback(() => {
    if (!pendingSelectionRef.current) return;

    const { plainText, markdownText, rect, messageId } = pendingSelectionRef.current;
    const shouldAnimateIn = !position.show;

    activeAddToChatCleanupRef.current?.();
    activeAddToChatCleanupRef.current = registerActiveSelectionToolbar({
      addToChat: () => addMarkdownToChat(markdownText),
      dismiss: hideMenu,
    });

    anchorRectRef.current = rect;

    setSelectedText(plainText);
    setSelectedTextMarkdown(markdownText);
    setSelectedMessageId(messageId);
    setPosition(isMobile
      ? { x: 0, y: 0, placement: 'above', show: true }
      : { ...getDesktopPosition(rect), show: true });
    isMenuVisibleRef.current = true;

    if (shouldAnimateIn) {
      setIsOpening(true);
      if (openRafRef.current !== null) {
        window.cancelAnimationFrame(openRafRef.current);
      }
      openRafRef.current = window.requestAnimationFrame(() => {
        setIsOpening(false);
        openRafRef.current = null;
      });
    }
  }, [addMarkdownToChat, getDesktopPosition, hideMenu, isMobile, position.show]);

  React.useLayoutEffect(() => {
    if (!position.show || isMobile || !menuRef.current) {
      return;
    }

    const measuredWidth = menuRef.current.offsetWidth;
    const measuredHeight = menuRef.current.offsetHeight;
    const widthChanged = Number.isFinite(measuredWidth) && measuredWidth > 0 && measuredWidth !== menuWidthRef.current;
    const heightChanged = Number.isFinite(measuredHeight) && measuredHeight > 0 && measuredHeight !== menuHeightRef.current;
    if (!widthChanged && !heightChanged) {
      return;
    }

    if (widthChanged) {
      menuWidthRef.current = measuredWidth;
    }
    if (heightChanged) {
      menuHeightRef.current = measuredHeight;
    }
    const rect = anchorRectRef.current;
    if (rect) {
      setPosition((prev) => ({ ...prev, ...getDesktopPosition(rect) }));
    }
  }, [commentMode, commentText, getDesktopPosition, isMobile, position.show]);

  React.useEffect(() => {
    if (!position.show || isMobile) {
      return;
    }
    let frame: number | null = null;
    const follow = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        const pending = pendingSelectionRef.current;
        const rect = pending?.range?.getBoundingClientRect() ?? pending?.measureRect?.();
        if (!rect) return;
        anchorRectRef.current = rect;
        const boundary = containerRef.current
          ?.closest('[data-scrollbar="chat"], [data-selection-menu-boundary]')
          ?.getBoundingClientRect();
        setAnchorVisible(!boundary || (rect.bottom > boundary.top && rect.top < boundary.bottom));
        const next = getDesktopPosition(rect);
        setPosition((prev) => (
          prev.x === next.x && prev.y === next.y && prev.placement === next.placement
            ? prev
            : { ...prev, ...next }
        ));
      });
    };
    document.addEventListener('scroll', follow, { capture: true, passive: true });
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      document.removeEventListener('scroll', follow, { capture: true });
    };
  }, [containerRef, getDesktopPosition, isMobile, position.show]);

  React.useEffect(() => {
    if (!position.show || isMobile) {
      return;
    }

    const handleViewportResize = () => {
      const rect = anchorRectRef.current;
      if (!rect) return;
      setPosition((prev) => ({ ...prev, ...getDesktopPosition(rect) }));
    };

    window.addEventListener('resize', handleViewportResize);
    return () => {
      window.removeEventListener('resize', handleViewportResize);
    };
  }, [getDesktopPosition, isMobile, position.show]);

  const handleSelectionChange = React.useCallback(() => {
    if (commentModeRef.current) {
      return;
    }
    const selection = window.getSelection();
    const container = containerRef.current;

    if (!selection || !container) {
      if (!isDraggingRef.current) {
        hideMenu();
      }
      return;
    }

    const text = trimSelectionValue(selection.toString());

    if (!text && pendingSelectionRef.current && !pendingSelectionRef.current.range) {
      return;
    }

    if (!text) {
      if (!isDraggingRef.current) {
        hideMenu();
      }
      return;
    }

    const range = selection.getRangeAt(0);

    if (!ownsSelection(container, range)) {
      if (!isDraggingRef.current) {
        hideMenu();
      }
      return;
    }

    const measuredRange = resolveShadowSelectionRange(range, text) ?? range;
    const rect = measuredRange.getBoundingClientRect();

    const anchorElement = range.startContainer instanceof Element
      ? range.startContainer
      : range.startContainer.parentElement;
    const replaced = pendingSelectionRef.current;
    pendingSelectionRef.current = {
      plainText: text,
      markdownText: rangeToMarkdown(range, text),
      rect,
      messageId: anchorElement?.closest('[data-message-id]')?.getAttribute('data-message-id') ?? null,
      range: measuredRange.cloneRange(),
    };
    replaced?.clear?.();

    if (!isDraggingRef.current) {
      showMenu();
    }
  }, [commentModeRef, containerRef, hideMenu, showMenu]);

  React.useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleMouseDown = (event: MouseEvent) => {
      // SAFETY: a MouseEvent target inside the document is always a Node;
      // `contains` only needs that.
      if (commentModeRef.current && menuRef.current?.contains(event.target as Node)) return;
      if (mobileCommentActiveRef.current || isCommentProtected()) return;
      isDraggingRef.current = true;
      hideMenu();
    };

    const handleMouseUp = () => {
      isDraggingRef.current = false;
      if (pendingSelectionRef.current?.range) {
        if (mouseUpTimeoutRef.current !== null) {
          window.clearTimeout(mouseUpTimeoutRef.current);
        }
        mouseUpTimeoutRef.current = window.setTimeout(() => {
          mouseUpTimeoutRef.current = null;
          if (commentModeRef.current) {
            return;
          }
          const selection = window.getSelection();
          if (selection && selection.toString().trim()) {
            showMenu();
          } else {
            hideMenu();
          }
        }, 10);
      }
    };

    document.addEventListener('selectionchange', handleSelectionChange);
    
    container.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('mouseup', handleMouseUp);

    const handleClickOutside = (e: MouseEvent) => {
      if (mobileCommentActiveRef.current || isCommentProtected()) return;
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target as Node) &&
        (commentModeRef.current || !window.getSelection()?.toString().trim())
      ) {
        hideMenu();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);

    return () => {
      if (mouseUpTimeoutRef.current !== null) {
        window.clearTimeout(mouseUpTimeoutRef.current);
        mouseUpTimeoutRef.current = null;
      }
      document.removeEventListener('selectionchange', handleSelectionChange);
      container.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('mouseup', handleMouseUp);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [commentModeRef, containerRef, handleSelectionChange, hideMenu, isCommentProtected, showMenu]);

  React.useEffect(() => {
    const container = containerRef.current;
    if (!container || !frameSelections) return;
    return onFrameSelection(container, (selection, frame) => {
      const text = trimSelectionValue(selection.text);
      const isFrameSelection = Boolean(pendingSelectionRef.current && !pendingSelectionRef.current.range);
      if (!text && selection.dismiss) {
        if (isFrameSelection && !isCommentProtected()) hideMenu();
        return;
      }
      if (commentModeRef.current || mobileCommentActiveRef.current) return;
      if (!text) {
        if (isFrameSelection) hideMenu();
        return;
      }
      const measureRect = () => frameRectInApp(frame, selection.rect);
      pendingSelectionRef.current = {
        plainText: text,
        markdownText: text,
        rect: measureRect(),
        measureRect,
        messageId: readingKey,
        anchor: selection.anchor,
        clear: selection.clear,
      };
      showMenu();
    });
  }, [commentModeRef, containerRef, frameSelections, hideMenu, isCommentProtected, readingKey, showMenu]);

  const handleAddToChat = React.useCallback(() => {
    if (!selectedTextMarkdown) return;
    addMarkdownToChat(selectedTextMarkdown);
  }, [addMarkdownToChat, selectedTextMarkdown]);

  const handleAskPialo = React.useCallback(() => {
    if (!btwParentSessionId || !selectedTextMarkdown) return;
    requestBtwComposer({
      parentSessionId: btwParentSessionId,
      text: appendWithLineBreaks('', wrapMarkdownSelectionForChat(selectedTextMarkdown)),
    });
    hideMenu();
    window.getSelection()?.removeAllRanges();
    queueMicrotask(() => {
      focusColumnInput();
    });
  }, [btwParentSessionId, focusColumnInput, hideMenu, requestBtwComposer, selectedTextMarkdown]);

  const handleReadAloud = React.useCallback(() => {
    if (isReading) {
      stopReading();
      return;
    }
    if (!selectedText) return;
    void playReading(selectedText, { summarize: false });
    hideMenu();
    window.getSelection()?.removeAllRanges();
  }, [hideMenu, isReading, playReading, selectedText, stopReading]);

  const readAloudLabel = isReading ? t('chat.messageBody.tts.stopSpeaking') : t('chat.messageBody.tts.readAloud');

  const captureCommentAnchor = React.useCallback((): ChatQuoteAnchor | null => {
    const container = containerRef.current;
    const pending = pendingSelectionRef.current;
    if (pending && !pending.range) return pending.anchor ?? null;
    if (!container || !pending?.range) return null;
    const scope = container.closest('[data-scrollbar="chat"]');
    const roots = scope && pending.messageId ? findChatQuoteRoots(scope, pending.messageId) : [];
    return captureChatQuoteAnchor(roots.includes(container) ? roots : [container], pending.range);
  }, [containerRef]);

  const openComment = React.useCallback((initialText: string) => {
    if (!selectedTextMarkdown) return;
    activeAddToChatCleanupRef.current?.();
    activeAddToChatCleanupRef.current = null;
    discardPastedImages();
    setSelectedAnchor(captureCommentAnchor());
    setCommentText(initialText);
    setCommentMode(true);
    const heldKeys = collectCommentRowKeys(containerRef.current, pendingSelectionRef.current?.range);
    if (heldKeys.length > 0) {
      hasCommentHoldRef.current = true;
      onCommentHoldRef.current?.(commentHoldOwnerKey, heldKeys);
    }
    updateCommentRects();
    window.getSelection()?.removeAllRanges();
  }, [captureCommentAnchor, commentHoldOwnerKey, containerRef, discardPastedImages, selectedTextMarkdown, setCommentMode, setCommentText, updateCommentRects]);

  const handleOpenComment = React.useCallback(() => openComment(''), [openComment]);

  React.useEffect(() => {
    if (!position.show || !anchorVisible || commentMode || isMobile) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const text = getTypeToCommentText(event);
      if (!text) return;
      event.preventDefault();
      openComment(text);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [anchorVisible, commentMode, isMobile, openComment, position.show]);

  const handleOpenMobileComment = React.useCallback(() => {
    if (!selectedTextMarkdown) return;
    if (!mobileCommentController) {
      hideMenu();
      return;
    }
    const quote = {
      plainText: selectedText,
      markdownText: selectedTextMarkdown,
      messageId: selectedMessageId,
      anchor: captureCommentAnchor(),
    };
    setSelectedAnchor(quote.anchor);
    setCommentMode(true);
    const heldKeys = collectCommentRowKeys(containerRef.current, pendingSelectionRef.current?.range);
    if (heldKeys.length > 0) {
      hasCommentHoldRef.current = true;
      onCommentHoldRef.current?.(commentHoldOwnerKey, heldKeys);
    }
    updateCommentRects();
    window.getSelection()?.removeAllRanges();
    const opened = flushSync(() => (
      mobileCommentController.open(quote)
    ));
    if (!opened) {
      hideMenu();
    }
  }, [captureCommentAnchor, commentHoldOwnerKey, containerRef, hideMenu, mobileCommentController, selectedMessageId, selectedText, selectedTextMarkdown, setCommentMode, updateCommentRects]);

  const handleAttachComment = React.useCallback(() => {
    const composerTarget = mobileCommentController?.getScope() ?? null;
    if (!selectedTextMarkdown || !composerTarget) {
      hideMenu();
      return;
    }
    const draftId = addContextDraft(
      { directory: composerTarget.directory, sessionKey: composerTarget.sessionKey },
      {
        source: 'chat-quote',
        fileLabel: selectedMessageId ?? '',
        startLine: 1,
        endLine: 1,
        code: selectedTextMarkdown,
        language: '',
        text: commentText.trim(),
        anchor: selectedAnchor ?? undefined,
      },
    );
    if (!draftId) {
      toast.error(t('inlineComment.toast.noRoom'));
      return;
    }
    hideMenu();
    queueMicrotask(() => {
      focusColumnInput();
      void attachCitedImages(commentText, createChatDraftIdentity(
        composerTarget.runtimeKey, composerTarget.directory, composerTarget.sessionKey,
      ));
    });
  }, [addContextDraft, attachCitedImages, commentText, focusColumnInput, hideMenu, mobileCommentController, selectedAnchor, selectedMessageId, selectedTextMarkdown, t]);

  const getApprovalSelection = React.useCallback(() => {
    if (!pendingSelectionRef.current || !selectedTextMarkdown) return null;
    return { markdownText: selectedTextMarkdown, messageId: selectedMessageId, anchor: captureCommentAnchor() };
  }, [captureCommentAnchor, selectedMessageId, selectedTextMarkdown]);

  const finishApproval = React.useCallback(() => {
    hideMenu();
    window.getSelection()?.removeAllRanges();
  }, [hideMenu]);

  if (!position.show) return null;

  const commentHighlightOverlay = commentMode && commentRects && commentRects.length > 0
    ? createPortal(
      <div className="pointer-events-none fixed inset-0 z-[5]">
        {commentRects.map((rect, index) => (
          <div
            key={index}
            className="tr-chat-comment-rect absolute"
            style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
          />
        ))}
      </div>,
      document.body,
    )
    : null;

  const approvalButton = currentSessionId && selectedMessageId
    ? <SelectionApprovalButton mobile={isMobile} getSelection={getApprovalSelection} onSuccess={finishApproval} />
    : null;

  const hasCommentText = Boolean(commentText.trim());
  const handleCommentTextChange = (value: string) => {
    setCommentText(value);
    if (!value.trim()) setCloseTooltipOpen(false);
  };
  const commentInput = (
    <div
      className={cn(
        'tr-glass-popover tr-glass-floating relative flex items-end gap-2 rounded-3xl',
        'ps-4',
        'py-1 pe-1',
        'transition-[opacity,transform] duration-200 ease-out',
        isOpening ? 'opacity-0 translate-y-[4px]' : 'opacity-100 translate-y-0'
      )}
      onKeyDown={(event) => {
        if (event.defaultPrevented || isIMECompositionEvent(event)) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          hideMenu();
        }
      }}
    >
      <Tooltip open={hasCommentText && closeTooltipOpen} onOpenChange={(next) => setCloseTooltipOpen(hasCommentText && next)}>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              setCloseTooltipOpen(false);
              hideMenu();
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
            disabled={!hasCommentText}
            tabIndex={hasCommentText ? 0 : -1}
            aria-hidden={!hasCommentText}
            className={cn(
              'tr-glass-popover tr-glass-floating absolute -start-1 -top-1 z-10 flex size-5 items-center justify-center rounded-full text-muted-foreground transition-[opacity,transform,color] duration-150 hover:text-foreground',
              hasCommentText ? 'scale-100 opacity-100' : 'pointer-events-none scale-75 opacity-0',
            )}
            aria-label={t('inlineComment.actions.cancel')}
          >
            <Icon name="close" className="size-3" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={6}>{t('inlineComment.actions.cancel')}</TooltipContent>
      </Tooltip>
      <CommentTextEditor
        value={commentText}
        onChange={handleCommentTextChange}
        onSubmit={handleAttachComment}
        onCancel={hideMenu}
        enterSubmits
        imagePaste={commentImagePaste}
        placeholder={t('chat.textSelection.comment.placeholder')}
        className="w-64 max-w-[70vw] py-1.5 text-sm leading-5 text-foreground"
      />
      <HoverTooltip label={t('chat.textSelection.comment.attach')}>
        <button
          type="button"
          onClick={handleAttachComment}
          className={cn(
            'mb-0.5 flex shrink-0 items-center justify-center rounded-full bg-[var(--primary-base)] text-[var(--primary-foreground)] hover:opacity-90 transition-opacity duration-150',
            'h-8 w-8'
          )}
          aria-label={t('chat.textSelection.comment.attach')}
        >
          <Icon name="attachment-2" className="h-4 w-4" />
        </button>
      </HoverTooltip>
    </div>
  );

  if (isMobile) {
    if (commentMode) {
      return commentHighlightOverlay;
    }
    return createPortal(
      <div
        ref={menuRef}
        className={cn(
          'fixed inset-s-3 inset-e-3 bottom-0 z-50 mx-auto max-w-[420px]',
          'tr-glass-popover tr-glass-floating rounded-2xl',
          'p-2',
          'safe-area-bottom',
          'transition-[opacity,transform] duration-200 ease-out will-change-[opacity,transform]',
          isOpening ? 'opacity-0 translate-y-[4px]' : 'opacity-100 translate-y-0'
        )}
        style={{
          bottom: 'calc(0.5rem + env(safe-area-inset-bottom, 0px))',
        }}
      >
        <div className="flex flex-col gap-2">
          <div className={cn('gap-2', canReadAloud ? 'flex' : 'grid grid-cols-2')}>
            <button
              onClick={handleOpenMobileComment}
              className={cn(
                'flex flex-auto items-center gap-2 rounded-xl px-3 py-2.5 text-start',
                'text-sm font-medium leading-tight',
                'bg-foreground/[0.04] text-foreground',
                'active:opacity-80',
                'transition-opacity duration-150'
              )}
              title={t('chat.textSelection.title.commentOnSelection')}
              type="button"
            >
              <Icon name="chat-1" className="h-5 w-5 flex-shrink-0" />
              <span className="whitespace-normal hyphens-auto">{t('chat.textSelection.actions.comment')}</span>
            </button>

            <Tooltip>
            <TooltipTrigger asChild>
            <button
              onClick={handleAddToChat}
              className={cn(
                'flex flex-[1_0_auto] items-center gap-2 rounded-xl px-3 py-2.5 text-start',
                'text-sm font-medium leading-tight',
                'bg-[var(--primary-base)] text-[var(--primary-foreground)]',
                'active:opacity-80',
                'transition-opacity duration-150'
              )}
              aria-label={t('chat.textSelection.title.addToCurrentChat')}
              type="button"
            >
              <Icon name="add" className="h-5 w-5 flex-shrink-0" />
              <span className="whitespace-normal hyphens-auto">{t('chat.textSelection.actions.addToInput')}</span>
            </button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={6}><TooltipLabelWithShortcut label={t('chat.textSelection.title.addToCurrentChat')} shortcut={formatShortcutForDisplay(getEffectiveShortcutCombo('add_selection_to_chat', shortcutOverrides), '')} /></TooltipContent>
            </Tooltip>

            {canReadAloud ? (
              <button
                onClick={handleReadAloud}
                className={cn(
                  'flex flex-[1_0_auto] items-center gap-2 rounded-xl px-3 py-2.5 text-start',
                  'text-sm font-medium leading-tight',
                  'bg-foreground/[0.04] text-foreground',
                  'active:opacity-80',
                  'transition-opacity duration-150'
                )}
                title={readAloudLabel}
                type="button"
              >
                <Icon name="volume-up" className={cn('h-5 w-5 flex-shrink-0', isReading && 'text-[var(--primary-text)]')} />
                <span className="whitespace-normal hyphens-auto">
                  {isReading ? t('chat.textSelection.actions.stopReading') : t('chat.textSelection.actions.read')}
                </span>
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-2 [&>button]:flex-[1_1_40%]">
            {currentSessionId ? (
              <button
                onClick={handleAskPialo}
                className={cn(
                  'flex min-w-0 items-center gap-2 rounded-xl px-3 py-2.5 text-start',
                  'text-sm font-medium leading-tight',
                  'bg-foreground/[0.04] text-foreground',
                  'active:opacity-80',
                  'transition-opacity duration-150'
                )}
                title={t('chat.textSelection.title.askPialo')}
                type="button"
              >
                <Icon name="chat-ai-3" className="h-5 w-5 flex-shrink-0" />
                <span className="min-w-0 whitespace-normal">{t('chat.textSelection.actions.askPialo')}</span>
              </button>
            ) : null}

            {approvalButton}
          </div>
        </div>
      </div>,
      document.body
    );
  }

  const menuPortalTarget = (frameSelections
    ? containerRef.current?.closest<HTMLElement>('[data-slot="dialog-content"]')
    : null) ?? document.body;
  return createPortal(
    <div
      ref={menuRef}
      className="app-region-no-drag fixed z-50"
      style={{
        left: position.x,
        top: position.y,
        visibility: anchorVisible ? undefined : 'hidden',
      }}
    >
      {commentMode ? (<>{commentHighlightOverlay}{commentInput}</>) : (
        <div
          className={cn(
            'flex items-center whitespace-nowrap',
            'tr-glass-popover tr-glass-floating rounded-full',
            'p-1',
            'transition-[opacity,transform] duration-200 ease-out',
            isOpening ? 'opacity-0 translate-y-[4px]' : 'opacity-100 translate-y-0'
          )}
        >
          <HoverTooltip label={t('chat.textSelection.title.commentOnSelection')}>
            <button
              onClick={handleOpenComment}
              className={cn(
                'px-3.5 py-1.5 rounded-full',
                'text-sm font-medium',
                'text-foreground',
                'hover:bg-[var(--interactive-hover)]',
                'transition-colors duration-150'
              )}
              type="button"
            >
              {t('chat.textSelection.actions.comment')}
            </button>
          </HoverTooltip>

          {currentSessionId ? (
            <>
              <div className="mx-0.5 h-5 w-px shrink-0 bg-[var(--interactive-border)]" />
              <HoverTooltip label={t('chat.textSelection.title.askPialo')}>
                <button
                  onClick={handleAskPialo}
                  className={cn(
                    'px-3.5 py-1.5 rounded-full',
                    'text-sm font-medium',
                    'text-foreground',
                    'hover:bg-[var(--interactive-hover)]',
                    'transition-colors duration-150'
                  )}
                  type="button"
                >
                  {t('chat.textSelection.actions.askPialo')}
                </button>
              </HoverTooltip>
            </>
          ) : null}

          {approvalButton ? (
            <>
              <div className="mx-0.5 h-5 w-px shrink-0 bg-[var(--interactive-border)]" />
              {approvalButton}
            </>
          ) : null}

          {canReadAloud ? (
            <>
              <div className="mx-0.5 h-5 w-px shrink-0 bg-[var(--interactive-border)]" />
              <HoverTooltip label={readAloudLabel}>
                <button
                  onClick={handleReadAloud}
                  className={cn(
                    'flex h-8 w-8 items-center justify-center rounded-full',
                    isReading ? 'text-[var(--primary-text)]' : 'text-foreground',
                    'hover:bg-[var(--interactive-hover)]',
                    'transition-colors duration-150'
                  )}
                  aria-label={readAloudLabel}
                  type="button"
                >
                  <Icon name="volume-up" className={cn('h-4 w-4', isReading && 'text-[var(--primary-text)]')} />
                </button>
              </HoverTooltip>
            </>
          ) : null}
        </div>
      )}
    </div>,
    menuPortalTarget
  );
};

export const TextSelectionMenu = React.memo(TextSelectionMenuImpl);
