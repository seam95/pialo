import type React from 'react';
import type { Part } from '@/lib/pi/model';
import type { PromptOrigin } from '@/lib/chat/prompt-origin';
import type { StreamPhase, ToolPopupContent } from '../types';
import type { TurnGroupingContext } from '../../lib/turns/types';

export interface MessageBodyProps {
    sessionId?: string;
    entryId?: string;
    messageId: string;
    parts: Part[];
    messageParts?: Part[];
    readOnly?: boolean;
    isUser: boolean;
    isMessageCompleted: boolean;
    messageFinish?: string;
    messageCompletedAt?: number;
    messageCreatedAt?: number;


    isMobile: boolean;
    alwaysShowActions?: boolean;
    hasTouchInput?: boolean;
    copiedCode: string | null;
    onCopyCode: (code: string) => void;
    expandedTools: Set<string>;
    onToggleTool: (toolId: string) => void;
    onShowPopup: (content: ToolPopupContent) => void;
    streamPhase: StreamPhase;
    allowAnimation: boolean;
    shouldShowHeader?: boolean;
    hasTextContent?: boolean;
    onCopyMessage?: () => void | boolean | Promise<void | boolean>;
    onEditMessage?: () => void;
    onRevertMessage?: () => void;
    onCopyTurn?: () => Promise<boolean>;
    copiedMessage?: boolean;
    onCopyLink?: () => void;
    onSelectMessages?: () => void;
    showReasoningTraces?: boolean;
    turnGroupingContext?: TurnGroupingContext;
        errorMessage?: string;
    errorResponseBody?: string;
    userMessagePart?: 'bubble' | 'actions';
    contextPinned?: boolean;
    contextPinPending?: boolean;
    onToggleContextPin?: () => void;
    footerProviderID?: string | null;
    footerModelName?: string;
    footerVariant?: string;
    extraActions?: MessageExtraAction[];
    promptOrigin?: PromptOrigin;
}

export type MessageExtraAction = {
    id: string;
    label: string;
    icon: React.ReactNode;
    onSelect: () => void;
};
