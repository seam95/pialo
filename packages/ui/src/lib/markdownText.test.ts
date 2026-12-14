import { describe, expect, test } from 'bun:test';

import { markdownToPlainText } from './markdownText';

describe('markdownToPlainText', () => {
  test('preserves intraword underscores, globs, and math while unwrapping emphasis', () => {
    expect(markdownToPlainText('Rename snake_case_name and GRPC_METHOD_CONSTANT.')).toBe('Rename snake_case_name and GRPC_METHOD_CONSTANT.');
    expect(markdownToPlainText('Match **/*.ts, **then** run.')).toBe('Match **/*.ts, then run.');
    expect(markdownToPlainText('**Resolve *the path*** first.')).toBe('Resolve the path first.');
    expect(markdownToPlainText('__init__ runs first, 2 * 3 * 4.')).toBe('init runs first, 2 * 3 * 4.');
  });

  test('closes a fence on a CRLF line and formats the prose after it', () => {
    expect(markdownToPlainText('```\r\na_b\r\n```\r\n**Then** run.')).toBe('a_b Then run.');
  });

  test('drops fenced blocks before the source bound, keeping the prose around them', () => {
    const longFence = `\`\`\`py\n${'value_x = load_config(user_id)\n'.repeat(400)}\`\`\``;
    expect(markdownToPlainText(`Changed **/*.ts and snake_case_name.\n\n${longFence}\n\nAll **tests** pass.`, { fences: 'drop' }))
      .toBe('Changed **/*.ts and snake_case_name. All tests pass.');
    expect(markdownToPlainText('Kept `run_task_x`.\r\n~~~\r\ncode\r\n~~~\r\nDone.', { fences: 'drop' })).toBe('Kept run_task_x. Done.');
    expect(markdownToPlainText('- ```sh\n  echo ok\n  ```\n**Then** run.', { fences: 'drop' })).toBe('Then run.');
    expect(markdownToPlainText('intro\n```\nnever closed **x**', { fences: 'drop' })).toBe('intro');
    expect(markdownToPlainText('~~~md\n```js\ninner_b\n```\n~~~\nafter', { fences: 'drop' })).toBe('after');
  });

  test('keeps the body of a fence the source bound cut open', () => {
    expect(markdownToPlainText('```ts\nconst a_b = 1; // <!-- keep -->')).toBe('const a_b = 1; // <!-- keep -->');
    expect(markdownToPlainText('intro\n```\nbody_x **bold**')).toBe('intro body_x **bold**');
  });

  test('strips block markers and nested bullets while preserving indented non-list lines', () => {
    expect(markdownToPlainText('Exit status:\n2. Retry only on timeout.')).toBe('Exit status: 2. Retry only on timeout.');
    expect(markdownToPlainText('    - indented code item')).toBe('- indented code item');
    expect(markdownToPlainText('* * *')).toBe('');
    expect(markdownToPlainText('Summary:\n- parent\n    - child_one\n    - child two\n\t- tabbed')).toBe('Summary: parent child_one child two tabbed');
    expect(markdownToPlainText('Intro line\n    - stays literal')).toBe('Intro line - stays literal');
  });

  test('keeps a private-use sentinel the text itself contains', () => {
    expect(markdownToPlainText('literal \uE0000\uE000 sentinel and `code_span`')).toBe('literal \uE0000\uE000 sentinel and code_span');
  });
});
