import { getLanguageFromExtension } from '@/lib/toolHelpers';
import { attachmentBasename } from '@/lib/attachmentIdentity';
import { normalizeDroppedPath } from '@/components/chat/composer/attachments/filePaths';
import type { ToolPopupContent } from '@/components/chat/message/types';

const TEXT_LIKE_MIME_PREFIXES = ['text/', 'application/json'];
const DIRECTORY_MIME = 'application/x-directory';
const REPOSITORY_ISSUE_LINK_MIME = 'application/vnd.pialo.repository-issue-link';
const LEGACY_REPOSITORY_ISSUE_LINK_MIMES: ReadonlyMap<string, string> = new Map([
    ['application/vnd.github.issue-link', 'github'],
    ['application/vnd.pialo.gitlab-issue-link', 'gitlab'],
]);
const CHANGE_REQUEST_LINK_MIME = 'application/vnd.github.pull-request-link';
const TRACKER_ITEM_LINK_MIME = 'application/vnd.pialo.tracker-item-link';
const LEGACY_LINEAR_ISSUE_LINK_MIME = 'application/vnd.pialo.linear-issue-link';
const GUEST_ISSUE_LINK_MIME = 'application/vnd.pialo.guest-issue-link';
const GUEST_PR_LINK_MIME = 'application/vnd.pialo.guest-pr-link';

export type IssueLinkKind = 'repository-issue' | 'change-request' | 'tracker-item' | 'guest-issue' | 'guest-pr';

export const trackerItemLinkMime = (provider: string): string => `${TRACKER_ITEM_LINK_MIME}; provider=${provider}`;

const providerParameterOf = (mime: string, base: string): string | null => {
    const [type, ...parameters] = mime.split(';').map((segment) => segment.trim());
    if (type.toLowerCase() !== base) return null;
    for (const parameter of parameters) {
        const [name, value] = parameter.split('=');
        if (name?.trim().toLowerCase() === 'provider' && value) return value.trim();
    }
    return '';
};

const getRepositoryIssueLinkProvider = (file: { mime?: string }): string | null => {
    if (!file.mime) return null;
    const legacy = LEGACY_REPOSITORY_ISSUE_LINK_MIMES.get(file.mime);
    if (legacy) return legacy;
    return providerParameterOf(file.mime, REPOSITORY_ISSUE_LINK_MIME);
};

export const getTrackerItemLinkProvider = (file: { mime?: string }): string | null => {
    if (!file.mime) return null;
    if (file.mime === LEGACY_LINEAR_ISSUE_LINK_MIME) return 'linear';
    return providerParameterOf(file.mime, TRACKER_ITEM_LINK_MIME);
};

export const getIssueLinkKind = (file: { mime?: string }): IssueLinkKind | null => {
    if (getRepositoryIssueLinkProvider(file) !== null) return 'repository-issue';
    if (file.mime === CHANGE_REQUEST_LINK_MIME) return 'change-request';
    if (getTrackerItemLinkProvider(file) !== null) return 'tracker-item';
    if (file.mime === GUEST_ISSUE_LINK_MIME) return 'guest-issue';
    if (file.mime === GUEST_PR_LINK_MIME) return 'guest-pr';
    return null;
};

export const isTextLikeFile = (file: { mime?: string }): boolean => {
    const mime = file.mime;
    return mime !== undefined && TEXT_LIKE_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix));
};

export const decodeDataUrlText = (url: string): string | null => {
    const match = /^data:[^,]*;base64,(.*)$/.exec(url);
    if (!match) return null;
    try {
        const bytes = Uint8Array.from(atob(match[1]), (char) => char.charCodeAt(0));
        return new TextDecoder().decode(bytes);
    } catch {
        return null;
    }
};

const attachmentDisplayName = (filename: string | undefined): string => {
    if (!filename) return 'file';
    return attachmentBasename(filename);
};

type AttachmentFile = { mime?: string; url?: string; filename?: string };

const isFileUrl = (url: string): boolean => url.toLowerCase().startsWith('file://');

export type AttachmentOpenTarget =
    | { kind: 'external'; url: string }
    | { kind: 'popup'; popup: ToolPopupContent }
    | { kind: 'file'; path: string };

const isInlineImage = (part: AttachmentFile): part is AttachmentFile & { mime: string; url: string } => (
    Boolean(part.url && part.mime?.startsWith('image/') && !isFileUrl(part.url))
);

export const resolveAttachmentOpenTarget = (
    file: AttachmentFile | undefined,
    files: readonly AttachmentFile[],
): AttachmentOpenTarget | null => {
    if (!file?.url) return null;
    if (getIssueLinkKind(file) !== null) return { kind: 'external', url: file.url };

    if (isFileUrl(file.url)) {
        if (file.mime === DIRECTORY_MIME) return null;
        const path = normalizeDroppedPath(file.url);
        return path && !isFileUrl(path) ? { kind: 'file', path } : null;
    }

    const filename = attachmentDisplayName(file.filename);
    const mime = file.mime ?? '';
    if (mime.startsWith('image/')) {
        const imageFiles = files.filter(isInlineImage);
        const gallery = imageFiles.map((part) => ({ url: part.url, mimeType: part.mime, filename: attachmentDisplayName(part.filename) }));
        return {
            kind: 'popup',
            popup: {
                open: true,
                title: filename,
                content: '',
                metadata: { tool: 'image-preview', filename, mime },
                image: {
                    url: file.url,
                    mimeType: mime,
                    filename,
                    gallery,
                    index: Math.max(0, imageFiles.findIndex((part) => part === file)),
                },
            },
        };
    }

    if (mime === 'application/pdf') {
        if (!file.url.startsWith('data:')) return null;
        return {
            kind: 'popup',
            popup: { open: true, title: filename, content: '', document: { url: file.url, filename } },
        };
    }

    if (!isTextLikeFile(file)) return null;
    const text = decodeDataUrlText(file.url);
    if (text === null) return null;
    return {
        kind: 'popup',
        popup: {
            open: true,
            title: filename,
            content: text,
            language: getLanguageFromExtension(filename) || undefined,
        },
    };
};

const isBase64DataUrl = (url: string): boolean => /^data:[^,]*;base64,/.test(url);

export const canOpenAttachmentPart = (
    file: AttachmentFile | undefined,
    options?: { allowPopup?: boolean },
): boolean => {
    if (!file?.url) return false;
    if (getIssueLinkKind(file) !== null) return true;
    if (isFileUrl(file.url)) {
        if (file.mime === DIRECTORY_MIME) return false;
        const path = normalizeDroppedPath(file.url);
        return Boolean(path && !isFileUrl(path));
    }
    if (options?.allowPopup === false) return false;
    const mime = file.mime ?? '';
    if (mime.startsWith('image/')) return true;
    if (mime === 'application/pdf') return file.url.startsWith('data:');
    return isTextLikeFile(file) && isBase64DataUrl(file.url);
};

export const isInlineImageAttachment = (part: AttachmentFile): boolean => isInlineImage(part);

const filenameKey = (filename: string): string => attachmentBasename(filename).trim().toLowerCase();

export const findAttachmentPart = <T extends AttachmentFile>(
    filename: string | null | undefined,
    files: readonly T[],
    options?: { allowPopup?: boolean },
): T | undefined => {
    const wanted = filenameKey(filename ?? '');
    if (!wanted) return undefined;
    let fallback: T | undefined;
    for (const file of files) {
        if (file.filename === undefined || filenameKey(file.filename) !== wanted) continue;
        if (canOpenAttachmentPart(file, options)) return file;
        fallback ??= file;
    }
    return fallback;
};

export const collectOpenableAttachmentNames = (
    files: readonly AttachmentFile[],
    options?: { allowPopup?: boolean },
): ReadonlySet<string> => new Set(
    files.flatMap((file) => (
        file.filename && canOpenAttachmentPart(file, options) ? [filenameKey(file.filename)] : []
    )),
);

export const isOpenableAttachmentName = (openable: ReadonlySet<string>, filename: string): boolean => (
    openable.has(filenameKey(filename))
);
