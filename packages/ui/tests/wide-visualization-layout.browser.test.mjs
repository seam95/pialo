// Opt in with PIALO_TEST_CHROME=/path/to/chrome node --test packages/ui/tests/wide-visualization-layout.browser.test.mjs
// Starts an isolated Vite fixture, never the Pialo application server.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { CdpClient, createPageTarget, launchChrome, reservePort, resolveChrome, wait } from '../../../scripts/perf/cdp.mjs';

const repo = fileURLToPath(new URL('../../../', import.meta.url));

async function createWideVizFixture() {
    const { createServer } = await import('vite');
    mkdirSync(path.join(repo, 'tmp'), { recursive: true });
    const fixture = mkdtempSync(path.join(repo, 'tmp/wide-viz-layout-'));
    writeFileSync(
        path.join(fixture, 'index.html'),
        '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/fixture.ts"></script></body></html>',
    );
    writeFileSync(path.join(fixture, 'fixture.ts'), `
        import '@/index.css';

        const root = document.getElementById('root');
        root.innerHTML = \`
            <div style="position:relative;width:100vw;height:100vh;">
                <div class="absolute inset-0" data-chat-viewport="">
                    <div class="chat-scroll absolute inset-0 overflow-y-auto overflow-x-hidden">
                        <div class="chat-message-column relative">
                            <div class="message-content-text leading-relaxed overflow-hidden">
                                <div class="viz-container viz-wide-container" style="height:120px;box-sizing:border-box;">
                                    <div style="display:flex;justify-content:space-between;">
                                        <span data-viz-left>title</span>
                                        <span data-viz-right>actions</span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        \`;

        window.measureWideViz = ({ dir = 'ltr', fontSize = '16px', chatWidth = null, mobilePointer = false } = {}) => {
            const html = document.documentElement;
            html.dir = dir;
            html.style.fontSize = fontSize;
            html.classList.toggle('mobile-pointer', mobilePointer);
            html.classList.remove('desktop-runtime');
            if (chatWidth) html.setAttribute('data-chat-width', chatWidth);
            else html.removeAttribute('data-chat-width');

            const scroller = document.querySelector('.chat-scroll');
            const content = document.querySelector('.message-content-text');
            const frame = document.querySelector('.viz-wide-container');
            const left = document.querySelector('[data-viz-left]');
            const right = document.querySelector('[data-viz-right]');

            void frame.offsetWidth;

            const style = getComputedStyle(content);
            const scrollerRect = scroller.getBoundingClientRect();
            const contentRect = content.getBoundingClientRect();
            const frameRect = frame.getBoundingClientRect();
            const leftRect = left.getBoundingClientRect();
            const rightRect = right.getBoundingClientRect();

            return {
                overflowX: style.overflowX,
                overflowY: style.overflowY,
                display: style.display,
                scrollerWidth: scrollerRect.width,
                scrollerLeft: scrollerRect.left,
                scrollerRight: scrollerRect.right,
                scrollerScrollWidth: scroller.scrollWidth,
                scrollerClientWidth: scroller.clientWidth,
                contentWidth: contentRect.width,
                contentLeft: contentRect.left,
                contentRight: contentRect.right,
                frameWidth: frameRect.width,
                frameLeft: frameRect.left,
                frameRight: frameRect.right,
                leftVisible: leftRect.left >= scrollerRect.left - 0.5 && leftRect.right <= scrollerRect.right + 0.5,
                rightVisible: rightRect.left >= scrollerRect.left - 0.5 && rightRect.right <= scrollerRect.right + 0.5,
            };
        };
    `);
    const server = await createServer({
        configFile: false,
        root: fixture,
        logLevel: 'error',
        cacheDir: path.join(fixture, '.vite'),
        css: { postcss: repo },
        resolve: { alias: { '@': path.join(repo, 'packages/ui/src') } },
        server: { host: '127.0.0.1', port: 0, fs: { allow: [repo, fixture] } },
    });
    try {
        await server.listen();
    } catch (error) {
        await server.close();
        rmSync(fixture, { recursive: true, force: true });
        throw error;
    }
    return {
        url: server.resolvedUrls.local[0],
        fixture,
        async close() {
            await server.close();
            rmSync(fixture, { recursive: true, force: true });
        },
    };
}

let chrome;
try {
    chrome = resolveChrome(process.env.PIALO_TEST_CHROME);
} catch (error) {
    if (process.env.PIALO_TEST_CHROME) throw error;
}

test('wide visualizations expand without clipping or horizontal scrolling in message content', {
    skip: !chrome && 'Set PIALO_TEST_CHROME to run the browser regression',
    timeout: 120_000,
}, async () => {
    const fixture = await createWideVizFixture();
    let browser;
    let client;
    const evaluate = async (expression) => {
        const result = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
        return result.result.value;
    };
    const until = async (expression) => {
        const deadline = Date.now() + 15_000;
        while (Date.now() < deadline) {
            if (await evaluate(expression)) return;
            await wait(25);
        }
        assert.fail(`Timed out waiting for ${expression}`);
    };
    try {
        const port = await reservePort();
        browser = launchChrome({
            chrome,
            port,
            profileDir: path.join(fixture.fixture, 'profile'),
            headless: true,
            extraArgs: ['--no-sandbox', '--disable-dev-shm-usage'],
        });
        const target = await createPageTarget(port);
        client = new CdpClient(target.webSocketDebuggerUrl);
        await client.connect();
        await client.send('Page.enable');
        await client.send('Page.navigate', { url: fixture.url });
        await until(`location.href === ${JSON.stringify(fixture.url)} && typeof window.measureWideViz === "function"`);

        await client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
        const desktop = await evaluate('window.measureWideViz()');
        assert.equal(desktop.overflowX, 'visible', `desktop overflowX: ${JSON.stringify(desktop)}`);
        assert.equal(desktop.overflowY, 'visible', `desktop overflowY: ${JSON.stringify(desktop)}`);
        assert.equal(desktop.display, 'flow-root', `desktop display: ${JSON.stringify(desktop)}`);
        assert.ok(desktop.frameWidth > desktop.contentWidth + 100, `desktop should expand: ${JSON.stringify(desktop)}`);
        assert.ok(desktop.frameLeft >= desktop.scrollerLeft - 0.5 && desktop.frameRight <= desktop.scrollerRight + 0.5, `desktop frame stays in scroller: ${JSON.stringify(desktop)}`);
        assert.equal(desktop.leftVisible, true, `desktop left edge clipped: ${JSON.stringify(desktop)}`);
        assert.equal(desktop.rightVisible, true, `desktop right edge clipped: ${JSON.stringify(desktop)}`);
        assert.equal(desktop.scrollerScrollWidth, desktop.scrollerClientWidth, `desktop scroller must not scroll horizontally: ${JSON.stringify(desktop)}`);

        const rtl = await evaluate('window.measureWideViz({ dir: "rtl" })');
        assert.equal(rtl.overflowX, 'visible', `rtl overflowX: ${JSON.stringify(rtl)}`);
        assert.equal(rtl.overflowY, 'visible', `rtl overflowY: ${JSON.stringify(rtl)}`);
        assert.ok(rtl.frameWidth > rtl.contentWidth + 100, `rtl should expand: ${JSON.stringify(rtl)}`);
        assert.ok(rtl.frameLeft >= rtl.scrollerLeft - 0.5 && rtl.frameRight <= rtl.scrollerRight + 0.5, `rtl frame stays in scroller: ${JSON.stringify(rtl)}`);
        assert.equal(rtl.leftVisible, true, `rtl left edge clipped: ${JSON.stringify(rtl)}`);
        assert.equal(rtl.rightVisible, true, `rtl right edge clipped: ${JSON.stringify(rtl)}`);

        await client.send('Emulation.setDeviceMetricsOverride', { width: 700, height: 800, deviceScaleFactor: 1, mobile: false });
        const scaled = await evaluate('window.measureWideViz({ fontSize: "13px" })');
        assert.equal(scaled.overflowX, 'visible', `scaled 700px/13px overflowX: ${JSON.stringify(scaled)}`);
        assert.equal(scaled.overflowY, 'visible', `scaled 700px/13px overflowY: ${JSON.stringify(scaled)}`);
        assert.ok(scaled.frameWidth > scaled.contentWidth + 20, `scaled 700px/13px should expand: ${JSON.stringify(scaled)}`);

        await client.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 768, deviceScaleFactor: 1, mobile: true });
        const tablet = await evaluate('window.measureWideViz({ mobilePointer: true })');
        assert.equal(tablet.overflowX, 'visible', `tablet touch overflowX: ${JSON.stringify(tablet)}`);
        assert.equal(tablet.overflowY, 'visible', `tablet touch overflowY: ${JSON.stringify(tablet)}`);
        assert.ok(tablet.frameWidth > tablet.contentWidth + 100, `tablet touch should expand: ${JSON.stringify(tablet)}`);

        await client.send('Emulation.setDeviceMetricsOverride', { width: 600, height: 800, deviceScaleFactor: 1, mobile: false });
        const narrow = await evaluate('window.measureWideViz()');
        assert.ok(Math.abs(narrow.frameWidth - narrow.contentWidth) < 1, `narrow should match column width: ${JSON.stringify(narrow)}`);

        await client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
        for (const chatWidth of ['wider', 'full']) {
            const mode = await evaluate(`window.measureWideViz({ chatWidth: ${JSON.stringify(chatWidth)} })`);
            assert.ok(Math.abs(mode.frameWidth - mode.contentWidth) < 1, `${chatWidth} should not expand past column: ${JSON.stringify(mode)}`);
        }
    } finally {
        client?.close();
        if (browser && browser.exitCode === null) {
            const exited = once(browser, 'exit');
            browser.kill('SIGTERM');
            await Promise.race([exited, wait(3_000)]);
            if (browser.exitCode === null) browser.kill('SIGKILL');
        }
        await fixture.close();
    }
});
