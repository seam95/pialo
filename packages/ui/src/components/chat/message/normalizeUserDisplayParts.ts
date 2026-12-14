
import type { Part } from '@/lib/pi/model';
import { readContextPart, type ContextPartPayload } from '@/lib/messages/contextParts';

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

export const normalizeUserDisplayParts = (parts: Part[]): Part[] => {
    const comments = parts.map(readContextPart).filter((payload) => payload?.kind === 'code-comment');
    return parts.filter((part) => !(part.type === 'file' && repeatsCodeComment(part.url, comments)));
};
