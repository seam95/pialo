import { describe, expect, it } from 'vitest';

import { buildCommitMessageInput, parseGeneratedCommitMessage } from './commit-message.js';

const file = (path: string, index = 'M') => ({ path, index });

describe('commit message input', () => {
  it('lists staged files, recent messages and the diff', () => {
    const input = buildCommitMessageInput({
      files: [file('src/a.ts', 'A'), file('src/b.ts', 'M')],
      diffByPath: new Map([['src/a.ts', 'diff --git a/src/a.ts b/src/a.ts']]),
      recentMessages: ['feat(ui): place the commit action beside the message field'],
    });

    expect(input).toContain('- added src/a.ts');
    expect(input).toContain('- modified src/b.ts');
    expect(input).toContain('- feat(ui): place the commit action beside the message field');
    expect(input).toContain('diff --git a/src/a.ts b/src/a.ts');
    expect(input).not.toContain('truncated');
  });

  it('truncates the diff at its budget', () => {
    const input = buildCommitMessageInput({
      files: [file('src/big.ts')],
      diffByPath: new Map([['src/big.ts', 'x'.repeat(20_000)]]),
      recentMessages: [],
    });

    expect(input).toContain('... diff truncated ...');
    expect(input).toContain('Describe only what is visible');
    expect(input.length).toBeLessThan(20_000);
  });

  it('keeps the file list when the diff is missing', () => {
    const input = buildCommitMessageInput({
      files: [file('assets/logo.png')],
      diffByPath: new Map(),
      recentMessages: [],
    });

    expect(input).toContain('- modified assets/logo.png');
    expect(input).toContain('Staged diff:');
  });
});

describe('commit message parsing', () => {
  it('reads the JSON contract', () => {
    expect(parseGeneratedCommitMessage('{"message":"feat(ui): add the generate button"}'))
      .toBe('feat(ui): add the generate button');
  });

  it('reads JSON in a fenced block and drops thinking', () => {
    expect(parseGeneratedCommitMessage('<think>draft</think>\n```json\n{"message":"fix: guard empty input"}\n```'))
      .toBe('fix: guard empty input');
  });

  it('keeps a plain message and its body', () => {
    expect(parseGeneratedCommitMessage('"fix: guard empty input\n\nAn empty file crashed the parser."'))
      .toBe('fix: guard empty input\n\nAn empty file crashed the parser.');
  });

  it('keeps a trailing backtick that belongs to the message', () => {
    expect(parseGeneratedCommitMessage('{"message":"fix: trim empty `directory`"}'))
      .toBe('fix: trim empty `directory`');
  });

  it('rejects a truncated JSON answer', () => {
    expect(parseGeneratedCommitMessage('{"message":"feat: add')).toBeNull();
  });

  it('rejects an unclosed thinking block', () => {
    expect(parseGeneratedCommitMessage('<think>draft only')).toBeNull();
  });

  it('rejects an empty answer', () => {
    expect(parseGeneratedCommitMessage('   ')).toBeNull();
    expect(parseGeneratedCommitMessage('{"message":""}')).toBeNull();
  });
});
