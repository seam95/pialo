import { describe, expect, test } from 'bun:test';
import { extractVisualizationRefs } from '@pialo/contracts';
import type { Code, Root } from 'mdast';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { remarkVisualizationRefs, visualizationRefAttribute } from './remarkVisualizationRefs';

const fence = (path: string): string => [
  '```pialo-visualize',
  JSON.stringify({ path }),
  '```',
].join('\n');

const markedRefIndexes = (markdown: string, nonce = 'nonce'): Array<string | undefined> => {
  const processor = unified().use(remarkParse).use(remarkVisualizationRefs, {
    refs: extractVisualizationRefs(markdown),
    nonce,
  });
  const tree = processor.runSync(processor.parse(markdown)) as Root;
  return tree.children.map((node) => (
    node.type === 'code' ? node.data?.hProperties?.[visualizationRefAttribute] as string | undefined : undefined
  ));
};

describe('remark visualization refs', () => {
  test('gives two identical fences their own ref index when positions are unavailable', () => {
    const body = JSON.stringify({ path: '/tmp/chart.html' });
    const node = (): Code => ({ type: 'code', lang: 'pialo-visualize', meta: null, value: body });
    const tree: Root = { type: 'root', children: [node(), node()] };
    const processor = unified().use(remarkParse).use(remarkVisualizationRefs, {
      refs: extractVisualizationRefs(`${fence('/tmp/chart.html')}\n\n${fence('/tmp/chart.html')}`),
      nonce: 'nonce',
    });

    processor.runSync(tree);
    expect(tree.children.map((child) => child.data?.hProperties?.[visualizationRefAttribute])).toEqual([
      'nonce:0',
      'nonce:1',
    ]);
  });

  test('marks a streaming fence that has not received its closing newline yet', () => {
    const markdown = '```pialo-visualize\n{"path":"/tmp/chart.html"}';

    expect(markedRefIndexes(markdown)).toEqual(['nonce:0']);
  });
});
