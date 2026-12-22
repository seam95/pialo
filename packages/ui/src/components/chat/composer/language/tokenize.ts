
import { findAttachmentCitationRanges } from '../../attachmentCitations';
import { highlightFencedCode } from '../../composerCodeHighlight';
import {
    mentionRangesToHighlightRanges,
    tokenizeMarkdown,
    type HighlightRange,
    type MentionRange,
} from '../../composerHighlight';
import { classifyMention, scanMentions } from './mentions';
import { pathHighlightRanges } from './paths';
import { filterKnownTokens, scanPrefixTokens, scanSkillMentions } from './prefixTokens';

export type ComposerChipTarget =
    | { kind: 'attachment'; filename: string }
    | { kind: 'path'; path: string }
    | { kind: 'link'; url: string };

export interface ComposerLanguageContext {
    inputMode: 'normal' | 'shell';
    confirmedMentions: ReadonlySet<string>;
    confirmedMentionsRevision?: number;
    mentionDismissal?: { dismiss: (name: string) => void; hint: string };
    knownSlashNames: ReadonlySet<string>;
    attachmentFilenames: readonly string[];
    pendingAttachmentFilenames?: ReadonlySet<string>;
    missingAttachments?: { names: readonly string[]; title: string };
    onChipOpen?: (target: ComposerChipTarget) => void;
    knownSkillNames?: ReadonlySet<string>;
    fileIconVariant?: 'light' | 'dark';
    sessionLinkChips?: ReadonlyMap<string, { label: string; title: string; iconHref: string }>;
    sessionLinkOrigins?: readonly string[];
    referenceLinkChips?: ReadonlyMap<string, { label: string; title: string; iconHref: string }>;
}

export function tokenizeMentions(
    text: string,
    context: Pick<ComposerLanguageContext, 'confirmedMentions'>,
): MentionRange[] {
    const ranges: MentionRange[] = [];
    for (const token of scanMentions(text, context.confirmedMentions)) {
        const kind = classifyMention(token.name, context);
        if (kind) ranges.push({ start: token.start, end: token.end, kind });
    }
    return ranges;
}

export type ComposerSkillToken = ReturnType<typeof scanSkillMentions>[number];

export type ComposerTokenScan = {
    ranges: HighlightRange[];
    mentions: MentionRange[];
    skills: ComposerSkillToken[];
};

export function tokenizeComposerWithTokens(
    text: string,
    context: ComposerLanguageContext,
): ComposerTokenScan {
    if (!text || context.inputMode === 'shell') return { ranges: [], mentions: [], skills: [] };

    const mentions = tokenizeMentions(text, context);
    const ranges: HighlightRange[] = [
        ...tokenizeMarkdown(text),
        ...highlightFencedCode(text),
        ...mentionRangesToHighlightRanges(mentions),
        ...pathHighlightRanges(text),
    ];

    for (const token of filterKnownTokens(scanPrefixTokens(text, '/'), context.knownSlashNames)) {
        ranges.push({ start: token.start, end: token.end, style: 'mentionCommand' });
    }

    const skills = context.knownSkillNames
        ? filterKnownTokens(scanSkillMentions(text), context.knownSkillNames)
        : [];
    for (const token of skills) {
        ranges.push({ start: token.start, end: token.end, style: 'mentionCommand' });
    }

    if (context.attachmentFilenames.length > 0 && text.includes('[')) {
        for (const range of findAttachmentCitationRanges(text, [...context.attachmentFilenames])) {
            ranges.push({ ...range, style: 'mentionFile' });
        }
    }

    return { ranges, mentions, skills };
}

export function tokenizeComposer(
    text: string,
    context: ComposerLanguageContext,
): HighlightRange[] {
    return tokenizeComposerWithTokens(text, context).ranges;
}
