import React from 'react';
import { toolDisplayStyles } from '@/lib/typography';
import { cn } from '@/lib/utils';

const TOOL_ROW_TEXT_CLASS = '!text-[length:var(--text-meta)] !leading-5 tracking-normal';
export const TOOL_ROW_TITLE_CLASS = cn('typography-meta font-normal', TOOL_ROW_TEXT_CLASS);
export const TOOL_ROW_DESCRIPTION_CLASS = cn('typography-meta', TOOL_ROW_TEXT_CLASS);
export const TOOL_ROW_COMMAND_CLASS = cn('typography-micro font-mono', '!text-[length:var(--text-micro)] !leading-5 tracking-normal');
export const TOOL_ROW_ICON_CLASS = 'h-3.5 w-3.5 flex-shrink-0';

export const TOOL_COLLAPSED_CUSTOM_STYLE: React.CSSProperties = {
    ...toolDisplayStyles.getCollapsedStyles(),
    padding: 0,
    overflow: 'visible',
};

export const CODE_TAG_PROPS = { style: { background: 'transparent', backgroundColor: 'transparent' } };

export const TOOL_ERROR_ICON_STYLE: React.CSSProperties = { color: 'var(--status-error)' };
export const TOOL_NORMAL_ICON_STYLE: React.CSSProperties = { color: 'var(--activity-row-icon-color, var(--tools-icon))' };
export const TOOL_ERROR_TITLE_STYLE: React.CSSProperties = { color: 'var(--status-error)' };
export const TOOL_NORMAL_TITLE_STYLE: React.CSSProperties = { color: 'var(--activity-row-title-color, var(--tools-description))' };
