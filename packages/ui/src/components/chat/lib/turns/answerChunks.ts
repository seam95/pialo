import { bracketMathBlocks } from '@/components/chat/markdown/mathBlocks';

const ANSWER_CHUNK_MIN_LENGTH = 3000;

const ANSWER_CHUNK_TARGET_LENGTH = 2000;

const DOCUMENT_WIDE_DEFINITION = /^ {0,3}\[[^\]\n]+\]:/m;

const OPEN_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const CLOSE_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const BLANK_LINE = /^[ \t]*$/;

const startsWithParagraphOrHeading = (line: string): boolean => (
    /^ {0,3}(#{1,6} |[\p{L}\p{N}*_`"'([!])/u.test(line)
    && !/^ {0,3}(\d+[.)] |[-*+] |```|~~~|\|)/.test(line)
);

const MAX_CACHED = 64;
const cache = new Map<string, readonly number[]>();

const NO_CUTS: readonly number[] = [];

const collectCandidateOffsets = (text: string): Array<{ offset: number; line: string }> => {
    const candidates: Array<{ offset: number; line: string }> = [];
    let fence: { char: string; length: number } | null = null;
    let afterBlankLine = false;
    let lineStart = 0;

    while (lineStart < text.length) {
        const newlineIdx = text.indexOf('\n', lineStart);
        const lineEnd = newlineIdx === -1 ? text.length : newlineIdx + 1;
        const rawLine = newlineIdx === -1 ? text.slice(lineStart) : text.slice(lineStart, newlineIdx);
        const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;

        if (fence) {
            const close = CLOSE_FENCE.exec(line);
            if (close && close[1][0] === fence.char && close[1].length >= fence.length) {
                fence = null;
            }
            afterBlankLine = false;
            lineStart = lineEnd;
            continue;
        }

        const open = OPEN_FENCE.exec(line);
        if (open && !(open[1][0] === '`' && open[2].includes('`'))) {
            fence = { char: open[1][0], length: open[1].length };
            afterBlankLine = false;
            lineStart = lineEnd;
            continue;
        }

        if (BLANK_LINE.test(line)) {
            afterBlankLine = true;
        } else {
            if (afterBlankLine) candidates.push({ offset: lineStart, line });
            afterBlankLine = false;
        }

        lineStart = lineEnd;
    }

    return candidates;
};

export const answerChunkCuts = (text: string): readonly number[] => {
    if (text.length < ANSWER_CHUNK_MIN_LENGTH || DOCUMENT_WIDE_DEFINITION.test(text)) return NO_CUTS;
    const cached = cache.get(text);
    if (cached) return cached;

    const mathBlocks = bracketMathBlocks(text);
    const insideMath = (offset: number): boolean => mathBlocks.some((block) => offset > block.start && offset < block.end);
    const cuts: number[] = [];
    let chunkStart = 0;
    for (const candidate of collectCandidateOffsets(text)) {
        if (candidate.offset - chunkStart >= ANSWER_CHUNK_TARGET_LENGTH
            && text.length - candidate.offset >= ANSWER_CHUNK_TARGET_LENGTH / 2
            && startsWithParagraphOrHeading(candidate.line)
            && !insideMath(candidate.offset)) {
            cuts.push(candidate.offset);
            chunkStart = candidate.offset;
        }
    }
    const result = cuts.length > 0 ? cuts : NO_CUTS;

    cache.set(text, result);
    if (cache.size > MAX_CACHED) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
    }
    return result;
};
