import { EditorSelection, Prec, type EditorState, type Extension, type TransactionSpec } from '@codemirror/state';
import { EditorView, keymap, type Command } from '@codemirror/view';

const CJK_CHARACTER = /[\u1100-\u11FF\u2E80-\u303F\u3040-\u30FF\u3130-\u318F\u3400-\u4DBF\u4E00-\u9FFF\uA960-\uA97F\uAC00-\uD7AF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]|[\u{20000}-\u{3FFFF}]/u;

export interface WordUnit {
    from: number;
    to: number;
}

export type WordDirection = 'backward' | 'forward';

export function isCjkCharacter(text: string): boolean {
    return text.length > 0 && CJK_CHARACTER.test(text);
}

function unitStartingAt(state: EditorState, pos: number): WordUnit | null {
    if (pos < 0 || pos >= state.doc.length) return null;
    const code = state.doc.sliceString(pos, Math.min(pos + 2, state.doc.length)).codePointAt(0);
    if (code === undefined) return null;
    const character = String.fromCodePoint(code);
    return isCjkCharacter(character) ? { from: pos, to: pos + character.length } : null;
}

function unitEndingAt(state: EditorState, pos: number): WordUnit | null {
    if (pos <= 0 || pos > state.doc.length) return null;
    const low = state.doc.sliceString(pos - 1, pos).charCodeAt(0);
    const from = low >= 0xdc00 && low <= 0xdfff && pos >= 2 ? pos - 2 : pos - 1;
    const character = state.doc.sliceString(from, pos);
    return isCjkCharacter(character) ? { from, to: pos } : null;
}

export function wordUnitAt(state: EditorState, pos: number): WordUnit | null {
    return unitStartingAt(state, pos) ?? unitEndingAt(state, pos);
}

export function wordUnitBoundary(state: EditorState, pos: number, direction: WordDirection): number | null {
    const unit = direction === 'backward' ? unitEndingAt(state, pos) : unitStartingAt(state, pos);
    return unit ? (direction === 'backward' ? unit.from : unit.to) : null;
}

export function wordUnitDeletion(state: EditorState, direction: WordDirection): TransactionSpec | null {
    const range = state.selection.main;
    if (!range.empty) return null;
    const unit = direction === 'backward' ? unitEndingAt(state, range.head) : unitStartingAt(state, range.head);
    if (!unit) return null;
    return {
        changes: { from: unit.from, to: unit.to },
        selection: EditorSelection.cursor(unit.from),
        userEvent: 'delete',
    };
}

const RIGHT_TO_LEFT_TEXT = /[\u0590-\u05f4\u0600-\u06ff\u0700-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

function isLeftToRightAt(state: EditorState, pos: number): boolean {
    return !RIGHT_TO_LEFT_TEXT.test(state.doc.lineAt(pos).text);
}

export const moveWordUnitBackward: Command = (view) => {
    const head = view.state.selection.main.head;
    if (!isLeftToRightAt(view.state, head)) return false;
    const boundary = wordUnitBoundary(view.state, head, 'backward');
    if (boundary === null) return false;
    view.dispatch({ selection: EditorSelection.cursor(boundary), userEvent: 'select' });
    return true;
};

export const moveWordUnitForward: Command = (view) => {
    const head = view.state.selection.main.head;
    if (!isLeftToRightAt(view.state, head)) return false;
    const boundary = wordUnitBoundary(view.state, head, 'forward');
    if (boundary === null) return false;
    view.dispatch({ selection: EditorSelection.cursor(boundary), userEvent: 'select' });
    return true;
};

export const deleteWordUnitBackward: Command = (view) => {
    const spec = wordUnitDeletion(view.state, 'backward');
    if (!spec) return false;
    view.dispatch(spec);
    return true;
};

export const deleteWordUnitForward: Command = (view) => {
    const spec = wordUnitDeletion(view.state, 'forward');
    if (!spec) return false;
    view.dispatch(spec);
    return true;
};

export function wordUnitAtCoords(view: EditorView, x: number, y: number): WordUnit | null {
    const pos = view.posAtCoords({ x, y });
    if (pos === null) return null;
    const units = [unitStartingAt(view.state, pos), unitEndingAt(view.state, pos)]
        .filter((unit): unit is WordUnit => unit !== null);
    let measuredAny = false;
    const hit = units.find((unit) => {
        const start = view.coordsAtPos(unit.from);
        const end = view.coordsAtPos(unit.to, -1);
        if (!start || !end) return false;
        measuredAny = true;
        const left = Math.min(start.left, end.left);
        const right = Math.max(start.right, end.right);
        const top = Math.min(start.top, end.top);
        const bottom = Math.max(start.bottom, end.bottom);
        return x >= left && x <= right && y >= top && y <= bottom;
    });
    if (hit) return hit;
    return measuredAny ? null : (units[0] ?? null);
}

const selectWordUnitOnDoubleClick = (event: MouseEvent, view: EditorView): boolean => {
    if (event.button !== 0 || event.detail !== 2) return false;
    const unit = wordUnitAtCoords(view, event.clientX, event.clientY);
    if (!unit) return false;
    event.preventDefault();
    view.dispatch({
        selection: EditorSelection.single(unit.from, unit.to),
        userEvent: 'select.pointer',
    });
    return true;
};

export function composerWordBoundaries(): Extension {
    return [
        Prec.high(keymap.of([
            { key: 'Mod-ArrowLeft', mac: 'Alt-ArrowLeft', run: moveWordUnitBackward },
            { key: 'Mod-ArrowRight', mac: 'Alt-ArrowRight', run: moveWordUnitForward },
            { key: 'Mod-Backspace', mac: 'Alt-Backspace', run: deleteWordUnitBackward },
            { key: 'Mod-Delete', mac: 'Alt-Delete', run: deleteWordUnitForward },
        ])),
        EditorView.domEventHandlers({ mousedown: selectWordUnitOnDoubleClick }),
    ];
}
