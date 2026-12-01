import { describe, expect, test } from 'bun:test';
import { EditorState, EditorSelection } from '@codemirror/state';

import {
    isCjkCharacter,
    wordUnitAt,
    wordUnitBoundary,
    wordUnitDeletion,
} from '../wordBoundaries';

const stateAt = (doc: string, pos: number): EditorState => EditorState.create({
    doc,
    selection: EditorSelection.cursor(pos),
});

describe('isCjkCharacter', () => {
    test('scripts written without spaces count as word units', () => {
        expect(isCjkCharacter('世')).toBe(true);
        expect(isCjkCharacter('あ')).toBe(true);
        expect(isCjkCharacter('カ')).toBe(true);
        expect(isCjkCharacter('한')).toBe(true);
        expect(isCjkCharacter('，')).toBe(true);
    });

    test('latin letters and spaces keep CodeMirror grouping', () => {
        expect(isCjkCharacter('a')).toBe(false);
        expect(isCjkCharacter(' ')).toBe(false);
        expect(isCjkCharacter('')).toBe(false);
    });
});

describe('wordUnitBoundary', () => {
    test('a word gesture moves one character inside a Chinese run', () => {
        const state = stateAt('hello世界', 7);
        expect(wordUnitBoundary(state, 7, 'backward')).toBe(6);
        expect(wordUnitBoundary(state, 6, 'backward')).toBe(5);
        expect(wordUnitBoundary(state, 5, 'forward')).toBe(6);
        expect(wordUnitBoundary(state, 6, 'forward')).toBe(7);
    });

    test('it declines next to latin text so the default command runs', () => {
        const state = stateAt('hello世界', 5);
        expect(wordUnitBoundary(state, 5, 'backward')).toBeNull();
        expect(wordUnitBoundary(state, 7, 'forward')).toBeNull();
    });

    test('an astral ideograph is one unit', () => {
        const state = stateAt('𠀀𠀁', 4);
        expect(wordUnitBoundary(state, 4, 'backward')).toBe(2);
        expect(wordUnitBoundary(state, 0, 'forward')).toBe(2);
    });
    test('wordUnitAt finds the character on either side of the caret', () => {
        const state = stateAt('世界', 1);
        expect(wordUnitAt(state, 1)).toEqual({ from: 1, to: 2 });
        expect(wordUnitAt(state, 2)).toEqual({ from: 1, to: 2 });
        expect(wordUnitAt(EditorState.create({ doc: 'ab' }), 1)).toBeNull();
    });
});

describe('wordUnitDeletion', () => {
    test('deleting a word removes exactly one Chinese character', () => {
        const spec = wordUnitDeletion(stateAt('hello世界', 7), 'backward');
        expect(spec).not.toBeNull();
        const next = stateAt('hello世界', 7).update(spec!).state;
        expect(next.doc.toString()).toBe('hello世');
        expect(next.selection.main.head).toBe(6);
    });

    test('forward deletion removes the character after the caret', () => {
        const spec = wordUnitDeletion(stateAt('世界a', 0), 'forward');
        const next = stateAt('世界a', 0).update(spec!).state;
        expect(next.doc.toString()).toBe('界a');
        expect(next.selection.main.head).toBe(0);
    });

    test('it declines for latin neighbours and for a selected range', () => {
        expect(wordUnitDeletion(stateAt('hello', 5), 'backward')).toBeNull();
        const selection = EditorState.create({ doc: '世界', selection: EditorSelection.range(0, 2) });
        expect(wordUnitDeletion(selection, 'backward')).toBeNull();
    });
});
