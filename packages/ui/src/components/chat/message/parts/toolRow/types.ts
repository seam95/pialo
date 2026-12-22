import type { BackgroundCommandOutputPage } from '@pialo/contracts';
import type { FilePart, Metadata, ToolInput, ToolPart as ToolPartType, ToolState as ToolStateUnion } from '@/lib/pi/model';
import type { ToolPopupContent } from '../../types';

export type ToolJsonViewMode = 'summary' | 'formatted' | 'raw';

export type ToolStateWithMetadata = ToolStateUnion & { metadata?: Metadata; input?: ToolInput; output?: string; error?: string; time?: { start: number; end?: number }; attachments?: Array<FilePart> };

export interface ToolPartProps {
    part: ToolPartType;
    isExpanded: boolean;
    onToggle: (toolId: string) => void;
    isMobile: boolean;
    alwaysShowActions?: boolean;
    onShowPopup?: (content: ToolPopupContent) => void;
    animateTailText?: boolean;
    failureReason?: string;
}

export const toolRowStatusKeys = {
    running: 'chat.toolPart.background.label',
    background: 'chat.toolPart.background.label',
    stopped: 'chat.toolPart.background.stoppedLabel',
    exited: 'chat.toolPart.background.completed',
    failed: 'chat.toolPart.background.failed',
    unknown: 'chat.toolPart.background.unavailable',
} as const;

export type BackgroundLogControls = {
    sessionId: string;
    commandId: string;
    page?: BackgroundCommandOutputPage;
    legacyTruncated: boolean;
    following: boolean;
    loadingEarlier: boolean;
    error: boolean;
    atCardLimit: boolean;
    onLoadEarlier: () => void;
    onFollowLatest: () => void;
    onRetry: () => void;
};

export type ToolRowHeader = {
    label?: keyof typeof toolRowStatusKeys;
    durationUnknown?: boolean;
    stop?: { onStop: () => void; ariaLabel: string; pending?: boolean };
    command?: string;
    backgroundLog?: BackgroundLogControls;
};
