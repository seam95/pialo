import { describe, expect, test } from 'bun:test';
import type { ChatMessageEntry } from './types';
import { extractTurnDiffSnapshot } from './turnDiffSnapshot';

const editMsg = (id: string, callID: string, path: string, patch?: string): ChatMessageEntry => ({
  // SAFETY: minimal assistant message fixture containing only fields read by extractTurnDiffSnapshot.
  info: { id, sessionID: 's1', role: 'assistant', time: { created: 1, completed: 2 } } as never,
  parts: [{
    id: `${id}-p`,
    sessionID: 's1',
    messageID: id,
    type: 'tool',
    callID,
    tool: 'edit',
    state: {
      status: 'completed',
      input: { path },
      output: '',
      title: 'edit',
      time: { start: 1, end: 2 },
      metadata: patch ? { filediff: { filePath: path, patch } } : { filediff: { filePath: path } },
    },
  // SAFETY: minimal completed tool part fixture matching the runtime schema consumed by extractTurnDiffSnapshot.
  } as never],
});

const SAMPLE_PATCH = '@@ -1,2 +1,3 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n+const c = 4;';

describe('extractTurnDiffSnapshot', () => {
  test('extracts a clean single-edit patch with additions and deletions', () => {
    const result = extractTurnDiffSnapshot([editMsg('m1', 'c1', '/repo/src/a.ts', SAMPLE_PATCH)], '/repo', 'turn-1');
    expect(result.turnId).toBe('turn-1');
    expect(result.unverifiedFiles).toEqual([]);
    expect(result.diffs).toHaveLength(1);
    expect(result.diffs[0]).toMatchObject({ file: 'src/a.ts', additions: 2, deletions: 1, status: 'modified' });
  });

  test('marks repeated partial edits on the same file as unverified without concatenating corrupt patches', () => {
    const result = extractTurnDiffSnapshot([
      editMsg('m1', 'c1', '/repo/src/a.ts', SAMPLE_PATCH),
      editMsg('m2', 'c2', '/repo/src/a.ts', SAMPLE_PATCH),
    ], '/repo', 'turn-2');
    expect(result.diffs).toEqual([]);
    expect(result.unverifiedFiles).toEqual(['src/a.ts']);
  });

  test('places patchless edits in unverifiedFiles instead of mixing working tree changes', () => {
    const result = extractTurnDiffSnapshot([editMsg('m1', 'c1', '/repo/src/missing.ts')], '/repo', 'turn-3');
    expect(result.diffs).toEqual([]);
    expect(result.unverifiedFiles).toEqual(['src/missing.ts']);
  });

  test('keeps a file unverified when an earlier edit had no patch even if a later edit includes one', () => {
    const result = extractTurnDiffSnapshot([
      editMsg('m1', 'c1', '/repo/src/mixed.ts'),
      editMsg('m2', 'c2', '/repo/src/mixed.ts', SAMPLE_PATCH),
    ], '/repo', 'turn-4');
    expect(result.diffs).toEqual([]);
    expect(result.unverifiedFiles).toEqual(['src/mixed.ts']);
  });
});
