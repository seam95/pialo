export interface UnifiedHunk {
    oldStart: number;
    oldCount: number;
    newStart: number;
    newCount: number;
}

interface ParsedHunk extends UnifiedHunk {
    lines: string[];
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

function parseUnifiedHunksWithLines(patch: string): ParsedHunk[] {
    const hunks: ParsedHunk[] = [];
    let current: ParsedHunk | null = null;
    for (const line of patch.split('\n')) {
        const match = HUNK_HEADER.exec(line);
        if (match) {
            const oldStart = Number(match[1]);
            const newStart = Number(match[3]);
            if (!Number.isInteger(oldStart) || !Number.isInteger(newStart)) {
                current = null;
                continue;
            }
            current = {
                oldStart,
                oldCount: match[2] === undefined ? 1 : Number(match[2]),
                newStart,
                newCount: match[4] === undefined ? 1 : Number(match[4]),
                lines: [],
            };
            hunks.push(current);
            continue;
        }
        if (current && (line.startsWith(' ') || line.startsWith('+') || line.startsWith('-'))) {
            current.lines.push(line);
        } else if (current && line.startsWith('diff --git ')) {
            current = null;
        }
    }
    return hunks;
}

export function readUnifiedHunks(patch: string): UnifiedHunk[] {
    return parseUnifiedHunksWithLines(patch).map(({ oldStart, oldCount, newStart, newCount }) => ({
        oldStart,
        oldCount,
        newStart,
        newCount,
    }));
}

export function mapIndexLineToWorktree(indexLine: number, patch: string): number {
    if (!Number.isInteger(indexLine) || indexLine < 1) return 1;
    let shift = 0;
    for (const hunk of parseUnifiedHunksWithLines(patch)) {
        const oldEnd = hunk.oldCount === 0 ? hunk.oldStart : hunk.oldStart + hunk.oldCount - 1;
        if (hunk.oldCount > 0 && indexLine >= hunk.oldStart && indexLine <= oldEnd) {
            if (hunk.lines.length > 0) {
                let oldLine = hunk.oldStart;
                let newLine = hunk.newStart;
                let i = 0;
                while (i < hunk.lines.length) {
                    const line = hunk.lines[i] ?? '';
                    if (line.startsWith(' ')) {
                        if (oldLine === indexLine) return Math.max(1, newLine);
                        oldLine += 1;
                        newLine += 1;
                        i += 1;
                        continue;
                    }
                    const blockOldStart = oldLine;
                    const blockNewStart = newLine;
                    let delCount = 0;
                    while (i < hunk.lines.length && (hunk.lines[i] ?? '').startsWith('-')) {
                        delCount += 1;
                        oldLine += 1;
                        i += 1;
                    }
                    let addCount = 0;
                    while (i < hunk.lines.length && (hunk.lines[i] ?? '').startsWith('+')) {
                        addCount += 1;
                        newLine += 1;
                        i += 1;
                    }
                    if (delCount > 0 && indexLine >= blockOldStart && indexLine < blockOldStart + delCount) {
                        return addCount === 0
                            ? Math.max(1, blockNewStart)
                            : Math.max(1, blockNewStart + Math.min(indexLine - blockOldStart, addCount - 1));
                    }
                }
            }
            return hunk.newCount === 0
                ? Math.max(1, hunk.newStart)
                : Math.max(1, hunk.newStart + Math.min(indexLine - hunk.oldStart, hunk.newCount - 1));
        }
        if (indexLine <= oldEnd) {
            break;
        }
        shift += hunk.newCount - hunk.oldCount;
    }
    return Math.max(1, indexLine + shift);
}
