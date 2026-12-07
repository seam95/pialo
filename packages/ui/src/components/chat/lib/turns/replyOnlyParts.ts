import { isSessionNoticePart } from '@/lib/chat/session-notices';
import type { Part } from '@/lib/pi/model';
import { isEmptyTextPart } from '../../message/partUtils';
import { isStandaloneTool } from '../../message/parts/toolRenderUtils';
import { isShownInPlace } from '@/lib/pi/tools';
import { isToolRowShown } from './activityRows';
import type { ChatMessageEntry } from './types';

export const FOLDED_FILES_DIVIDER_PART_ID = '__files__';

export const isReplyOnlyVisibleToolPart = (part: Part, turnCollapsed = false): boolean => (
    part.type === 'tool' && (
        isSessionNoticePart(part)
        || ((isShownInPlace(part.tool, part.state) || (!turnCollapsed && isStandaloneTool(part.tool))) && isToolRowShown(part))
    )
);

export const isReplyOnlyVisiblePart = (part: Part, turnCollapsed = false): boolean => (
    part.type === 'text' ? !isEmptyTextPart(part) : isReplyOnlyVisibleToolPart(part, turnCollapsed)
);

export const hasReplyOnlyContent = (message: ChatMessageEntry): boolean => (
    message.parts.some((part) => part.type === 'file' || isReplyOnlyVisiblePart(part))
);

export const hasReplyOnlyToolRow = (message: ChatMessageEntry): boolean => (
    message.parts.some((part) => isReplyOnlyVisibleToolPart(part, true))
);
