import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { HighlightToken } from 'streamdown';

import { CODE_LINE_CLASS, codeBlockHtml } from './codeBlockHtml';

const dom = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
  window: dom,
  document: dom.document,
  navigator: dom.navigator,
  IS_REACT_ACT_ENVIRONMENT: true,
});

const lines: HighlightToken[][] = [
  [
    { content: 'const', color: '#ff0000' },
    {
      content: ' value',
      color: '#00ff00',
      bgColor: '#101010',
      htmlStyle: { fontStyle: 'italic' },
      htmlAttrs: { 'data-pialo-file-link': 'true', 'data-pialo-file-path': '/repo/a.ts' },
    },
  ],
  [],
  [{ content: '<&>"\'', color: '#0000ff' }],
];

const ReactCodeLine = ({ tokens }: { tokens: HighlightToken[] }) => {
  const empty = tokens.length === 0 || (tokens.length === 1 && tokens[0].content === '');
  return (
    <span className={CODE_LINE_CLASS}>
      {empty ? '\n' : tokens.map((token, index) => (
        <span
          key={index}
          style={{ ...token.htmlStyle, color: token.color, backgroundColor: token.bgColor }}
          {...token.htmlAttrs}
        >
          {token.content}
        </span>
      ))}
    </span>
  );
};

type DescribedNode = {
  tag: string;
  className: string | null;
  style: string | null;
  data: Record<string, string>;
  text: string | null;
  children: DescribedNode[];
};

const describeNode = (node: Element): DescribedNode => ({
  tag: node.tagName,
  className: node.getAttribute('class'),
  style: node.getAttribute('style'),
  data: Object.fromEntries(Array.from(node.attributes, (attribute) => [attribute.name, attribute.value])
    .filter(([name]) => name.startsWith('data-'))),
  text: node.textContent,
  children: Array.from(node.children, describeNode),
});

test('the HTML path renders the same nodes as the React line component', async () => {
  const reactHost = document.createElement('div');
  const root = createRoot(reactHost);
  await act(async () => {
    root.render(<>{lines.map((tokens, index) => <ReactCodeLine key={index} tokens={tokens} />)}</>);
  });
  const htmlHost = document.createElement('div');
  htmlHost.innerHTML = codeBlockHtml(lines).__html;

  expect(Array.from(htmlHost.children, describeNode)).toEqual(Array.from(reactHost.children, describeNode));
  await act(async () => root.unmount());
});

test('a repeated block returns the same dangerouslySetInnerHTML object', () => {
  expect(codeBlockHtml(lines)).toBe(codeBlockHtml(lines));
  expect(codeBlockHtml(lines).__html).toContain('data-pialo-file-path="/repo/a.ts"');
});
