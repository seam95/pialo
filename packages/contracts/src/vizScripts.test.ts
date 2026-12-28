import { describe, expect, test } from 'bun:test';
import { embedVizScripts, prepareVizScripts } from './vizScripts.js';

describe('visualization script dependencies', () => {
  test('examples and locally bound names do not cause network requests', () => {
    const html = [
      '<!-- <script src="https://unpkg.com/demo"></script> -->',
      '<template><script>d3.select("svg")</script></template>',
      '<textarea><script>new Chart()</script></textarea>',
      '<script type="application/json">{"value":"d3.select"}</script>',
      '<script>const sample = "new Chart()"; /* d3.select() */</script>',
      '<script>class Chart {} new Chart(); const d3 = {}; d3.color</script>',
    ].join('');
    expect(prepareVizScripts(html, true)).toEqual({ ok: true, html, scripts: [] });
  });

  test('inline code receives each global once, before its first use', () => {
    const html = '<div>İ</div><script>new Chart(ctx, options)</script><script>new Chart(ctx, opts); d3.select("svg")</script>';
    const result = prepareVizScripts(html, false);
    if (!result.ok) throw new Error(result.reason);
    expect(result.scripts).toHaveLength(2);
    expect(result.html.endsWith(html)).toBe(true);
    expect(result.scripts.every(({ integrity }) => integrity.startsWith('sha384-'))).toBe(true);
    expect(prepareVizScripts(html, true).ok).toBe(false);
  });

  test('a self-closing illustration does not hide a later dependency', () => {
    const html = '<svg viewBox="0 0 5 5"/><script>const total = `Sum: ${d3.sum([1, 2])}`;</script>';
    expect(prepareVizScripts(html, true).ok).toBe(false);
    const plan = prepareVizScripts(html, false);
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.scripts[0]?.src).toContain('/d3@');
    expect(prepareVizScripts('<math/><script src="https://unpkg.com/three"></script>', true).ok).toBe(false);
  });

  test('property names, regular expressions and previous classic bindings stay local', () => {
    const html = '<script>class Chart {}</script><script>new Chart(); data.d3.sales; /d3./.test(text)</script>';
    expect(prepareVizScripts(html, true)).toMatchObject({ ok: true, scripts: [] });
  });

  test('remote module imports respect the policy and stay executable after export', () => {
    const html = '<script type="module">import * as d3 from "https://esm.sh/d3@7"; d3.sum([]); import("https://unpkg.com/x")</script>';
    expect(prepareVizScripts(html, true).ok).toBe(false);
    expect(prepareVizScripts(html.replace('esm.sh', 'example.org'), false).ok).toBe(false);
    const plan = prepareVizScripts(html, false);
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.scripts.map((item) => item.src)).toEqual(['https://esm.sh/d3@7', 'https://unpkg.com/x']);
    const result = embedVizScripts(plan, [null, 'data:text/javascript;base64,YQ==']);
    expect(result.origins).toEqual(['https://esm.sh']);
    expect(result.html).toBe(html.replace('https://unpkg.com/x', 'data:text/javascript;base64,YQ=='));
  });

  test('only script URLs are replaced, even when the same URL is displayed as text', () => {
    const url = 'https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js';
    const html = `<p>${url}</p><SCRIPT title="example > sample" data-src="x" SRC='${url}'></SCRIPT><script>d3.select('p')</script>`;
    const plan = prepareVizScripts(html, false);
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.scripts.map((s) => s.src)).toEqual([url]);
    const output = embedVizScripts(plan, ['data:text/javascript;base64,YQ==']);
    expect(output.origins).toEqual([]);
    expect(output.html).toContain(`<p>${url}</p>`);
    expect(output.html).toContain('src="data:text/javascript;base64,YQ=="');
    expect(output.html).toContain('data-src="x"');
  });
});
