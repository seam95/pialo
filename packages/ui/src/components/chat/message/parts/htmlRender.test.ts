import { describe, expect, test } from 'bun:test';
import { Script } from 'node:vm';

import { Window } from 'happy-dom';

import { getDefaultTheme } from '@/lib/theme/themes';

import {
    buildHtmlRenderDocument,
    clampHtmlRenderHeight,
    htmlRenderFileName,
    htmlRenderSubmitReply,
    htmlRenderTheme,
    readHtmlRenderFrameMessage,
    type HtmlRenderTheme,
} from './htmlRender';

const theme: HtmlRenderTheme = {
    appearance: 'dark',
    variables: { '--background': '#111', '--foreground': '#eee', 'not-a-variable': 'x', '--evil': 'red;}</style><script>' },
};

const bootstrapAt = (document: string) => document.indexOf('<style id="tr-html-render-theme">');
const HIGHLIGHT = '::highlight(tr-chat-quote),::highlight(tr-chat-quote-focus),::highlight(tr-chat-quote-flash){background-color:var(--tr-quote-mark,rgba(127,127,127,.35))}';

describe('buildHtmlRenderDocument', () => {
    test('puts the bootstrap first in the head, ahead of the page\'s own styles', () => {
        const page = '<!doctype html><html><head><style>p{color:red}</style></head><body><p>a</p></body></html>';
        const document = buildHtmlRenderDocument(page, theme);
        expect(bootstrapAt(document)).toBeGreaterThan(document.indexOf('<head>'));
        expect(bootstrapAt(document)).toBeLessThan(document.indexOf('<style>p{color:red}'));
        expect(document).toContain('<body><p>a</p></body>');
    });

    test('adds a head to a page without one', () => {
        expect(buildHtmlRenderDocument('<html><body>x</body></html>', theme).startsWith('<html><head><meta charset')).toBe(true);
        expect(buildHtmlRenderDocument('<!DOCTYPE html><body>x</body>', theme).startsWith('<!DOCTYPE html><head><meta charset')).toBe(true);
        const bare = buildHtmlRenderDocument('<p>bare</p>', theme);
        expect(bare.startsWith('<!doctype html><head>')).toBe(true);
        expect(bare.endsWith('</head><p>bare</p>')).toBe(true);
    });

    test('never lands inside a script or comment that mentions a head', () => {
        const page = '<!-- <head> --><script>const s = "<head>";</script><html><head></head><body></body></html>';
        const document = buildHtmlRenderDocument(page, theme);
        expect(document.startsWith('<!-- <head> --><script>const s = "<head>";</script><html><head><meta')).toBe(true);
    });

    test('stops the bounce only for a contained frame, in a style a theme switch leaves alone', () => {
        const contained = '<style>html{overscroll-behavior:none}</style>';
        expect(buildHtmlRenderDocument('<p>a</p>', theme)).not.toContain(contained);
        expect(buildHtmlRenderDocument('<p>a</p>', theme, { contained: true })).toContain(contained);
    });

    test('runs Tailwind inside the page, after the sheet that fixes the layer order', () => {
        const document = buildHtmlRenderDocument('<p class="flex">a</p>', theme);
        const themeSheet = document.indexOf('<style id="tr-html-render-theme">');
        const tailwindSheet = document.indexOf('<style type="text/tailwindcss">');
        const tailwindScript = document.indexOf('<script>"use strict";(()=>{var kr=');
        const bootstrap = document.indexOf('<script>(function(){var s=document.getElementById');
        expect(document.indexOf('@layer theme,base,pialo,components,utilities;@layer pialo{:root{')).toBe(themeSheet + '<style id="tr-html-render-theme">'.length);
        expect(tailwindSheet).toBeGreaterThan(themeSheet);
        expect(tailwindScript).toBeGreaterThan(tailwindSheet);
        expect(bootstrap).toBeGreaterThan(tailwindScript);
        expect(document.slice(tailwindSheet, tailwindScript)).toContain('@import "tailwindcss";@theme inline{--color-background:var(--background);');
        expect(document.slice(tailwindSheet, tailwindScript)).toContain('--color-muted-foreground:var(--muted-foreground);');
        expect(document.slice(tailwindSheet, tailwindScript)).toContain('--color-chart-6:var(--chart-6);}');
    });

    test('keeps the base styles under the utilities in the pialo layer, and the quote highlight out of it', () => {
        const document = buildHtmlRenderDocument('<p>a</p>', theme);
        const sheet = document.slice(document.indexOf('<style id="tr-html-render-theme">'), document.indexOf('</style>'));
        const layerBody = sheet.slice(sheet.indexOf('@layer pialo{'), sheet.indexOf(`}${HIGHLIGHT}`));
        expect(layerBody).toContain('html{background:transparent;');
        expect(layerBody).toContain('a{color:var(--primary)}');
        expect(layerBody).toContain('img,svg,video,canvas,iframe,object,embed{max-width:100%');
        expect(layerBody).toContain('h1,h2,h3,h4,h5,h6{font-weight:600;line-height:1.3}');
        expect(layerBody).toContain('.tr-button{');
        expect(sheet.endsWith(`}${HIGHLIGHT}`)).toBe(true);
    });

    // happy-dom ignores @layer rules, so this proves the runtime runs and compiles, not the cascade.
    test('compiles the utilities a page uses inside the document, with the theme tokens inlined', async () => {
        const page = '<html><body><div class="flex gap-2 bg-card text-muted-foreground"><span class="text-destructive">x</span></div></body></html>';
        const window = new Window({
            url: 'https://pialo.local/',
            settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true },
        });
        const outputSheet = () => [...window.document.querySelectorAll('style')]
            .find((style) => !style.id && style.getAttribute('type') !== 'text/tailwindcss');
        window.document.write(buildHtmlRenderDocument(page, htmlRenderTheme(getDefaultTheme(false), { rem: 14, text: 14, sans: 'sans', mono: 'mono' })));
        for (let ticks = 0; ticks < 200 && !outputSheet()?.textContent; ticks++) await Promise.resolve();
        const compiled = (outputSheet()?.textContent ?? '').replace(/\s+/g, ' ');
        expect(compiled).toContain('@layer theme, base, components, utilities;');
        expect(compiled).toContain('.flex { display: flex; }');
        expect(compiled).toContain('.gap-2 { gap: calc(var(--spacing) * 2); }');
        expect(compiled).toContain('.bg-card { background-color: var(--card); }');
        expect(compiled).toContain('.text-muted-foreground { color: var(--muted-foreground); }');
        expect(compiled).toContain('.text-destructive { color: var(--destructive); }');
    });

    test('keeps the page\'s own charset and viewport', () => {
        const page = '<html><head><meta charset="windows-1251"><meta name="viewport" content="width=600"></head></html>';
        const document = buildHtmlRenderDocument(page, theme);
        expect(document.match(/<meta charset/g)).toHaveLength(1);
        expect(document.match(/name="viewport"/g)).toHaveLength(1);
    });

    test('relays the page\'s selection and its clearing to the host', () => {
        const document = buildHtmlRenderDocument('<p>a</p>', theme);
        expect(document).toContain('"pialo:html-render:selection"');
        expect(document).toContain('addEventListener("selectionchange"');
        expect(document).toContain('window.getSelection()');
    });

    test('answers the host\'s clear, marks and reveal messages, and reports clicks on marks', () => {
        const document = buildHtmlRenderDocument('<p>a</p>', theme);
        for (const type of ['clear-selection', 'marks', 'reveal', 'mark-click']) {
            expect(document).toContain(`"pialo:html-render:${type}"`);
        }
        expect(document).toContain('CSS.highlights');
        expect(document).toContain('::highlight(tr-chat-quote)');
        expect(document).toContain('--tr-quote-mark');
    });

    test('writes only well-formed variables and strips characters that would close the rule', () => {
        const document = buildHtmlRenderDocument('<p>a</p>', theme);
        expect(document).toContain(':root{color-scheme:dark;--background:#111;--foreground:#eee;--evil:red/stylescript;}');
        expect(document).not.toContain('not-a-variable');
    });

    test('parses every injected script, so the page can size itself and answer', () => {
        const document = buildHtmlRenderDocument('<p>a</p>', theme);
        const scripts = [...document.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
            .filter((match) => !match[0].startsWith('<script type="application/json"'));
        expect(scripts).toHaveLength(4);
        expect(scripts[0]?.[0].startsWith('<script data-pialo-sandbox-storage>')).toBe(true);
        const failures = scripts.flatMap((script) => {
            try {
                new Script(script[1] ?? '');
                return [];
            } catch (error) {
                return [error instanceof Error ? error.message : String(error)];
            }
        });
        expect(failures).toEqual([]);
    });
});

describe('answer state', () => {
    test('gives a page that asks ready option and button classes, kept across a theme switch', () => {
        const document = buildHtmlRenderDocument('<p>a</p>', theme);
        for (const rule of ['.tr-options{', '.tr-option{', '.tr-option[aria-pressed=true]{', '.tr-button{']) {
            expect(document.split(rule).length - 1).toBe(2);
        }
    });

    test('gives every page the ready kit classes the tool description names, kept across a theme switch', () => {
        const document = buildHtmlRenderDocument('<p>a</p>', theme);
        for (const rule of ['.tr-box{', '.tr-muted{', '.tr-table{', '.tr-num{', '.tr-badge{', '.tr-badge[data-tone=error]{', '.tr-dot{', '.tr-bar{', '.tr-field{', '.tr-input{', '.tr-switch{', '.tr-segmented{', '.tr-button[data-variant=outline]{', '.tr-button[data-variant=destructive]{']) {
            expect(document.split(`}${rule}`).length - 1).toBe(2);
        }
    });

    test('carries the page\'s answer as JSON that no data can break out of', () => {
        const document = buildHtmlRenderDocument('<p>a</p>', theme, { answerState: { waiting: false, answer: { note: '</script><script>alert(1)</script>' } } });
        const start = document.indexOf('<script type="application/json" id="tr-html-render-answer">');
        const json = document.slice(document.indexOf('>', start) + 1, document.indexOf('</script>', start));
        expect(JSON.parse(json)).toEqual({ waiting: false, answer: { note: '</script><script>alert(1)</script>' }, declineLabel: 'Decline' });
        expect(document.match(/<\/script>/g)?.length).toBe(5);
    });

    test('starts a page as not waiting unless told', () => {
        expect(buildHtmlRenderDocument('<p>a</p>', theme)).toContain('{"waiting":false,"answer":null,');
    });

    test('names the page\'s Decline in the chat\'s language', () => {
        expect(buildHtmlRenderDocument('<p>a</p>', theme, { declineLabel: 'Відхилити' })).toContain('"declineLabel":"Відхилити"');
    });
});

describe('readHtmlRenderFrameMessage', () => {
    test('reads pialo.submit as an MCP Apps ui/message', () => {
        const data = {
            jsonrpc: '2.0',
            id: 1,
            method: 'ui/message',
            params: { role: 'user', content: [{ type: 'text', text: ' Layout B ' }], _meta: { 'pialo/data': { layout: 'b' } } },
        };
        expect(readHtmlRenderFrameMessage({ data })).toEqual({ kind: 'submit', id: 1, submission: { summary: 'Layout B', data: { layout: 'b' } } });
        expect(readHtmlRenderFrameMessage({ data: { ...data, params: { ...data.params, _meta: undefined } } }))
            .toEqual({ kind: 'submit', id: 1, submission: { summary: 'Layout B', data: null } });
        expect(readHtmlRenderFrameMessage({ data: { ...data, method: 'tools/call' } })).toBeNull();
        expect(readHtmlRenderFrameMessage({ data: { ...data, params: { ...data.params, role: 'assistant' } } })).toBeNull();
    });

    test('answers a submit with an empty result or an error', () => {
        expect(htmlRenderSubmitReply(3)).toEqual({ jsonrpc: '2.0', id: 3, result: {} });
        expect(htmlRenderSubmitReply(3, 'nope')).toEqual({ jsonrpc: '2.0', id: 3, error: { code: -32000, message: 'nope' } });
    });

    test('reads the size and link messages the bootstrap posts', () => {
        expect(readHtmlRenderFrameMessage({ data: { type: 'pialo:html-render:size', height: 321.5 } })).toEqual({ kind: 'size', height: 321.5 });
        expect(readHtmlRenderFrameMessage({ data: { type: 'pialo:html-render:open-link', url: 'https://example.com/a' } }))
            .toEqual({ kind: 'open-link', url: 'https://example.com/a' });
    });

    test('reads a selection the page reports, trimmed, and its cleared form', () => {
        const rect = { top: 4, left: 8, width: 120, height: 18 };
        expect(readHtmlRenderFrameMessage({ data: { type: 'pialo:html-render:selection', text: '  picked words \n', rect } }))
            .toEqual({ kind: 'selection', text: 'picked words', rect });
        const none = { top: 0, left: 0, width: 0, height: 0 };
        expect(readHtmlRenderFrameMessage({ data: { type: 'pialo:html-render:selection', text: '', rect: none } }))
            .toEqual({ kind: 'selection', text: '', rect: none });
    });

    test('reads editor dismissal only on an empty selection', () => {
        const data = { type: 'pialo:html-render:selection', text: '', rect: { top: 0, left: 0, width: 0, height: 0 }, dismiss: true };
        expect(readHtmlRenderFrameMessage({ data })).toEqual({ kind: 'selection', text: '', rect: data.rect, dismiss: true });
        expect(readHtmlRenderFrameMessage({ data: { ...data, text: 'prose' } }))
            .toEqual({ kind: 'selection', text: 'prose', rect: data.rect });
        expect(readHtmlRenderFrameMessage({ data: { ...data, dismiss: 'true' } })).toBeNull();
    });

    test('rejects a malformed or oversized selection', () => {
        const type = 'pialo:html-render:selection';
        const rect = { top: 0, left: 0, width: 10, height: 10 };
        expect(readHtmlRenderFrameMessage({ data: { type, rect } })).toBeNull();
        expect(readHtmlRenderFrameMessage({ data: { type, text: 'a' } })).toBeNull();
        expect(readHtmlRenderFrameMessage({ data: { type, text: 5, rect } })).toBeNull();
        expect(readHtmlRenderFrameMessage({ data: { type, text: 'a', rect: { ...rect, width: -1 } } })).toBeNull();
        expect(readHtmlRenderFrameMessage({ data: { type, text: 'a', rect: { ...rect, top: Number.NaN } } })).toBeNull();
        expect(readHtmlRenderFrameMessage({ data: { type, text: 'a', rect: { ...rect, left: 'x' } } })).toBeNull();
        expect(readHtmlRenderFrameMessage({ data: { type, text: 'a'.repeat(20_001), rect } })).toBeNull();
    });

    test('reads the anchor a selection carries, dropping a malformed one rather than the selection', () => {
        const type = 'pialo:html-render:selection';
        const rect = { top: 4, left: 8, width: 120, height: 18 };
        const anchor = { text: 'picked words', prefix: 'the ', suffix: ' here', start: 4 };
        expect(readHtmlRenderFrameMessage({ data: { type, text: 'picked words', rect, anchor } }))
            .toEqual({ kind: 'selection', text: 'picked words', rect, anchor });
        expect(readHtmlRenderFrameMessage({ data: { type, text: 'picked words', rect, anchor: { ...anchor, page: { partId: 'x' } } } }))
            .toEqual({ kind: 'selection', text: 'picked words', rect, anchor });
        for (const bad of [{ ...anchor, start: -1 }, { ...anchor, text: 5 }, { text: 'a' }, 'nope']) {
            expect(readHtmlRenderFrameMessage({ data: { type, text: 'picked words', rect, anchor: bad } }))
                .toEqual({ kind: 'selection', text: 'picked words', rect });
        }
        expect(readHtmlRenderFrameMessage({ data: { type, text: '', rect, anchor } })).toEqual({ kind: 'selection', text: '', rect });
    });

    test('reads a click on a quote mark, or on none', () => {
        const type = 'pialo:html-render:mark-click';
        const rect = { top: 4, left: 8, width: 120, height: 18 };
        expect(readHtmlRenderFrameMessage({ data: { type, id: 'mark-1', rect } })).toEqual({ kind: 'mark-click', id: 'mark-1', rect });
        expect(readHtmlRenderFrameMessage({ data: { type, id: '', rect } })).toEqual({ kind: 'mark-click', id: '', rect });
        expect(readHtmlRenderFrameMessage({ data: { type, rect } })).toBeNull();
        expect(readHtmlRenderFrameMessage({ data: { type, id: 'm', rect: { ...rect, width: -1 } } })).toBeNull();
        expect(readHtmlRenderFrameMessage({ data: { type, id: 'm'.repeat(201), rect } })).toBeNull();
    });

    test('reads Escape the page passed on for its selection', () => {
        expect(readHtmlRenderFrameMessage({ data: { type: 'pialo:html-render:selection-escape', key: 'k' } }))
            .toEqual({ kind: 'selection-escape' });
    });

    test('reads the direction of a scroll gesture the page passed on', () => {
        const type = 'pialo:html-render:scroll';
        expect(readHtmlRenderFrameMessage({ data: { type, direction: 'up' } })).toEqual({ kind: 'scroll', direction: 'up' });
        expect(readHtmlRenderFrameMessage({ data: { type, direction: 'down' } })).toEqual({ kind: 'scroll', direction: 'down' });
        expect(readHtmlRenderFrameMessage({ data: { type, direction: 'left' } })).toBeNull();
        expect(readHtmlRenderFrameMessage({ data: { type } })).toBeNull();
    });

    test('ignores anything else, including links that are not http(s)', () => {
        expect(readHtmlRenderFrameMessage({ data: { type: 'pialo:html-render:open-link', url: 'javascript:alert(1)' } })).toBeNull();
        expect(readHtmlRenderFrameMessage({ data: { type: 'pialo:html-render:open-link', url: 'mailto:hi@example.com' } }))
            .toEqual({ kind: 'open-link', url: 'mailto:hi@example.com' });
        expect(readHtmlRenderFrameMessage({ data: { type: 'pialo:html-render:size', height: -1 } })).toBeNull();
        expect(readHtmlRenderFrameMessage({ data: { type: 'other', height: 10 } })).toBeNull();
        expect(readHtmlRenderFrameMessage({ data: 'pialo:html-render:size' })).toBeNull();
        expect(readHtmlRenderFrameMessage({ data: null })).toBeNull();
    });
});

describe('helpers', () => {
    test('gives the frame the full page height, between its minimum and the runaway ceiling', () => {
        expect(clampHtmlRenderHeight(10)).toBe(48);
        expect(clampHtmlRenderHeight(300.2)).toBe(301);
        expect(clampHtmlRenderHeight(5000)).toBe(5000);
        expect(clampHtmlRenderHeight(1_000_000)).toBe(20_000);
    });

    test('names the download after the page title', () => {
        expect(htmlRenderFileName('Q3 revenue: by region / product')).toBe('Q3 revenue by region product.html');
        expect(htmlRenderFileName('  ')).toBe('page.html');
    });
});

describe('htmlRenderTheme', () => {
    test('leads the chart series with the accent and follows it with the fixed set for the mode', () => {
        const fonts = { rem: 16, text: 14, sans: 'sans-serif', mono: 'monospace' };
        for (const dark of [true, false]) {
            const theme = getDefaultTheme(dark);
            const { appearance, variables } = htmlRenderTheme(theme, fonts);
            expect(appearance).toBe(dark ? 'dark' : 'light');
            expect(variables['--chart-1']).toBe(theme.colors.primary.base);
            const series = [2, 3, 4, 5, 6].map((index) => variables[`--chart-${index}`]);
            expect(series).toEqual(dark
                ? ['#60a5fa', '#2dd4bf', '#a78bfa', '#f472b6', '#a3e635']
                : ['#2563eb', '#0d9488', '#7c3aed', '#db2777', '#65a30d']);
        }
    });

    test('defines every variable the kit classes read, in both modes', () => {
        const fonts = { rem: 16, text: 14, sans: 'sans-serif', mono: 'monospace' };
        const document = buildHtmlRenderDocument('<p>a</p>', theme);
        const read = new Set(Array.from(document.matchAll(/var\((--tr-[a-z0-9-]+)/g), (match) => match[1]));
        for (const local of ['--tr-tone', '--tr-tone-text']) read.delete(local);
        for (const dark of [true, false]) {
            const { variables } = htmlRenderTheme(getDefaultTheme(dark), fonts);
            expect([...read].filter((name) => !(name in variables))).toEqual([]);
        }
    });

    test('gives the page the chat\'s text size as its root font size', () => {
        const { variables } = htmlRenderTheme(getDefaultTheme(false), { rem: 19.2, text: 16.8, sans: 'sans-serif', mono: 'monospace' });
        expect(variables['--tr-text']).toBe('16.8px');
        expect(buildHtmlRenderDocument('<p>a</p>', { appearance: 'light', variables })).toContain('font-size:var(--tr-text,14px)');
    });
});
