import type { useI18n } from '@/lib/i18n';
import type { useComposerSessionScope } from './useComposerSessionScope';
import type { useComposerPreferences } from './useComposerPreferences';
import type { useComposerLargePasteScope } from './useComposerLargePasteScope';
import type { useComposerEditorState } from './useComposerEditorState';
import type { useComposerDraftText } from './useComposerDraftText';
import type { useComposerAttachmentWork } from './useComposerAttachmentWork';
import React from 'react';
import { getChatDraftIdentityKey } from '@/lib/chatDraftPersistence';
import { toast } from '@/components/ui';
import { loadSessionLinkReference, sessionReferenceKey, sessionReferencesInText, type SessionReference } from '../../composer/sessionReferences';
import { PastedSessionIds, sessionLinkOverPastedId, type PastedSessionIdRange } from '../../composer/pastedSessionIds';
import { findSessionLinks, sessionLinkKey, type SessionLinkTarget } from '@/lib/sessionLinks';
import { sessionMentionChip } from '@/lib/messages/sessionMentionChip';
import { appOwnOrigins } from '@/lib/router/appOrigins';
import { selectCommandsForComposer, selectAvailableSkillsForDirectory } from '@/stores/piCatalog';
import { useComposerConfigDirectory } from '@/hooks/useComposerConfigDirectory';
import { readDraftAttachmentNames, rememberDraftAttachmentNames } from '@/lib/draftAttachmentNames';
import { dismissMention } from '../../composer/language/mentions';
import { composerCommandNames } from '../../composer/submit/slashCommands';
import { type ComposerChipTarget, type ComposerLanguageContext } from '../../composer/language/tokenize';
import { useComposerTextEffect } from '../../composer/state/composerText';
import { useStableHandler } from './useStableHandler';

const EMPTY_COMPOSER_SKILLS: [] = [];

type Dependencies = {
    sessionScope: Pick<ReturnType<typeof useComposerSessionScope>, 'currentDirectory' | 'attachedFiles' | 'chatDraftIdentity' | 'currentSessionDirectoryForSync' | 'inputMode'>;
    i18n: Pick<ReturnType<typeof useI18n>, 't'>;
    draftText: Pick<ReturnType<typeof useComposerDraftText>, 'composerText' | 'confirmedMentionsRef'>;
    editorState: Pick<ReturnType<typeof useComposerEditorState>, 'composerRef'>;
    attachmentWork: Pick<ReturnType<typeof useComposerAttachmentWork>, 'pendingPastedAttachmentFilenamesRef'>;
    preferences: Pick<ReturnType<typeof useComposerPreferences>, 'isMobile' | 'currentTheme'>;
    largePasteScope: Pick<ReturnType<typeof useComposerLargePasteScope>, 'largeTextPasteScopeRef'>;
};

export function useComposerLanguage({
    sessionScope, i18n, draftText, editorState, attachmentWork, preferences, largePasteScope,
}: Dependencies) {
    const {
        currentDirectory, attachedFiles,
        chatDraftIdentity, currentSessionDirectoryForSync: _currentSessionDirectoryForSync, inputMode,
    } = sessionScope;
    const { t } = i18n;
    const { composerText, confirmedMentionsRef } = draftText;
    const { composerRef } = editorState;
    const { pendingPastedAttachmentFilenamesRef } = attachmentWork;
    const { isMobile: _isMobile, currentTheme } = preferences;
    const { largeTextPasteScopeRef } = largePasteScope;

    const commandsTarget = useComposerConfigDirectory(currentDirectory);

    const availableSkills = commandsTarget?.status === 'pending'
        ? EMPTY_COMPOSER_SKILLS
        : selectAvailableSkillsForDirectory();

    const availableCommands = selectCommandsForComposer();

    const knownSlashNames = React.useMemo(
        () => composerCommandNames(availableCommands),
        [availableCommands],
    );

    const knownSkillNames = React.useMemo(
        () => new Set(availableSkills.map((skill) => skill.name.toLowerCase())),
        [availableSkills],
    );

    const attachmentFilenames = React.useMemo(
        () => attachedFiles.map((file) => file.filename),
        [attachedFiles],
    );

    const chatDraftIdentityKey = chatDraftIdentity ? getChatDraftIdentityKey(chatDraftIdentity) : null;

    const chatDraftIdentityKeyRef = React.useRef(chatDraftIdentityKey);

    chatDraftIdentityKeyRef.current = chatDraftIdentityKey;

    React.useEffect(() => {
        if (chatDraftIdentity) rememberDraftAttachmentNames(chatDraftIdentity, attachmentFilenames);
        // oxlint-disable-next-line react-hooks/exhaustive-deps
    }, [attachmentFilenames, chatDraftIdentityKey]);

    const missingAttachmentNames = React.useMemo(() => {
        if (!chatDraftIdentity) return [];
        const present = new Set(attachmentFilenames.map((name) => name.toLowerCase()));
        return readDraftAttachmentNames(chatDraftIdentity).filter((name) => !present.has(name.toLowerCase()));
        // oxlint-disable-next-line react-hooks/exhaustive-deps
    }, [attachmentFilenames, chatDraftIdentityKey]);

    const [sessionMentions, setSessionMentions] = React.useState<ReadonlyMap<string, SessionReference>>(() => new Map());

    const sessionMentionsRef = React.useRef(sessionMentions);

    React.useLayoutEffect(() => {
        sessionMentionsRef.current = sessionMentions;
    }, [sessionMentions]);

    const rememberSessionMentions = React.useCallback((references: readonly SessionReference[]) => {
        if (references.length === 0) return;
        const next = new Map(sessionMentionsRef.current);
        for (const reference of references) next.set(sessionReferenceKey(reference), reference);
        sessionMentionsRef.current = next;
        setSessionMentions(next);
    }, []);

    const sessionLinkOrigins = React.useMemo(() => appOwnOrigins(), []);

    const attemptedSessionLinksRef = React.useRef(new Set<string>());

    const resolveSessionLinks = React.useCallback(async (targets: readonly SessionLinkTarget[], announce: boolean) => {
        const pending = targets.filter((target) => !sessionMentionsRef.current.has(sessionLinkKey(target)));
        if (pending.length === 0) return;
        for (const target of pending) attemptedSessionLinksRef.current.add(sessionLinkKey(target));
        const results = await Promise.allSettled(pending.map((target) => loadSessionLinkReference(target)));
        const resolved = results.flatMap((result) => (result.status === 'fulfilled' && result.value ? [result.value] : []));
        rememberSessionMentions(resolved);
        if (announce && resolved.length < pending.length) toast.error(t('chat.sessionReference.unavailable'));
    }, [rememberSessionMentions, t]);

    useComposerTextEffect(composerText, (message) => {
        const pending = findSessionLinks(message, sessionLinkOrigins)
            .map((range) => range.target)
            .filter((target) => !attemptedSessionLinksRef.current.has(sessionLinkKey(target)));
        if (pending.length > 0) void resolveSessionLinks(pending, false);
    }, [resolveSessionLinks, sessionLinkOrigins]);

    const sessionMentionReadRef = React.useRef(false);

    const readSessionMentionsBeforeSend = React.useCallback(async (text: string): Promise<boolean> => {
        const pending = findSessionLinks(text, sessionLinkOrigins)
            .map((range) => range.target)
            .filter((target) => !sessionMentionsRef.current.has(sessionLinkKey(target)));
        if (pending.length === 0) return true;
        if (sessionMentionReadRef.current) return false;
        sessionMentionReadRef.current = true;
        try {
            await resolveSessionLinks(pending, true);
        } finally {
            sessionMentionReadRef.current = false;
        }
        return true;
    }, [resolveSessionLinks, sessionLinkOrigins]);

    const [pastedSessionIds] = React.useState(() => new PastedSessionIds());

    const linkPastedSessionId = useStableHandler(async (range: PastedSessionIdRange) => {
        const scope = largeTextPasteScopeRef.current;
        const reference = await loadSessionLinkReference({ sessionId: range.sessionId, messageId: null }).catch(() => null);
        const followed = pastedSessionIds.settle(range);
        const editor = composerRef.current;
        if (!reference || !followed || !editor || scope !== largeTextPasteScopeRef.current) return;
        const replacement = sessionLinkOverPastedId(editor.getValue(), range, editor.getSelection(), sessionLinkOrigins);
        if (!replacement) return;
        rememberSessionMentions([reference]);
        editor.replaceRange(range.from, range.to, replacement.link, replacement.selection.start, replacement.selection.end);
    });

    const sessionMentionsIn = React.useCallback((text: string): SessionReference[] => (sessionReferencesInText(text, sessionLinkOrigins, sessionMentionsRef.current).references), [sessionLinkOrigins]);

    const sessionLinkChips = React.useMemo(() => new Map([...sessionMentions].map(([key, reference]) => {
        const chip = sessionMentionChip(reference);
        return [key, { label: chip.label, title: chip.title, iconHref: `#tr-${chip.icon}` }] as const;
    })), [sessionMentions]);

    const [confirmedMentionsRevision, setConfirmedMentionsRevision] = React.useState(0);

    const mentionDismissal = React.useMemo(() => ({
        dismiss: (name: string) => dismissMention(name, confirmedMentionsRef.current),
        hint: t('chat.chatInput.mentionChip.editHint'),
    }), [t, confirmedMentionsRef]);

    const chipOpenRef = React.useRef<(target: ComposerChipTarget) => void>(() => {});

    const openChip = React.useCallback((target: ComposerChipTarget) => chipOpenRef.current(target), []);

    const languageContext = React.useMemo<ComposerLanguageContext>(() => ({
        inputMode,
        onChipOpen: openChip,
        get confirmedMentions() { return confirmedMentionsRef.current; },
        confirmedMentionsRevision,
        mentionDismissal,
        knownSlashNames,
        attachmentFilenames,
        pendingAttachmentFilenames: pendingPastedAttachmentFilenamesRef.current,
        missingAttachments: missingAttachmentNames.length > 0
            ? { names: missingAttachmentNames, title: t('chat.chatInput.attachment.unavailable') }
            : undefined,
        knownSkillNames,
        fileIconVariant: currentTheme.metadata.variant === 'light' ? 'light' : 'dark',
        sessionLinkChips,
        sessionLinkOrigins,
    }), [attachmentFilenames, confirmedMentionsRevision, currentTheme.metadata.variant, inputMode, knownSkillNames, knownSlashNames, mentionDismissal, missingAttachmentNames, openChip, sessionLinkChips, sessionLinkOrigins, t, confirmedMentionsRef, pendingPastedAttachmentFilenamesRef]);

    return {
        setConfirmedMentionsRevision, readSessionMentionsBeforeSend,
        availableSkills, sessionMentionsIn, rememberSessionMentions,
        chatDraftIdentityKeyRef, pastedSessionIds, linkPastedSessionId,
        sessionLinkOrigins, resolveSessionLinks,
        chipOpenRef, chatDraftIdentityKey, attachmentFilenames, languageContext,
    };
}
