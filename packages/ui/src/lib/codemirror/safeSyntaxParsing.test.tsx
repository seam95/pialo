import { describe, expect, test } from 'bun:test';
import { LanguageDescription, LanguageSupport, StreamLanguage, syntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { guardEditorLanguage, safelyEnsureSyntaxTree } from './safeSyntaxParsing';

const createThrowingLanguage = () => StreamLanguage.define({
  startState() { return { calls: 0 }; },
  token() { throw new Error('boom inside parser'); },
});

describe('safeSyntaxParsing', () => {
  test('falls back to plain text when the language parser throws during parsing', () => {
    const broken = createThrowingLanguage();
    const state = EditorState.create({
      doc: 'const x = 1;\nconst y = 2;',
      extensions: [guardEditorLanguage([new LanguageSupport(broken)])],
    });
    const tree = safelyEnsureSyntaxTree(state, state.doc.length, 200);
    expect(tree).not.toBeNull();
    expect(syntaxTree(state).length).toBeGreaterThanOrEqual(0);
  });

  test('returns null from safelyEnsureSyntaxTree when ensureSyntaxTree throws on an unguarded language', () => {
    const flaky = StreamLanguage.define({
      startState() { return { calls: 0 }; },
      token(stream) {
        if (stream.match('THROW')) throw new Error('boom during ensureSyntaxTree');
        stream.skipToEnd();
        return null;
      },
    });
    const state = EditorState.create({
      doc: `${'const x = 1;\n'.repeat(2000)}THROW`,
      extensions: [new LanguageSupport(flaky)],
    });
    expect(safelyEnsureSyntaxTree(state, state.doc.length, 200)).toBeNull();
  });

  test('leaves extension arrays without a language untouched', () => {
    const extensions = [EditorState.tabSize.of(2)];
    expect(guardEditorLanguage(extensions)).toBe(extensions);
    expect(LanguageDescription).toBeDefined();
  });
});
