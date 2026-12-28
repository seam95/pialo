import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import http from "node:http";
import type { AddressInfo } from "node:net";

import { configureRuntimeUrlResolver } from "@/lib/runtime-url";
import { loadVisualizationShellAssets } from "@/lib/pi/visualize-assets";
import { getDefaultTheme } from "@/lib/theme/themes";

import { buildStandaloneExportDocument } from "./visualizationDocument";
import { buildSelfContainedExportDocument, collectUsedVizSpecifiers } from "./exportModules";
import { visualizationTheme } from "./visualizationTheme";

const VERSION = "2.0.0";
const FILES = new Map([
  ["shell.css", ".export-shell{display:block}"],
  ["shell-runtime.js", "globalThis.__exportShell = true;"],
  ["tailwind-browser.js", "globalThis.__exportTailwind = true;"],
  ["standalone-host-bridge.js", "globalThis.pialo = Object.freeze({ standalone: true });"],
  ["charts.js", 'export const chart = "charts";'],
  ["widgets-waterfall.js", 'export const waterfall = "waterfall";'],
  ["widgets-calendar.js", 'export const calendar = "calendar";'],
]);

const fragment = [
  '<div class="export-shell">',
  '  <viz-chart><script type="application/json" data-viz-chart>{"type":"line","x":"x","y":"y","data":{"columns":["x","y"],"rows":[["a",1]]}}</script></viz-chart>',
  '  <script type="module">',
  "    import '@pialo/viz/charts';",
  "    import '@pialo/viz/widgets/waterfall';",
  "    // import '@pialo/viz/widgets/calendar';",
  '    const example = "@pialo/viz/widgets/stack-trace";',
  "  </script>",
  "</div>",
].join("\n");

const hits = new Map<string, number>();
let server: http.Server;

beforeAll(async () => {
  server = http.createServer((request, response) => {
    const segments = (request.url ?? "").split("?")[0]?.split("/") ?? [];
    const version = segments.at(-2);
    const asset = segments.at(-1) ?? "";
    if (version !== VERSION) {
      response.writeHead(404).end("not found");
      return;
    }
    hits.set(asset, (hits.get(asset) ?? 0) + 1);
    const content = FILES.get(asset);
    if (content === undefined) {
      response.writeHead(404).end("not found");
      return;
    }
    response.writeHead(200, { "content-type": "text/plain" }).end(content);
  });
  server.listen(0);
  await new Promise<void>((resolveListening) => server.once("listening", resolveListening));
  // SAFETY: server.listen(0) always reports an AddressInfo object once it is listening.
  const address = server.address() as AddressInfo;
  configureRuntimeUrlResolver({ apiBaseUrl: `http://127.0.0.1:${address.port}` });
});

afterAll(async () => {
  await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
});

const theme = visualizationTheme(getDefaultTheme(false), { rem: 16, text: 14, sans: "system-ui", mono: "monospace" });

describe("collectUsedVizSpecifiers", () => {
  test("only real module imports are collected, in order and without duplicates", () => {
    expect(collectUsedVizSpecifiers(fragment)).toEqual([
      "@pialo/viz/charts",
      "@pialo/viz/widgets/waterfall",
    ]);
    expect(collectUsedVizSpecifiers(`${fragment}\n<script type="module">import '@pialo/viz/charts';</script>`)).toEqual([
      "@pialo/viz/charts",
      "@pialo/viz/widgets/waterfall",
    ]);
  });

  test("a viz-chart element collects the charts module even without an import", () => {
    const html = '<div><viz-chart><script type="application/json" data-viz-chart>{"type":"bar","x":"x","y":"y","data":{"columns":["x","y"],"rows":[["a",1]]}}</script></viz-chart></div>';
    expect(collectUsedVizSpecifiers(html)).toEqual(["@pialo/viz/charts"]);
    expect(collectUsedVizSpecifiers('<!-- <viz-chart></viz-chart> --><div>plain</div>')).toEqual([]);
    expect(collectUsedVizSpecifiers('<viz-chart></viz-chart><script type="module">import "@pialo/viz/charts";</script>')).toEqual(["@pialo/viz/charts"]);
  });

  test("dynamic imports count in module and classic scripts", () => {
    const html = '<script type="module">void import("@pialo/viz/widgets/calendar");</script><script>void import("@pialo/viz/charts");</script>';
    expect(collectUsedVizSpecifiers(html)).toEqual(["@pialo/viz/widgets/calendar", "@pialo/viz/charts"]);
  });

  test("string and template examples are ignored, and import without whitespace counts", () => {
    const html = [
      '<script type="module">',
      '  const one = "import \'@pialo/viz/widgets/waterfall\'";',
      '  const two = `import "@pialo/viz/widgets/calendar"`;',
      '  import"@pialo/viz/charts";',
      '</script>',
    ].join("\n");
    expect(collectUsedVizSpecifiers(html)).toEqual(["@pialo/viz/charts"]);
  });

  test("scripts inside HTML comments are ignored", () => {
    const html = '<!-- <script type="module">import "@pialo/viz/widgets/calendar";</script> --><script type="module">import "@pialo/viz/charts";</script>';
    expect(collectUsedVizSpecifiers(html)).toEqual(["@pialo/viz/charts"]);
  });

  test("an export without a semicolon ends at its line and leaves the next import", () => {
    const html = [
      '<script type="module">',
      "  export const answer = 42",
      "  import '@pialo/viz/charts';",
      "  export default { read() { return 1; } }",
      "  import '@pialo/viz/widgets/waterfall';",
      "</script>",
    ].join("\n");
    expect(collectUsedVizSpecifiers(html)).toEqual(["@pialo/viz/charts", "@pialo/viz/widgets/waterfall"]);
  });

  test("a regular expression is skipped, and a division does not start one", () => {
    const html = [
      '<script type="module">',
      "  const apostrophe = /\\'/g;",
      "  import '@pialo/viz/charts';",
      "  const ratio = total / count;",
      "  import '@pialo/viz/widgets/waterfall';",
      '  const quoted = "12" / 3; import \'@pialo/viz/widgets/stack-trace\';',
      "  if (missing) /'/.test(name);",
      "  import '@pialo/viz/widgets/calendar';",
      "</script>",
    ].join("\n");
    expect(collectUsedVizSpecifiers(html)).toEqual([
      "@pialo/viz/charts",
      "@pialo/viz/widgets/waterfall",
      "@pialo/viz/widgets/stack-trace",
      "@pialo/viz/widgets/calendar",
    ]);
  });

  test("a dynamic import inside a template expression is collected", () => {
    const html = [
      '<script type="module">',
      "  const ready = `${await import('@pialo/viz/charts').then(() => 'ok')}`;",
      "  const nested = `outer ${`inner ${import('@pialo/viz/widgets/calendar')}`}`;",
      "</script>",
    ].join("\n");
    expect(collectUsedVizSpecifiers(html)).toEqual(["@pialo/viz/charts", "@pialo/viz/widgets/calendar"]);
  });

  test("a from inside braces is a name, so the clause ends at the real from", () => {
    const html = [
      '<script type="module">',
      "  import { from } from '@pialo/viz/charts';",
      "  export { run as from } from '@pialo/viz/widgets/waterfall';",
      "</script>",
    ].join("\n");
    expect(collectUsedVizSpecifiers(html)).toEqual(["@pialo/viz/charts", "@pialo/viz/widgets/waterfall"]);
  });

  test("only the published modules are collected", () => {
    const html = [
      '<script type="module">',
      "  import '@pialo/viz/-bad';",
      '  import "@pialo/viz/unknown";',
      "  import * as charts from '@pialo/viz/charts';",
      "</script>",
    ].join("\n");
    expect(collectUsedVizSpecifiers(html)).toEqual(["@pialo/viz/charts"]);
  });

  test("comments follow the HTML rules of the fragment validator", () => {
    const scriptWith = (code: string): string => `<script type="module">${code}</script>`;
    const charts = scriptWith("import '@pialo/viz/charts';");
    const calendar = scriptWith("import '@pialo/viz/widgets/calendar';");

    expect(collectUsedVizSpecifiers(`<scripting></scripting><!-- ${calendar} -->${charts}`)).toEqual(["@pialo/viz/charts"]);
    expect(collectUsedVizSpecifiers(`<!-- ${calendar} --!>${charts}`)).toEqual(["@pialo/viz/charts"]);
    expect(collectUsedVizSpecifiers(`<!--->${calendar}`)).toEqual(["@pialo/viz/widgets/calendar"]);
    expect(collectUsedVizSpecifiers(`<!-->${calendar}`)).toEqual(["@pialo/viz/widgets/calendar"]);
    expect(collectUsedVizSpecifiers(`<STYLE>a<!--b</STYLE><script>/* --> */ void import("@pialo/viz/charts");</script>`)).toEqual(["@pialo/viz/charts"]);
    expect(collectUsedVizSpecifiers(`<SCRIPT>/* lead */\n<!--\nvoid import("@pialo/viz/charts");\n</SCRIPT>`)).toEqual(["@pialo/viz/charts"]);
  });
});

describe("buildSelfContainedExportDocument", () => {
  test("inlines the shell and exactly the modules the fragment imports", async () => {
    const shell = await loadVisualizationShellAssets(VERSION);
    const document = await buildSelfContainedExportDocument({
      html: fragment,
      title: "Latency",
      theme,
      shell,
      version: VERSION,
    });

    expect(document).toContain(".export-shell");
    expect(document).toContain("__exportShell");
    expect(document).toContain("__exportTailwind");
    expect(document).toContain("standalone-host-bridge");
    expect(document).toContain("data:text/javascript;base64,");

    const importmap = /<script type="importmap">([\s\S]*?)<\/script>/.exec(document)?.[1] ?? "";
    // SAFETY: the test builds the importmap itself, so its shape is known.
    const imports = (JSON.parse(importmap) as { imports: Record<string, string> }).imports;
    expect(Object.keys(imports)).toEqual(["@pialo/viz/charts", "@pialo/viz/widgets/waterfall"]);
    const charts = imports["@pialo/viz/charts"] ?? "";
    expect(charts.startsWith("data:text/javascript;base64,")).toBe(true);
    expect(atob(charts.split(",")[1] ?? "")).toContain('"charts"');
    expect(document).not.toContain("widgets-calendar");

    expect([...hits.keys()].sort()).toEqual([
      "charts.js",
      "shell-runtime.js",
      "shell.css",
      "standalone-host-bridge.js",
      "tailwind-browser.js",
      "widgets-waterfall.js",
    ]);
  });

  test("a specifier outside the published modules is left out instead of failing the export", async () => {
    const shell = await loadVisualizationShellAssets(VERSION);
    const document = await buildSelfContainedExportDocument({
      html: '<div><script type="module">import "@pialo/viz/-bad";\nimport "@pialo/viz/charts";</script></div>',
      title: "Modules",
      theme,
      shell,
      version: VERSION,
    });

    const importmap = /<script type="importmap">([\s\S]*?)<\/script>/.exec(document)?.[1] ?? "";
    // SAFETY: the test builds the importmap itself, so its shape is known.
    const imports = (JSON.parse(importmap) as { imports: Record<string, string> }).imports;
    expect(Object.keys(imports)).toEqual(["@pialo/viz/charts"]);
  });

  test("a fragment with a chart but no import gets the charts module and the pre-import", async () => {
    const shell = await loadVisualizationShellAssets(VERSION);
    const document = await buildSelfContainedExportDocument({
      html: '<div><viz-chart><script type="application/json" data-viz-chart>{"type":"line","x":"x","y":"y","data":{"columns":["x","y"],"rows":[["a",1]]}}</script></viz-chart></div>',
      title: "Chart",
      theme,
      shell,
      version: VERSION,
    });

    expect(document).toContain('<script type="module" data-pialo-charts>import "@pialo/viz/charts";</script>');
    const importmap = /<script type="importmap">([\s\S]*?)<\/script>/.exec(document)?.[1] ?? "";
    // SAFETY: the test builds the importmap itself, so its shape is known.
    const imports = (JSON.parse(importmap) as { imports: Record<string, string> }).imports;
    expect(Object.keys(imports)).toEqual(["@pialo/viz/charts"]);
  });

  test("embeds downloaded scripts without credentials and limits the fallback to the failed CDN", async () => {
    const shell = await loadVisualizationShellAssets(VERSION);
    const html = '<script src="https://unpkg.com/demo.js"></script><script>new Chart(canvas, config)</script>';
    const input = { html, shell, title: 'Plot', theme, version: VERSION };
    const request = spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
      expect(options?.credentials).toBe('omit');
      expect(options?.redirect).toBe('error');
      expect(options?.referrerPolicy).toBe('no-referrer');
      if (String(url).includes('unpkg')) return new Response('', { status: 404 });
      return new Response('window.Chart = class {}', { headers: { 'Content-Type': 'application/javascript' } });
    });
    const warnings: string[] = [];
    try {
      await expect(buildSelfContainedExportDocument({ ...input, offlineOnly: true })).rejects.toThrow('offline');
      expect(request).not.toHaveBeenCalled();
      const document = await buildSelfContainedExportDocument({ ...input, offlineOnly: false, onNetworkRequired: () => warnings.push('online') });
      expect(request).toHaveBeenCalledTimes(2);
      expect(warnings).toEqual(['online']);
      expect(document).toContain('src="data:text/javascript;base64,' + btoa('window.Chart = class {}'));
      expect(document).toContain('src="https://unpkg.com/demo.js"');
      expect(document).toContain('data: https://unpkg.com;');
      expect(document).not.toContain('https://cdn.jsdelivr.net');
      expect(document).not.toContain('unsafe-eval');
      expect(document).toContain('connect-src blob: data:');
    } finally {
      request.mockRestore();
    }
  });

  test('a classic script loading a relative module keeps its original base URL', async () => {
    const shell = await loadVisualizationShellAssets(VERSION);
    const html = '<script src="https://unpkg.com/library/index.js"></script>';
    const request = spyOn(globalThis, 'fetch').mockResolvedValue(new Response('import("./chart.js")', { headers: { 'content-type': 'text/javascript' } }));
    try {
      const document = await buildSelfContainedExportDocument({ html, shell, title: 'Plot', theme, version: VERSION, offlineOnly: false });
      expect(document).toContain('src="https://unpkg.com/library/index.js"');
    } finally {
      request.mockRestore();
    }
  });

  test("the standalone document keeps modules out when nothing is imported", () => {
    const document = buildStandaloneExportDocument({
      html: "<div>plain</div>",
      title: "Plain",
      theme,
      shell: { css: "", runtime: "", tailwind: "", bridge: "" },
    });
    expect(document).toContain("<div>plain</div>");
    expect(document).toContain('<script type="importmap">{"imports":{}}</script>');
  });
});
