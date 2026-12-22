import type { IconName } from '@/components/icon/icons';
import type { useI18n } from '@/lib/i18n';
import type { LiveActivitySummary } from '../lib/turns/liveActivitySummary';

export const fileBaseName = (filePath: string): string => {
    const normalized = filePath.replace(/\\/g, '/');
    const slash = normalized.lastIndexOf('/');
    return slash >= 0 ? normalized.slice(slash + 1) : normalized;
};

export const resolveActivityGroupIcon = (summary: LiveActivitySummary): IconName => {
    if (summary.files > 0) return 'pencil';
    if (summary.commands > 0) return 'terminal-box';
    if (summary.explored || summary.researched) return 'search';
    if (
        summary.toolCalls === 0
        && summary.subagents === 0
        && summary.pages === 0
        && summary.notices === 0
        && summary.intermediateReplies === 0
    ) {
        return 'brain';
    }
    return 'stack';
};

type Translate = ReturnType<typeof useI18n>['t'];

export interface FormattedLiveActivityLabels {
    readonly fileLabel: string | null;
    readonly details: string;
    readonly accessibleLabel: string;
}

export const formatLiveActivityLabels = (
    summary: LiveActivitySummary,
    t: Translate,
    options?: { isThinking?: boolean },
): FormattedLiveActivityLabels => {
    const fileLabel = summary.files > 0
        ? t(summary.files === 1 ? 'chat.liveActivity.changedFile' : 'chat.liveActivity.changedFiles', { count: summary.files })
        : null;
    let details = [
        summary.commands > 0
            ? t(summary.commands === 1 ? 'chat.liveActivity.ranCommand' : 'chat.liveActivity.ranCommands', { count: summary.commands })
            : null,
        summary.explored ? t('chat.liveActivity.explored') : null,
        summary.researched ? t('chat.liveActivity.researched') : null,
        summary.subagents > 0
            ? t(summary.subagents === 1 ? 'chat.liveActivity.usedSubagent' : 'chat.liveActivity.usedSubagents', { count: summary.subagents })
            : null,
        summary.pages > 0
            ? t(summary.pages === 1 ? 'chat.liveActivity.page' : 'chat.liveActivity.pages', { count: summary.pages })
            : null,
        summary.notices > 0
            ? t(summary.notices === 1 ? 'chat.liveActivity.notice' : 'chat.liveActivity.notices', { count: summary.notices })
            : null,
    ].filter(Boolean).join(' · ');

    if (!details && !fileLabel) {
        details = summary.toolCalls > 0
            ? t('chat.liveActivity.toolCalls', { count: summary.toolCalls })
            : summary.intermediateReplies > 0
                ? t(summary.intermediateReplies === 1 ? 'chat.liveActivity.intermediateReply' : 'chat.liveActivity.intermediateReplies', { count: summary.intermediateReplies })
                : t(options?.isThinking ? 'chat.reasoningTrace.thinking' : 'chat.reasoningTrace.thought');
    }

    const accessibleLabel = [t('chat.liveActivity.title'), fileLabel, details].filter(Boolean).join(' ');
    return { fileLabel, details, accessibleLabel };
};
