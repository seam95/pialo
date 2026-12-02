import type { EditorState, TransactionSpec } from '@codemirror/state';

// external: #3013 CodeMirror normalizes CRLF, so caret offsets must follow the applied change set.
export const replaceWithCaret = (
    state: EditorState,
    from: number,
    to: number,
    insert: string,
    caret?: { anchor: number; head: number },
): TransactionSpec => {
    const changes = state.changes({ from, to, insert });
    const clamp = (position: number): number => Math.min(Math.max(position, 0), changes.newLength);
    const insertedLength = changes.newLength - (state.doc.length - (to - from));
    const anchor = caret ? clamp(caret.anchor) : from + insertedLength;
    const head = caret ? clamp(caret.head) : anchor;
    return { changes, selection: { anchor, head } };
};

export const replacePreservingSelection = (
    state: EditorState,
    from: number,
    to: number,
    insert: string,
): TransactionSpec => {
    const changes = state.changes({ from, to, insert });
    const clamp = (position: number): number => Math.min(Math.max(position, 0), changes.newLength);
    const insertedLength = changes.newLength - (state.doc.length - (to - from));
    const shift = insertedLength - (to - from);
    const insertEnd = clamp(from + insertedLength);
    const mapCaret = (position: number): number => {
        if (from === to) return clamp(position >= from ? position + insertedLength : position);
        if (position <= from) return clamp(position);
        if (position >= to) return clamp(position + shift);
        return insertEnd;
    };
    const range = state.selection.main;
    if (range.empty) {
        const head = mapCaret(range.head);
        return { changes, selection: { anchor: head, head } };
    }
    if (range.from < to && range.to > from) {
        return { changes, selection: { anchor: insertEnd, head: insertEnd } };
    }
    return { changes, selection: { anchor: mapCaret(range.anchor), head: mapCaret(range.head) } };
};
