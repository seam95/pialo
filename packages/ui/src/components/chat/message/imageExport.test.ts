import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';


import { cloneMessageImageExportSource, fitMessageImageExportLayout, MESSAGE_IMAGE_EXPORT_EXCLUDE_ATTRIBUTE, resolveMessageImageExportPixelRatio, resolveMessageImageExportWidth, widenMessageImageExportOverflow } from './imageExport';

const browser = new Window({ url: 'http://localhost/' });
browser.document.write('<!doctype html><html><head></head><body></body></html>');
Object.assign(globalThis, {
    window: browser,
    document: browser.document, Event: browser.Event, CustomEvent: browser.CustomEvent,
    navigator: browser.navigator,
    localStorage: browser.localStorage,
    sessionStorage: browser.sessionStorage,
    HTMLElement: browser.HTMLElement,
    HTMLAnchorElement: browser.HTMLAnchorElement,
    Element: browser.Element,
    Node: browser.Node,
    Text: browser.Text,
    SVGElement: browser.SVGElement,
    MutationObserver: browser.MutationObserver,
    DOMParser: browser.DOMParser,
    DOMRect: browser.DOMRect,
    XMLSerializer: browser.XMLSerializer,
    IntersectionObserver: browser.IntersectionObserver,
    ResizeObserver: browser.ResizeObserver,
    requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
    cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
    customElements: browser.customElements,
});
const requests: string[] = [];
const _bootstrapPaths = new Set(['/api/fs/home', '/api/location', '/api/session-folders', '/api/config/settings']);
const fetchBoundary = spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    requests.push(url);
    if (url.endsWith('/api/fs/home')) return Response.json({ home: '/project' });
    if (url.endsWith('/api/location')) return Response.json({ directory: '/project', project: { directory: '/project' } });
    if (new URL(url, browser.location.href).pathname === '/api/session-folders') return new Response(null, { status: 404 });
    if (new URL(url, browser.location.href).pathname === '/api/config/settings') return Response.json({});
    if (url.startsWith('data:')) return new Response(new Uint8Array([1, 2, 3]));
    throw new Error(`Unexpected export request: ${url}`);
});
afterAll(() => { fetchBoundary.mockRestore(); return browser.happyDOM.abort(); });

describe('message image export', () => {
    test('omits favicon and native controls without removing content or mutating the source', () => {
        const source = document.createElement('div');
        source.innerHTML = `
            <span ${MESSAGE_IMAGE_EXPORT_EXCLUDE_ATTRIBUTE}="true">
                <img src="https://icons.duckduckgo.com/ip3/example.com.ico" alt="">
            </span>
            <div data-export-ignore><button>Copy</button></div>
            <p>Message content</p>
            <img src="data:image/png;base64,content" alt="Message image">
        `;
        const clone = cloneMessageImageExportSource(source);
        expect(Boolean(clone.querySelector(`[${MESSAGE_IMAGE_EXPORT_EXCLUDE_ATTRIBUTE}="true"]`))).toBe(false);
        expect(Boolean(clone.querySelector('img[src^="https://icons.duckduckgo.com/"]'))).toBe(false);
        expect(Boolean(clone.querySelector('[data-export-ignore]'))).toBe(false);
        expect(clone.textContent).toContain('Message content');
        expect(Boolean(clone.querySelector('img[alt="Message image"]'))).toBe(true);
        expect(Boolean(source.querySelector(`[${MESSAGE_IMAGE_EXPORT_EXCLUDE_ATTRIBUTE}="true"]`))).toBe(true);
        expect(Boolean(source.querySelector('[data-export-ignore]'))).toBe(true);
    });

    test('canvas width follows the message column instead of the widest line', () => {
        const column = document.createElement('div');
        column.getBoundingClientRect = () => ({ width: 720.5 }) as DOMRect;
        expect(resolveMessageImageExportWidth(column)).toBe(721);
        expect(resolveMessageImageExportWidth(document.createElement('div'))).toBe(0);
        expect(resolveMessageImageExportWidth(null)).toBe(0);
    });

    test('pixel ratio decreases near the squash limit and stops at the density floor', () => {
        expect(resolveMessageImageExportPixelRatio(769, 1055)).toBe(2);
        expect(resolveMessageImageExportPixelRatio(10000, 1000)).toBe(1.63);
        expect(resolveMessageImageExportPixelRatio(40000, 1000)).toBe(0.5);
        expect(resolveMessageImageExportPixelRatio(1000, 40000)).toBe(0.5);
    });

    test('un-clips an unwrappable block and reports the canvas growth it needs', () => {
        const root = document.createElement('div');
        const scroller = document.createElement('div');
        scroller.style.overflowX = 'auto';
        scroller.style.overflowY = 'hidden';
        scroller.style.maxWidth = '100%';
        root.style.width = '721px';
        const table = document.createElement('table');
        const paragraph = document.createElement('p');
        scroller.append(table);
        root.append(scroller, paragraph);
        root.getBoundingClientRect = () => new DOMRect(0, 0, 721, 100);
        table.getBoundingClientRect = () => new DOMRect(0, 0, 961, 50);
        paragraph.getBoundingClientRect = () => new DOMRect(0, 50, 700, 50);

        expect(widenMessageImageExportOverflow(root)).toEqual({ left: 0, right: 240 });
        expect(scroller.style.overflowX).toBe('visible');
        expect(scroller.style.overflowY).toBe('visible');
        expect(scroller.style.width).toBe('max-content');
        expect(scroller.style.maxWidth).toBe('none');
        expect(root.style.width).toBe('721px');
    });

    test('ignores overflow in the clipped MathML twin of a visible formula', () => {
        const root = document.createElement('div');
        root.innerHTML = '<span style="clip: rect(1px, 1px, 1px, 1px)"><span>MathML</span></span><span>Visible formula</span>';
        document.body.append(root);
        const hiddenFormula = root.querySelector('span span')!;
        root.getBoundingClientRect = () => new DOMRect(0, 0, 721, 100);
        hiddenFormula.getBoundingClientRect = () => new DOMRect(-1000, 0, 2000, 50);
        root.lastElementChild!.getBoundingClientRect = () => new DOMRect(0, 0, 700, 50);
        try {
            expect(widenMessageImageExportOverflow(root)).toEqual({ left: 0, right: 0 });
            expect(root.firstElementChild!.getAttribute('style')).toBe('clip: rect(1px, 1px, 1px, 1px)');
        } finally {
            root.remove();
        }
    });

    test('leaves the layout alone when every block fits the column', () => {
        const root = document.createElement('div');
        const scroller = document.createElement('div');
        scroller.style.overflowX = 'auto';
        const paragraph = document.createElement('p');
        scroller.append(paragraph);
        root.append(scroller);
        root.getBoundingClientRect = () => new DOMRect(0, 0, 721, 100);
        paragraph.getBoundingClientRect = () => new DOMRect(0, 0, 700, 50);

        expect(widenMessageImageExportOverflow(root)).toEqual({ left: 0, right: 0 });
        expect(scroller.style.overflowX).toBe('auto');
        expect(scroller.style.width).toBe('');
    });

    test('measures both edges again after releasing a formula width cap', () => {
        const root = document.createElement('div');
        root.innerHTML = '<div style="overflow: hidden"><span>Formula</span></div>';
        const scroller = root.firstElementChild as HTMLElement;
        const formula = scroller.firstElementChild!;
        root.getBoundingClientRect = () => new DOMRect(100, 0, 721, 100);
        formula.getBoundingClientRect = () => scroller.style.width === 'max-content'
            ? new DOMRect(-100, 0, 1100, 50)
            : new DOMRect(100, 0, 1000, 50);
        expect(widenMessageImageExportOverflow(root)).toEqual({ left: 200, right: 179 });
    });

    test('reserves left overflow and anchors an RTL column without changing its text direction', () => {
        const wrapper = document.createElement('div');
        wrapper.style.direction = 'rtl';
        const root = document.createElement('div');
        root.innerHTML = '<div style="overflow: auto"><table></table></div>';
        wrapper.append(root);
        document.body.append(wrapper);
        root.getBoundingClientRect = () => new DOMRect(100, 0, 721, 100);
        root.querySelector('table')!.getBoundingClientRect = () => new DOMRect(-140, 0, 961, 50);
        try {
            fitMessageImageExportLayout(wrapper, root, 721);
            expect(wrapper.style.direction).toBe('ltr');
            expect(root.style.direction).toBe('rtl');
            expect(root.style.width).toBe('721px');
            expect(root.style.marginLeft).toBe('240px');
            expect(root.style.marginRight).toBe('auto');
            expect(wrapper.style.width).toBe('961px');
            expect((root.firstElementChild as HTMLElement).style.overflowX).toBe('visible');
        } finally {
            wrapper.remove();
        }
    });

    test('always forwards fontEmbedCSS even when empty so html-to-image skips stylesheet CORS scanning', async () => {
        const { saveMessageImageExport } = await import('./imageExport');
        const seenOptions: Array<{ fontEmbedCSS: string }> = [];
        const source = document.createElement('div');
        source.textContent = 'Export';
        document.body.append(source);
        const anchorClick = spyOn(browser.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        const origCreateObjectUrl = URL.createObjectURL;
        const origRevokeObjectUrl = URL.revokeObjectURL;
        URL.createObjectURL = () => 'blob:export';
        URL.revokeObjectURL = () => {};
        try {
            await saveMessageImageExport({
                source,
                width: 400,
                fileName: 'msg.png',
                prepareFontCss: async () => '',
                toPngOverride: async (_node, options) => {
                    seenOptions.push(options);
                    return 'data:image/png;base64,ok';
                },
            });
            expect(seenOptions).toHaveLength(1);
            expect('fontEmbedCSS' in seenOptions[0]).toBe(true);
            expect(seenOptions[0].fontEmbedCSS).toBe('');
        } finally {
            anchorClick.mockRestore();
            URL.createObjectURL = origCreateObjectUrl;
            URL.revokeObjectURL = origRevokeObjectUrl;
            source.remove();
        }
    });
});
