import type { Root, RootContent } from 'mdast';
import type { PromptFileMention } from '@pialo/contracts';
import { attachmentBasename } from '@/lib/attachmentIdentity';
import { isInvisibleText } from '@/lib/invisibleText';
import { canOpenAttachmentPart, findAttachmentPart, isInlineImageAttachment } from '@/lib/messages/attachmentPreview';
import { readContextPart } from '@/lib/messages/contextParts';
import { extractTerminalContexts } from '@/lib/messages/terminalContext';
import type { FilePart, Part } from '@/lib/pi/model';
import { normalizeDroppedPath } from '../../composer/attachments/filePaths';
import { isEmptyTextPart } from '../partUtils';
import remarkParse from 'remark-parse';
import { defaultRemarkPlugins } from 'streamdown';
import { unified } from 'unified';
import { markdownMath, remarkLiteralText } from '../../markdown/streamdownPlugins';
import {
    CHIP_TRAILING_PUNCTUATION,
    buildAttachmentHref,
    buildCommandHref,
    buildSkillHref,
    type AttachmentCitationLink,
} from '@/lib/messages/inlineMessageLinks';
import { findSessionLinks, sessionLinkKey } from '@/lib/sessionLinks';
import { findAttachmentCitationRanges, findLocalFileLinks, findPromptFileMentionRanges } from '../../attachmentCitations';
import { filterKnownTokens, scanSkillMentions } from '../../composer/language/prefixTokens';
import type { SessionMentionChips } from './sessionMentionChips';

const LEGACY_ANSWER_MARKER = /<!--pialo-ui-block-answer:([\s\S]*?)-->/g;

export function stripLegacyAnswerMarker(text: string): string {
    return text.replace(LEGACY_ANSWER_MARKER, '').replace(/\n{3,}/g, '\n\n').trimEnd();
}

const FENCED_CODE_SEGMENT_PATTERN = /(```[\s\S]*?```|~~~[\s\S]*?~~~)/g;

const mapNonFencedSegments = (markdown: string, mapSegment: (segment: string) => string): string => {
    return markdown
        .split(FENCED_CODE_SEGMENT_PATTERN)
        .map((segment, index) => (index % 2 === 1 ? segment : mapSegment(segment)))
        .join('');
};

const escapeMarkdownLinkText = (text: string): string => text.replace(/[\\`*_~[\]]/g, '\\$&');

const joinTrailing = (text: string, at: number): string => (CHIP_TRAILING_PUNCTUATION.test(text.slice(at, at + 8)) ? '\u2060' : '');

const normalizeAttachmentKey = (filename: string): string => attachmentBasename(filename).trim().toLowerCase();

const normalizeFilePathKey = (path: string): string => path.replace(/\\/g, '/').trim();

const localLinkMatchesAttachment = (
    linkPath: string,
    attachment: { openable?: boolean; localLinkTarget?: 'inline-image' | string },
): boolean => {
    if (!attachment.openable || !attachment.localLinkTarget) return false;
    if (attachment.localLinkTarget === 'inline-image') return true;
    return normalizeFilePathKey(linkPath) === attachment.localLinkTarget;
};

const isInRanges = (position: number, ranges: ReadonlyArray<[number, number]>): boolean => (
    ranges.some(([start, end]) => position >= start && position < end)
);

const findAttachmentMatchesInText = (
    text: string,
    attachmentsByKey: ReadonlyMap<string, { openable?: boolean; localLinkTarget?: 'inline-image' | string }>,
): Array<{ start: number; end: number; key: string; path?: string }> => {
    if (attachmentsByKey.size === 0 || !text.includes('[')) return [];
    const literalRanges = literalSourceRanges(text, false);
    const knownKeys = [...attachmentsByKey.keys()];
    const citations = findAttachmentCitationRanges(text, knownKeys).flatMap((range) => {
        if (isInRanges(range.start, literalRanges)) return [];
        if (text[range.start - 1] === '!') return [];
        if (text[range.end] === '[' || text[range.end] === ':') return [];
        return [{ ...range, key: text.slice(range.start + 1, range.end - 1).trim().toLowerCase() }];
    });
    const localLinks = findLocalFileLinks(text).flatMap((range) => {
        if (isInRanges(range.start, literalRanges)) return [];
        if (text[range.start - 1] === '!') return [];
        const key = range.name.trim().toLowerCase();
        const attachment = attachmentsByKey.get(key);
        if (!attachment || !localLinkMatchesAttachment(range.path, attachment)) return [];
        return [{ start: range.start, end: range.end, key, path: range.path }];
    });
    return [...citations, ...localLinks];
};

const withAttachmentCitations = (
    segment: string,
    attachments: ReadonlyArray<AttachmentCitationLink & { localLinkTarget?: 'inline-image' | string }>,
    fileMentions: { entries: readonly PromptFileMention[]; links: ReadonlyMap<string, AttachmentCitationLink> } | undefined,
): string => {
    if (attachments.length === 0 && !fileMentions?.entries.length) return segment;
    const byName = new Map(attachments.map((attachment) => [normalizeAttachmentKey(attachment.filename), attachment]));
    const attachmentMatches = findAttachmentMatchesInText(segment, byName).map(({ start, end, key }) => ({
        start,
        end,
        link: byName.get(key),
    }));
    const mentions = fileMentions ? findPromptFileMentionRanges(segment, fileMentions.entries).map((range) => ({
        ...range,
        link: fileMentions.links.get(range.path),
    })) : [];
    const literalRanges = mentions.length ? literalSourceRanges(segment, true) : [];
    const ranges = [...attachmentMatches, ...mentions.filter(({ start }) => !isInRanges(start, literalRanges))];
    ranges.sort((left, right) => left.start - right.start);
    let output = '';
    let cursor = 0;
    for (const { start, end, link } of ranges) {
        if (!link || start < cursor) continue;
        output += segment.slice(cursor, start);
        output += `[${escapeMarkdownLinkText(attachmentBasename(link.filename))}](${buildAttachmentHref(link)})${joinTrailing(segment, end)}`;
        cursor = end;
    }
    return output + segment.slice(cursor);
};

const withSessionMentionLinks = (
    segment: string,
    mentions: { chips: SessionMentionChips; origins: readonly string[] } | undefined,
): string => {
    if (!mentions || mentions.chips.size === 0) return segment;
    const codeSpans = [...segment.matchAll(/(`+)[\s\S]*?\1/g)].map((match) => [match.index, match.index + match[0].length]);
    let output = '';
    let cursor = 0;
    for (const range of findSessionLinks(segment, mentions.origins)) {
        const chip = mentions.chips.get(sessionLinkKey(range.target));
        if (!chip) continue;
        if (segment.slice(Math.max(0, range.start - 2), range.start) === '](' || segment[range.start - 1] === '<') continue;
        if (codeSpans.some(([start, end]) => range.start >= start && range.start < end)) continue;
        output += segment.slice(cursor, range.start);
        const destination = range.link.replace(/[\\<>]/g, (char) => encodeURIComponent(char));
        output += `[${escapeMarkdownLinkText(chip.label)}](<${destination}>)${joinTrailing(segment, range.end)}`;
        cursor = range.end;
    }
    return output + segment.slice(cursor);
};

// external: https://spec.commonmark.org/0.31.2/#soft-line-breaks Preserve user newlines outside fenced code as hard breaks.
const applyHardLineBreaks = (markdown: string): string => {
    return mapNonFencedSegments(markdown, (segment) => segment.replace(/ *\n/g, '  \n'));
};

const LONE_LIST_MARKER_PATTERN = /^\s*([+*-])\s*$/;

const literalSourceParser = unified().use(remarkParse).use(remarkLiteralText).use([defaultRemarkPlugins.gfm, markdownMath.remarkPlugin]);
const LITERAL_SOURCE_NODES: ReadonlySet<string> = new Set(['code', 'inlineCode', 'math', 'inlineMath', 'image', 'definition']);

const literalSourceRanges = (markdown: string, preserveLinks = false): Array<[number, number]> => {
    const ranges: Array<[number, number]> = [];
    const walk = (node: Root | RootContent): void => {
        const start = node.position?.start.offset;
        const end = node.position?.end.offset;
        if (start === undefined || end === undefined) return;
        if (LITERAL_SOURCE_NODES.has(node.type) || (node.type === 'link' && (preserveLinks || markdown[start] !== '['))) {
            ranges.push([start, end]);
            return;
        }
        if ('children' in node) node.children.forEach(walk);
        if (node.type === 'link') ranges.push([node.children.at(-1)?.position?.end.offset ?? start + 1, end]);
    };
    walk(literalSourceParser.parse(markdown));
    return ranges;
};

const doubleBackslashRuns = (text: string): string => text.replace(/\\+(?=[.?])/g, (run) => run + run);

// external: https://spec.commonmark.org/0.31.2/#backslash-escapes Double prose backslashes only before dot and question mark; preserve code, math and intentional escapes.
const escapeBackslashesBeforePunctuation = (text: string): string => {
    if (!/\\[.?]/.test(text)) return text;
    let output = '';
    let cursor = 0;
    for (const [start, end] of literalSourceRanges(text)) {
        output += doubleBackslashRuns(text.slice(cursor, start)) + text.slice(start, end);
        cursor = end;
    }
    return output + doubleBackslashRuns(text.slice(cursor));
};

const withSkillLinks = (segment: string, skillNames: ReadonlySet<string>): string => {
    const tokens = filterKnownTokens(
        scanSkillMentions(segment),
        skillNames,
        'exact',
    );
    if (tokens.length === 0) return segment;

    let output = '';
    let cursor = 0;
    for (const token of tokens) {
        output += segment.slice(cursor, token.start);
        const label = segment.startsWith('/skill:', token.start)
            ? segment.slice(token.start, token.end)
            : `/${token.name}`;
        output += `[${escapeMarkdownLinkText(label)}](${buildSkillHref(token.name)})${joinTrailing(segment, token.end)}`;
        cursor = token.end;
    }
    return output + segment.slice(cursor);
};

export const localLinkTargetForAttachment = (
    file: Pick<FilePart, 'mime' | 'url'> | undefined,
): 'inline-image' | string | undefined => {
    if (!file?.url) return undefined;
    if (isInlineImageAttachment(file)) return 'inline-image';
    if (file.url.toLowerCase().startsWith('file://')) {
        const path = normalizeDroppedPath(file.url);
        return path ? normalizeFilePathKey(path) : undefined;
    }
    return undefined;
};

const LEADING_COMMAND_PATTERN = /^(\s*)\/([A-Za-z0-9][A-Za-z0-9_-]*)(?=\s|$)/;

const NO_COMMANDS: ReadonlySet<string> = new Set();

const withLeadingCommandLink = (text: string, commandNames: ReadonlySet<string>): string => {
    const match = LEADING_COMMAND_PATTERN.exec(text);
    if (!match) return text;
    const name = match[2].toLowerCase();
    if (!commandNames.has(name)) return text;
    const start = match[1].length;
    const end = start + 1 + match[2].length;
    return `${text.slice(0, start)}[${text.slice(start, end)}](${buildCommandHref(name)})${text.slice(end)}`;
};

export const prepareUserMarkdownContent = ({
    textContent,
    skillNames,
    commandNames = NO_COMMANDS,
    attachments = [],
    fileMentions,
    sessionMentions,
}: {
    textContent: string;
    skillNames: ReadonlySet<string>;
    commandNames?: ReadonlySet<string>;
    attachments?: ReadonlyArray<AttachmentCitationLink & { localLinkTarget?: 'inline-image' | string }>;
    fileMentions?: { entries: readonly PromptFileMention[]; links: ReadonlyMap<string, AttachmentCitationLink> };
    sessionMentions?: { chips: SessionMentionChips; origins: readonly string[] };
}): string => {
    const loneListMarker = LONE_LIST_MARKER_PATTERN.exec(textContent);
    if (loneListMarker) return `\\${loneListMarker[1]}`;

    const escaped = withLeadingCommandLink(escapeBackslashesBeforePunctuation(textContent), commandNames);
    const withSessions = mapNonFencedSegments(escaped, (segment) => withSessionMentionLinks(segment, sessionMentions));
    let content = withAttachmentCitations(withSessions, attachments, fileMentions);

    content = mapNonFencedSegments(content, (segment) => withSkillLinks(segment, skillNames));

    return applyHardLineBreaks(content);
};

const VISIBLE_COMMENT_CONTEXT_KINDS = new Set(['code-comment', 'chat-quote', 'file-quote']);

export const filterUncitedUserFiles = (
    parts: readonly Part[],
    options?: { allowPopup?: boolean },
): FilePart[] => {
    const fileParts = parts.filter((part): part is FilePart => part.type === 'file');
    if (fileParts.length === 0) return [];

    const openableFiles = fileParts.filter((part) => Boolean(part.url));
    const attachmentsByKey = new Map<string, { openable: boolean; localLinkTarget?: 'inline-image' | string }>();
    for (const part of fileParts) {
        if (!part.filename) continue;
        const key = normalizeAttachmentKey(part.filename);
        if (attachmentsByKey.has(key)) continue;
        const resolved = findAttachmentPart(part.filename, openableFiles, options) ?? part;
        attachmentsByKey.set(key, {
            openable: canOpenAttachmentPart(resolved, options),
            localLinkTarget: localLinkTargetForAttachment(resolved),
        });
    }
    if (attachmentsByKey.size === 0) return fileParts;

    const citedFiles = new Set<FilePart>();
    const markCitedKey = (key: string) => {
        const target = findAttachmentPart(key, openableFiles, options)
            ?? findAttachmentPart(key, fileParts, options);
        if (target) citedFiles.add(target);
    };

    const knownList = [...attachmentsByKey.keys()];
    for (const part of parts) {
        if (part.type !== 'text' || isEmptyTextPart(part)) continue;
        const contextPayload = readContextPart(part);
        if (contextPayload) {
            if (VISIBLE_COMMENT_CONTEXT_KINDS.has(contextPayload.kind) && 'text' in contextPayload) {
                const commentText = contextPayload.text.trim();
                if (commentText) {
                    for (const range of findAttachmentCitationRanges(commentText, knownList)) {
                        markCitedKey(commentText.slice(range.start + 1, range.end - 1).trim().toLowerCase());
                    }
                }
            }
            continue;
        }
        const rawText = part.text;
        if (typeof rawText !== 'string' || !rawText) continue;
        const visibleText = extractTerminalContexts(stripLegacyAnswerMarker(rawText)).visibleText;
        if (isInvisibleText(visibleText)) continue;
        for (const match of findAttachmentMatchesInText(visibleText, attachmentsByKey)) {
            markCitedKey(match.key);
        }
    }

    if (citedFiles.size === 0) return fileParts;
    return fileParts.filter((part) => !citedFiles.has(part));
};
