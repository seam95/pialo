
import type { FilePart, Part } from '@/lib/pi/model';
import { attachmentBasename } from '@/lib/attachmentIdentity';
import { decodeDataUrlText } from '@/lib/messages/attachmentPreview';
import { readContextPart, type ContextPartPayload } from '@/lib/messages/contextParts';
import { isPathNoteDataUrl, savedFileNoteName, withRestoredPathNoteMarker } from '@/sync/attachment-files';

type CodeComment = Extract<ContextPartPayload, { kind: 'code-comment' }>;

const repeatsCodeComment = (url: string, comments: readonly CodeComment[]): boolean => {
    if (comments.length === 0) return false;
    const range = url.match(/[?&]start=(\d+)&end=(\d+)/);
    if (!range) return false;
    const encodedPath = url.replace(/^file:\/\//, '').split('?')[0];
    let path = encodedPath;
    try {
        path = decodeURIComponent(encodedPath);
    } catch {
        // Keep the encoded path; malformed URLs must not break rendering.
    }
    path = path.replace(/\\/g, '/');
    return comments.some((comment) => {
        const commentPath = comment.fileLabel.replace(/\\/g, '/');
        return comment.startLine === Number(range[1])
            && comment.endLine === Number(range[2])
            && (path === commentPath || path.endsWith(`/${commentPath}`));
    });
};

const isNote = (part: Part): boolean => (
    part.type === 'file'
    && Boolean(part.filename)
    && (part.mime?.startsWith('text/plain') ?? false)
    && isPathNoteDataUrl(withRestoredPathNoteMarker(part.url))
);

const savedCopyNotes = (parts: Part[]): Set<Part> => {
    const notes = parts.filter((part): part is FilePart => isNote(part));
    if (notes.length === 0) return new Set();
    const carried = new Set(parts.flatMap((part) => (
        part.type === 'file' && part.filename && !isNote(part) ? [attachmentBasename(part.filename)] : []
    )));
    return new Set(notes.filter((note) => {
        const name = attachmentBasename(note.filename ?? '');
        if (!carried.has(name)) return false;
        const text = decodeDataUrlText(note.url);
        return text !== null && savedFileNoteName(text) === name;
    }));
};

export const normalizeUserDisplayParts = (parts: Part[]): Part[] => {
    const comments = parts.map(readContextPart).filter((payload) => payload?.kind === 'code-comment');
    const copyNotes = savedCopyNotes(parts);
    return parts.filter((part) => !copyNotes.has(part) && !(part.type === 'file' && repeatsCodeComment(part.url, comments)));
};
