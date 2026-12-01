export interface UnifiedHunk {
    oldStart: number;
    oldCount: number;
    newStart: number;
    newCount: number;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export function readUnifiedHunks(patch: string): UnifiedHunk[] {
    const hunks: UnifiedHunk[] = [];
    for (const line of patch.split('\n')) {
        const match = HUNK_HEADER.exec(line);
        if (!match) continue;
        const oldStart = Number(match[1]);
        const newStart = Number(match[3]);
        if (!Number.isInteger(oldStart) || !Number.isInteger(newStart)) continue;
        hunks.push({
            oldStart,
            oldCount: match[2] === undefined ? 1 : Number(match[2]),
            newStart,
            newCount: match[4] === undefined ? 1 : Number(match[4]),
        });
    }
    return hunks;
}

export function mapIndexLineToWorktree(indexLine: number, patch: string): number {
    if (!Number.isInteger(indexLine) || indexLine < 1) return 1;
    let shift = 0;
    for (const hunk of readUnifiedHunks(patch)) {
        const oldEnd = hunk.oldCount === 0 ? hunk.oldStart : hunk.oldStart + hunk.oldCount - 1;
        if (hunk.oldCount > 0 && indexLine >= hunk.oldStart && indexLine <= oldEnd) {
            return hunk.newCount === 0 ? Math.max(1, hunk.newStart) : Math.max(1, hunk.newStart + (indexLine - hunk.oldStart));
        }
        if (indexLine <= oldEnd) {
            break;
        }
        shift += hunk.newCount - hunk.oldCount;
    }
    return Math.max(1, indexLine + shift);
}
