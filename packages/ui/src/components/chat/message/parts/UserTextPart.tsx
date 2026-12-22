import React from 'react';
import type { PromptFileMention } from '@pialo/contracts';
import { cn } from '@/lib/utils';
import { isInvisibleText } from '@/lib/invisibleText';
import type { FilePart, Part } from '@/lib/pi/model';
import {
    collectOpenableAttachmentNames,
    findAttachmentPart,
    isOpenableAttachmentName,
    resolveAttachmentOpenTarget,
} from '@/lib/messages/attachmentPreview';
import type { ToolPopupContent } from '../types';
import { useOpenAttachment } from '../useOpenAttachment';
import { SimpleMarkdownRenderer } from '../../MarkdownRenderer';
import { useUIStore } from '@/stores/useUIStore';
import { selectAvailableSkillsForDirectory, selectCommandsForDirectory, usePiCatalogRevision, type SkillCatalogEntry } from '@/stores/piCatalog';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { getDirectoryForFilePath } from '@/lib/path-utils';
import { hasTextSelectionInside } from '@/lib/textSelection';
import { useI18n } from '@/lib/i18n';
import {
    parseSkillHref,
    type AttachmentCitationLink,
} from '@/lib/messages/inlineMessageLinks';
import { getFileTypeIconHref } from '@/lib/fileTypeIcons';
import { useOptionalThemeSystem } from '@/contexts/useThemeSystem';
import { localLinkTargetForAttachment, prepareUserMarkdownContent, stripLegacyAnswerMarker } from './userTextPartContent';
import { composerCommandNames } from '../../composer/submit/slashCommands';
import { extractTerminalContexts } from '@/lib/messages/terminalContext';
import { readContextPart } from '@/lib/messages/contextParts';
import UserContextPart from './UserContextPart';
import { SessionMentionChipsContext, type SessionMentionChips } from './sessionMentionChips';
import { appOwnOrigins } from '@/lib/router/appOrigins';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';

type PartWithText = Part & { text?: string; content?: string; value?: string };

type UserTextPartProps = {
    part: Part;
    isMobile: boolean;
    messageExpanded: boolean;
    onExpandMessage: () => void;
    partIndex: number;
    onTruncationChange: (partIndex: number, truncated: boolean) => void;
    onCollapsedLinesChange: (partIndex: number, lines: number) => void;
    attachmentFilenames: readonly string[];
    attachmentFiles?: readonly FilePart[];
    onShowPopup?: (content: ToolPopupContent) => void;
    sessionMentionChips?: SessionMentionChips;
};

const NO_SESSION_MENTIONS: SessionMentionChips = new Map();

const EMPTY_ATTACHMENT_LINKS: AttachmentCitationLink[] = [];
const EMPTY_ATTACHMENT_FILES: readonly FilePart[] = [];
const NO_FILE_MENTIONS: readonly PromptFileMention[] = [];

const UserTextPart: React.FC<UserTextPartProps> = ({
    part,
    messageExpanded,
    onExpandMessage,
    partIndex,
    onTruncationChange,
    onCollapsedLinesChange,
    attachmentFilenames,
    attachmentFiles = EMPTY_ATTACHMENT_FILES,
    onShowPopup,
    sessionMentionChips = NO_SESSION_MENTIONS,
}) => {
    const contextPayload = React.useMemo(() => readContextPart(part), [part]);

    const partWithText = part as PartWithText;
    const rawText = partWithText.text;
    const serializedText = stripLegacyAnswerMarker(typeof rawText === 'string' ? rawText : partWithText.content || partWithText.value || '');
    const terminalContextState = React.useMemo(() => extractTerminalContexts(serializedText), [serializedText]);
    const textContent = terminalContextState.visibleText;
    const fileMentions = part.type === 'text' ? part.fileMentions ?? NO_FILE_MENTIONS : NO_FILE_MENTIONS;

    const [isTruncated, setIsTruncated] = React.useState(false);
    const [collapsedLines, setCollapsedLines] = React.useState(1);
    const openContextFile = useUIStore((state) => state.openContextFile);
    const effectiveDirectory = useEffectiveDirectory();
    const catalogRevision = usePiCatalogRevision();
    const skills: SkillCatalogEntry[] = React.useMemo(
        () => {
            void catalogRevision;
            return selectAvailableSkillsForDirectory(effectiveDirectory ?? undefined);
        },
        [catalogRevision, effectiveDirectory],
    );
    const { t } = useI18n();
    const isCollapsed = !messageExpanded;
    const textRef = React.useRef<HTMLDivElement>(null);
    const skillByName = React.useMemo(() => new Map(skills.map((skill) => [skill.name, skill])), [skills]);
    const commandNames = React.useMemo(() => {
        void catalogRevision;
        return composerCommandNames(selectCommandsForDirectory(effectiveDirectory ?? undefined));
    }, [catalogRevision, effectiveDirectory]);
    const themeSystem = useOptionalThemeSystem();
    const themeVariant = themeSystem?.currentTheme.metadata.variant === 'light' ? 'light' : 'dark';
    const allowPopup = Boolean(onShowPopup);
    const openableAttachmentNames = React.useMemo(
        () => collectOpenableAttachmentNames(attachmentFiles, { allowPopup }),
        [allowPopup, attachmentFiles],
    );
    const isOpenableAttachment = React.useCallback(
        (filename: string) => isOpenableAttachmentName(openableAttachmentNames, filename),
        [openableAttachmentNames],
    );
    const attachmentLinks = React.useMemo<Array<AttachmentCitationLink & { localLinkTarget?: 'inline-image' | string }>>(() => (
        attachmentFilenames.length === 0
            ? EMPTY_ATTACHMENT_LINKS
            : attachmentFilenames.map((filename) => {
                const matched = findAttachmentPart(filename, attachmentFiles, { allowPopup });
                return {
                    filename,
                    iconId: getFileTypeIconHref(filename, { themeVariant }).slice(1),
                    openable: isOpenableAttachment(filename),
                    localLinkTarget: localLinkTargetForAttachment(matched),
                };
            })
    ), [allowPopup, attachmentFilenames, attachmentFiles, isOpenableAttachment, themeVariant]);
    const fileMentionLinks = React.useMemo(() => ({
        entries: fileMentions,
        links: new Map(fileMentions.map(({ path }) => [path, {
            filename: path,
            iconId: getFileTypeIconHref(path, { themeVariant }).slice(1),
            openable: true,
        }])),
    }), [fileMentions, themeVariant]);
    const openAttachment = useOpenAttachment(onShowPopup);

    const openAttachmentByName = React.useCallback((key: string | null) => {
        if (key && fileMentionLinks.links.has(key)) {
            openAttachment({ kind: 'file', path: key });
            return;
        }
        const target = resolveAttachmentOpenTarget(
            findAttachmentPart(key, attachmentFiles, { allowPopup }),
            attachmentFiles,
        );
        if (target && (target.kind !== 'popup' || allowPopup)) openAttachment(target);
    }, [allowPopup, attachmentFiles, fileMentionLinks, openAttachment]);

    const openCitedAttachment = React.useCallback((chip: HTMLElement) => {
        openAttachmentByName(chip.getAttribute('data-attachment-open'));
    }, [openAttachmentByName]);

    const openSkill = React.useCallback((name: string) => {
        const skill = skillByName.get(name);
        if (!skill?.path) return;
        openContextFile(effectiveDirectory || getDirectoryForFilePath('', skill.path) || '/', skill.path);
    }, [effectiveDirectory, openContextFile, skillByName]);

    React.useLayoutEffect(() => {
        const el = textRef.current;
        if (!el) return;
        if (messageExpanded) return;

        const checkTruncation = () => {
            setIsTruncated(el.scrollHeight > el.clientHeight);
            setCollapsedLines(el.clientHeight > Number.parseFloat(getComputedStyle(el).lineHeight) * 1.5 ? 2 : 1);
        };

        checkTruncation();
        const initialFrame = window.requestAnimationFrame(checkTruncation);

        const resizeObserver = new ResizeObserver(checkTruncation);
        resizeObserver.observe(el);

        const observeChildren = () => {
            for (const child of Array.from(el.children)) {
                resizeObserver.observe(child);
            }
        };
        observeChildren();

        const mutationObserver = new MutationObserver(() => {
            observeChildren();
            checkTruncation();
        });
        mutationObserver.observe(el, { childList: true, subtree: true });

        return () => {
            window.cancelAnimationFrame(initialFrame);
            mutationObserver.disconnect();
            resizeObserver.disconnect();
        };
    }, [textContent, messageExpanded]);

    React.useLayoutEffect(() => {
        onTruncationChange(partIndex, isTruncated);
    }, [isTruncated, onTruncationChange, partIndex]);

    React.useEffect(() => () => onTruncationChange(partIndex, false), [onTruncationChange, partIndex]);

    const textLines = contextPayload ? 0 : collapsedLines;
    React.useLayoutEffect(() => {
        onCollapsedLinesChange(partIndex, textLines);
        return () => onCollapsedLinesChange(partIndex, 0);
    }, [onCollapsedLinesChange, partIndex, textLines]);

    const handleExpand = React.useCallback(() => {
        setIsTruncated(true);
        onExpandMessage();
    }, [onExpandMessage]);

    const handleClick = React.useCallback((event: React.MouseEvent<HTMLDivElement>) => {
        const target = event.target as HTMLElement | null;

        const citationChip = target?.closest<HTMLElement>('[data-attachment-open]');
        if (citationChip) {
            event.preventDefault();
            event.stopPropagation();
            if (textRef.current && hasTextSelectionInside(textRef.current)) return;
            openCitedAttachment(citationChip);
            return;
        }

        const skillLink = target?.closest<HTMLElement>('[data-skill-name]');
        const skillName = skillLink?.dataset.skillName
            ?? parseSkillHref(target?.closest<HTMLAnchorElement>('a[href]')?.getAttribute('href'));
        if (skillName) {
            event.preventDefault();
            event.stopPropagation();
            openSkill(skillName);
            return;
        }

        const element = textRef.current;
        if (!element) {
            return;
        }

        if (hasTextSelectionInside(element)) {
            return;
        }

        if (!messageExpanded && element.scrollHeight > element.clientHeight) {
            handleExpand();
        }
    }, [messageExpanded, handleExpand, openCitedAttachment, openSkill]);

    const handleKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        if (!(event.target instanceof HTMLElement) || event.target.tagName === 'BUTTON') return;
        if (!event.target.hasAttribute('data-attachment-open')) return;
        event.preventDefault();
        event.stopPropagation();
        openCitedAttachment(event.target);
    }, [openCitedAttachment]);

    const processedMarkdownContent = React.useMemo(() => {
        return prepareUserMarkdownContent({
            textContent,
            skillNames: new Set(skillByName.keys()),
            commandNames,
            attachments: attachmentLinks,
            fileMentions: fileMentionLinks,
            sessionMentions: { chips: sessionMentionChips, origins: appOwnOrigins() },
        });
    }, [attachmentLinks, commandNames, fileMentionLinks, sessionMentionChips, skillByName, textContent]);

    if (contextPayload) {
        return (
            <UserContextPart
                payload={contextPayload}
                attachmentFilenames={attachmentFilenames}
                isOpenableAttachment={isOpenableAttachment}
                onOpenAttachment={openAttachmentByName}
                collapsed={isCollapsed}
                onExpand={onExpandMessage}
            />
        );
    }

    if (isInvisibleText(textContent) && terminalContextState.contexts.length === 0) {
        return null;
    }

    return (
        <div className="relative">
            <div
                className={cn(
                    "break-words font-sans typography-markdown-body",
                    isCollapsed && "line-clamp-2 max-h-[2lh]",
                    isTruncated && !messageExpanded && "cursor-pointer"
                )}
                data-user-text-part={part.id}
                data-user-message-collapsed={isCollapsed ? '' : undefined}
                ref={textRef}
                onClick={handleClick}
                onKeyDown={handleKeyDown}
            >
                <SessionMentionChipsContext.Provider value={sessionMentionChips}>
                    <SimpleMarkdownRenderer
                        singleTilde={false}
                        content={processedMarkdownContent}
                        className="[&_.markdown-content>*:first-child]:mt-0 [&_.markdown-content>*:last-child]:mb-0"
                        disableLinkSafety
                        enableFileReferences={false}
                        literalText
                    />
                </SessionMentionChipsContext.Provider>
            </div>
            {terminalContextState.contexts.length > 0 ? (
                <div className="mt-2 space-y-1.5">
                    {terminalContextState.contexts.map((context, index) => (
                        <details key={`${context.terminalLabel}-${context.startLine}-${index}`} className="tr-tile rounded-md px-2 py-1.5 text-xs">
                            <summary className="cursor-pointer text-muted-foreground">
                                {t('chat.message.terminalContext', { terminal: context.terminalLabel, start: context.startLine, end: context.endLine })}
                            </summary>
                            <ScrollableOverlay as="pre" outerClassName="mt-2 max-h-48" className="whitespace-pre-wrap font-mono text-[var(--surface-foreground)]" disableHorizontal>{context.text}</ScrollableOverlay>
                        </details>
                    ))}
                </div>
            ) : null}
        </div>
    );
};

export default React.memo(UserTextPart);
