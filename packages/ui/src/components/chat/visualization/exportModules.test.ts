import { afterAll, beforeAll, describe, expect, test } from "bun:test";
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
