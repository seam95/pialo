import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { renderDraftTitle, renderGreetingPunctuation } from './ComposerDraftTitle';

describe('ComposerDraftTitle punctuation handling', () => {
    test('optically trims a single trailing fullwidth punctuation mark without inline-block', () => {
        const html = renderToStaticMarkup(<>{renderGreetingPunctuation('今晚想做什么？')}</>);
        expect(html).toContain('今晚想做什么');
        expect(html).toContain('<span class="-me-[0.45em]">？</span>');
        expect(html).not.toContain('inline-block');
    });

    test('only trims the last character when multiple fullwidth punctuation marks trail', () => {
        const html = renderToStaticMarkup(<>{renderGreetingPunctuation('真的吗？！')}</>);
        expect(html).toContain('真的吗？');
        expect(html).toContain('<span class="-me-[0.45em]">！</span>');
    });

    test('inserts a word joiner before trailing punctuation immediately following the project name', () => {
        const html = renderToStaticMarkup(<>{renderDraftTitle('安静时刻，正适合 Pialo。', 'Pialo')}</>);
        expect(html).toContain('\u2060');
        expect(html).toContain('<span class="-me-[0.45em]">。</span>');
        expect(html).not.toContain('inline-block w-[0.55em]');
    });

    test('leaves Latin punctuation untouched', () => {
        expect(renderGreetingPunctuation('What are we building?')).toBe('What are we building?');
    });
});
