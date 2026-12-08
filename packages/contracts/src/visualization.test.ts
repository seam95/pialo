import { describe, expect, test } from "bun:test";

import {
  extractVisualizationRefs,
  extractVisualizationRefsFromBlocks,
  parseVisualizationRefBlock,
  SUPPORTED_VIZ_MODULES,
  validateTweakRegistration,
  VIZ_MODULE_ASSET,
  validateVisualizationStatePayload,
  VIZ_MODULE_SPECIFIER,
  VISUALIZATION_FENCE_LANGUAGE,
  VISUALIZATION_MAX_TITLE_LENGTH,
  VISUALIZATION_STATE_MAX_BYTES,
  VISUALIZATION_TWEAK_MAX_BYTES,
  VISUALIZATION_TWEAK_MAX_CONTROLS,
  VISUALIZATION_TWEAK_MAX_OPTIONS,
  VISUALIZATION_TWEAK_MAX_TARGETS,
  VIZ_ASSETS_VERSION,
  VISUALIZATION_MAX_BYTES,
} from "./index.js";
import type { WireJson } from "./index.js";

const ABSOLUTE = "/Users/alice/.config/pialo/visualizations/sessions/sess_1/latency.html";

// SAFETY: the fixture is JSON text parsed at runtime; the payload can carry prototype keys the type does not express.
const wireOf = (text: string): WireJson => JSON.parse(text) as WireJson;

const fence = (body: string, info = VISUALIZATION_FENCE_LANGUAGE): string =>
  `\`\`\`${info}\n${body}\n\`\`\``;

describe("visualization constants", () => {
  test("the shared module list is the six fragment specifiers and the specifier accepts only those", () => {
    expect(SUPPORTED_VIZ_MODULES).toEqual([
      "charts",
      "widgets/calendar",
      "widgets/flame-chart",
      "widgets/stack-trace",
      "widgets/waterfall",
      "tweak",
    ]);
    expect(SUPPORTED_VIZ_MODULES.map((name) => VIZ_MODULE_ASSET[name])).toEqual([
      "charts",
      "widgets-calendar",
      "widgets-flame-chart",
      "widgets-stack-trace",
      "widgets-waterfall",
      "tweak",
    ]);
    for (const name of SUPPORTED_VIZ_MODULES) {
      expect(VIZ_MODULE_SPECIFIER.test(`@pialo/viz/${name}`)).toBe(true);
    }
    expect(VIZ_MODULE_SPECIFIER.test("@pialo/viz/widgets/flame-chart")).toBe(true);
    for (const specifier of [
      "@pialo/viz",
      "@pialo/viz/",
      "@pialo/viz/-bad",
      "@pialo/viz/charts/extra",
      "@pialo/viz/Charts",
      "@pialo/viz/widgets",
      "@pialo/viz/widgets-flame-chart",
      "pialo/viz/charts",
      "@pialo/viz/charts ",
    ]) {
      expect(VIZ_MODULE_SPECIFIER.test(specifier)).toBe(false);
    }
  });

  test("the fence language, size caps and asset version are fixed", () => {
    expect(VISUALIZATION_FENCE_LANGUAGE).toBe("pialo-visualize");
    expect(VISUALIZATION_MAX_BYTES).toBe(1_000_000);
    expect(VISUALIZATION_MAX_TITLE_LENGTH).toBe(120);
    expect(VIZ_ASSETS_VERSION).toBe("1.0.0");
  });
});

describe("parseVisualizationRefBlock", () => {
  test("a minimal ref keeps only its path", () => {
    expect(parseVisualizationRefBlock(JSON.stringify({ path: ABSOLUTE }))).toEqual({ path: ABSOLUTE });
  });

  test("a ref may carry a mode and a title", () => {
    expect(
      parseVisualizationRefBlock(JSON.stringify({ path: ABSOLUTE, mode: "wide", title: "Latency" })),
    ).toEqual({ path: ABSOLUTE, mode: "wide", title: "Latency" });
    expect(parseVisualizationRefBlock(JSON.stringify({ path: ABSOLUTE, mode: "regular" }))).toEqual({
      path: ABSOLUTE,
      mode: "regular",
    });
  });

  test("surrounding whitespace and Windows absolute paths are accepted", () => {
    expect(parseVisualizationRefBlock(`\n  ${JSON.stringify({ path: "C:\\tmp\\a.html" })}  \n`)).toEqual({
      path: "C:\\tmp\\a.html",
    });
    expect(parseVisualizationRefBlock(JSON.stringify({ path: "\\\\server\\share\\a.html" }))).toEqual({
      path: "\\\\server\\share\\a.html",
    });
  });

  test("a relative or empty path is refused", () => {
    expect(parseVisualizationRefBlock(JSON.stringify({ path: "latency.html" }))).toBeNull();
    expect(parseVisualizationRefBlock(JSON.stringify({ path: "./latency.html" }))).toBeNull();
    expect(parseVisualizationRefBlock(JSON.stringify({ path: "" }))).toBeNull();
    expect(parseVisualizationRefBlock(JSON.stringify({ path: 42 }))).toBeNull();
    expect(parseVisualizationRefBlock(JSON.stringify({ path: `${ABSOLUTE}\u0000` }))).toBeNull();
    expect(parseVisualizationRefBlock(JSON.stringify({}))).toBeNull();
  });

  test("an unknown mode or an over-long title is refused", () => {
    expect(parseVisualizationRefBlock(JSON.stringify({ path: ABSOLUTE, mode: "full" }))).toBeNull();
    expect(
      parseVisualizationRefBlock(
        JSON.stringify({ path: ABSOLUTE, title: "x".repeat(VISUALIZATION_MAX_TITLE_LENGTH + 1) }),
      ),
    ).toBeNull();
    expect(
      parseVisualizationRefBlock(
        JSON.stringify({ path: ABSOLUTE, title: "x".repeat(VISUALIZATION_MAX_TITLE_LENGTH) }),
      ),
    ).toEqual({ path: ABSOLUTE, title: "x".repeat(VISUALIZATION_MAX_TITLE_LENGTH) });
  });

  test("a blank title is dropped rather than kept as an empty string", () => {
    expect(parseVisualizationRefBlock(JSON.stringify({ path: ABSOLUTE, title: "   " }))).toEqual({
      path: ABSOLUTE,
    });
  });

  test("invalid JSON and non-object payloads are refused", () => {
    expect(parseVisualizationRefBlock("{")).toBeNull();
    expect(parseVisualizationRefBlock("")).toBeNull();
    expect(parseVisualizationRefBlock("null")).toBeNull();
    expect(parseVisualizationRefBlock(JSON.stringify([{ path: ABSOLUTE }]))).toBeNull();
    expect(parseVisualizationRefBlock(JSON.stringify(ABSOLUTE))).toBeNull();
  });
});

describe("extractVisualizationRefs", () => {
  test("top-level fences are numbered in order with their offsets", () => {
    const source = `Intro.\n\n${fence(JSON.stringify({ path: "/a.html" }))}\n\nMiddle.\n\n${fence(
      JSON.stringify({ path: "/b.html", mode: "wide" }),
    )}\n`;
    const refs = extractVisualizationRefs(source);

    expect(refs.map((ref) => [ref.refIndex, ref.path, ref.mode])).toEqual([
      [0, "/a.html", undefined],
      [1, "/b.html", "wide"],
    ]);
    expect(refs[0]?.raw).toBe(fence(JSON.stringify({ path: "/a.html" })));
    expect(refs[0]?.startOffset).toBe(source.indexOf("```pialo-visualize"));
    expect(source.slice(refs[1]?.startOffset, refs[1]?.endOffset)).toBe(
      fence(JSON.stringify({ path: "/b.html", mode: "wide" })),
    );
  });

  test("numbering continues from the supplied start index", () => {
    const source = `${fence(JSON.stringify({ path: "/a.html" }))}\n${fence(
      JSON.stringify({ path: "/b.html" }),
    )}`;
    expect(extractVisualizationRefs(source, 4).map((ref) => ref.refIndex)).toEqual([4, 5]);
  });

  test("fences a reader cannot see as top-level blocks are left alone", () => {
    const source = [
      "An example inside four backticks:",
      "````markdown",
      fence(JSON.stringify({ path: "/nested-a.html" })),
      "````",
      "",
      "> ```pialo-visualize",
      `> ${JSON.stringify({ path: "/quoted.html" })}`,
      "> ```",
      "",
      "- a list item",
      "",
      `  \`\`\`${VISUALIZATION_FENCE_LANGUAGE}`,
      `  ${JSON.stringify({ path: "/listed.html" })}`,
      "  ```",
      "",
      "    ```pialo-visualize",
      `    ${JSON.stringify({ path: "/indented-code.html" })}`,
      "    ```",
      "",
      fence(JSON.stringify({ path: "/literal.html" }), `${VISUALIZATION_FENCE_LANGUAGE} literal`),
      "",
      fence(JSON.stringify({ path: "/real.html" })),
    ].join("\n");

    expect(extractVisualizationRefs(source).map((ref) => ref.path)).toEqual(["/real.html"]);
  });

  test("a top-level fence after a list item ends the list for the fences below it", () => {
    const source = [
      "- a list item",
      "",
      fence(JSON.stringify({ path: "/top.html" })),
      "",
      `  \`\`\`${VISUALIZATION_FENCE_LANGUAGE}`,
      `  ${JSON.stringify({ path: "/after.html" })}`,
      "  ```",
    ].join("\n");

    expect(extractVisualizationRefs(source).map((ref) => [ref.refIndex, ref.path])).toEqual([
      [0, "/top.html"],
      [1, "/after.html"],
    ]);
  });

  test("a quote or a fence outside the list content ends the list", () => {
    const quoted = [
      "- a list item",
      "> quoted text",
      `  \`\`\`${VISUALIZATION_FENCE_LANGUAGE}`,
      `  ${JSON.stringify({ path: "/quoted.html" })}`,
      "  ```",
    ].join("\n");
    expect(extractVisualizationRefs(quoted).map((ref) => ref.path)).toEqual(["/quoted.html"]);

    const shallow = [
      "- a list item",
      ` \`\`\`${VISUALIZATION_FENCE_LANGUAGE}`,
      ` ${JSON.stringify({ path: "/shallow.html" })}`,
      " ```",
    ].join("\n");
    expect(extractVisualizationRefs(shallow).map((ref) => ref.path)).toEqual(["/shallow.html"]);
  });

  test("a fence that is not a visualization ref does not consume a number", () => {
    const source = [
      fence("not json at all"),
      fence(JSON.stringify({ path: "/a.html" })),
      fence(JSON.stringify({ path: "relative.html" })),
      fence(JSON.stringify({ path: "/b.html" })),
    ].join("\n");

    expect(extractVisualizationRefs(source).map((ref) => ref.path)).toEqual(["/a.html", "/b.html"]);
  });

  test("other languages and inline code are ignored", () => {
    const source = [
      `Inline \`\`\`${VISUALIZATION_FENCE_LANGUAGE}\`\`\` stays inline.`,
      fence(JSON.stringify({ path: "/mermaid.html" }), "mermaid"),
      fence(JSON.stringify({ path: "/plain.html" }), ""),
    ].join("\n");

    expect(extractVisualizationRefs(source)).toEqual([]);
  });

  test("an unterminated fence at the end still yields its ref", () => {
    const source = `Before.\n\n\`\`\`${VISUALIZATION_FENCE_LANGUAGE}\n${JSON.stringify({ path: "/a.html" })}`;
    const refs = extractVisualizationRefs(source);

    expect(refs.map((ref) => ref.path)).toEqual(["/a.html"]);
    expect(refs[0]?.endOffset).toBe(source.length);
  });

  test("a tilde fence counts because the markdown reader treats it as a code block", () => {
    const source = `~~~pialo-visualize\n${JSON.stringify({ path: "/a.html" })}\n~~~`;
    expect(extractVisualizationRefs(source).map((ref) => ref.path)).toEqual(["/a.html"]);
  });
});

describe("extractVisualizationRefsFromBlocks", () => {
  test("each text block is numbered after the blocks before it", () => {
    const first = `One.\n${fence(JSON.stringify({ path: "/a.html" }))}`;
    const second = `Two.\n${fence(JSON.stringify({ path: "/b.html" }))}`;

    expect(extractVisualizationRefsFromBlocks([first, "no refs here", second]).map((ref) => [ref.refIndex, ref.path])).toEqual([
      [0, "/a.html"],
      [1, "/b.html"],
    ]);
  });

  test("an unterminated fence does not swallow the next block", () => {
    const first = `\`\`\`${VISUALIZATION_FENCE_LANGUAGE}\n${JSON.stringify({ path: "/a.html" })}`;
    const second = fence(JSON.stringify({ path: "/b.html" }));

    expect(extractVisualizationRefsFromBlocks([first, second]).map((ref) => ref.path)).toEqual([
      "/a.html",
      "/b.html",
    ]);
  });

  test("an empty message has no refs", () => {
    expect(extractVisualizationRefsFromBlocks([])).toEqual([]);
    expect(extractVisualizationRefsFromBlocks(["", "   "])).toEqual([]);
  });
});


const control = (fields: WireJson): WireJson => ({
  id: "pricing-card:0",
  kind: "range",
  label: "Control",
  value: 8,
  ...fields,
});

const target = (controls: WireJson[], overrides: WireJson = {}): WireJson => ({
  groupId: "pricing-card",
  title: "Pricing card",
  visible: true,
  ...overrides,
  controls,
});

const registration = (...targets: WireJson[]): WireJson => ({ activeVariant: "Compact", targets });

const validRegistration = (): WireJson => registration(target([
  control({ id: "pricing-card:0", kind: "range", label: "Radius", value: 8, min: 0, max: 24, step: 1, unit: "px", reference: "--card-radius" }),
  control({ id: "pricing-card:1", kind: "color", label: "Accent", value: "#3b82f6", reference: "--card-accent" }),
  control({ id: "pricing-card:2", kind: "toggle", label: "Shadow", value: true, reference: "--card-shadow" }),
  control({ id: "pricing-card:3", kind: "select", label: "Density", value: "cozy", options: ["compact", "cozy"], reference: "--card-density" }),
]));

describe("validateVisualizationStatePayload", () => {
  test("accepts a JSON payload within the byte cap", () => {
    const result = validateVisualizationStatePayload({
      modelContent: { filter: "errors", range: 7 },
      privateContent: { scroll: 3, hidden: true },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toEqual({
      modelContent: { filter: "errors", range: 7 },
      privateContent: { scroll: 3, hidden: true },
    });
  });

  test("accepts explicit null halves", () => {
    const result = validateVisualizationStatePayload({ modelContent: null, privateContent: null });
    expect(result.ok).toBe(true);
  });

  test("rejects a payload above 16 KiB of UTF-8", () => {
    expect(VISUALIZATION_STATE_MAX_BYTES).toBe(16 * 1024);
    const oversized = validateVisualizationStatePayload({
      modelContent: "x".repeat(VISUALIZATION_STATE_MAX_BYTES),
      privateContent: null,
    });
    expect(oversized.ok).toBe(false);
  });

  test("rejects values JSON cannot carry", () => {
    // SAFETY: the fixtures carry values a JSON boundary cannot produce; the validator must still reject them.
    const rejected: WireJson[] = [
      { modelContent: { value: Number.NaN }, privateContent: null },
      { modelContent: { value: Number.POSITIVE_INFINITY }, privateContent: null },
      { modelContent: { value: undefined }, privateContent: null },
      { modelContent: { value: () => 1 }, privateContent: null },
      { modelContent: { value: Symbol("x") }, privateContent: null },
      { modelContent: { nested: [{ value: Number.NEGATIVE_INFINITY }] }, privateContent: null },
    ] as WireJson[];
    for (const input of rejected) {
      expect(validateVisualizationStatePayload(input).ok).toBe(false);
    }
  });

  test("rejects prototype keys at any depth and inside arrays", () => {
    for (const key of ["__proto__", "constructor", "prototype"]) {
      const parsed = wireOf(`{"modelContent":{"${key}":{"filter":"errors"}},"privateContent":null}`);
      const result = validateVisualizationStatePayload(parsed);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.errors.join(" ")).toContain(key);

      const nested = wireOf(`{"modelContent":{"a":{"${key}":{"filter":"errors"}}},"privateContent":null}`);
      expect(validateVisualizationStatePayload(nested).ok).toBe(false);

      const listed = wireOf(`{"modelContent":[{"${key}":{"filter":"errors"}}],"privateContent":null}`);
      expect(validateVisualizationStatePayload(listed).ok).toBe(false);
    }
  });

  test("rejects image attachments", () => {
    const result = validateVisualizationStatePayload({
      modelContent: { preview: { type: "image", data: "AAAA", mimeType: "image/png" } },
      privateContent: null,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toContain("image");
  });

  test("requires both halves of the payload", () => {
    expect(validateVisualizationStatePayload({ modelContent: null }).ok).toBe(false);
    expect(validateVisualizationStatePayload({ privateContent: null }).ok).toBe(false);
    // SAFETY: one fixture keeps an explicit undefined half, which a JSON payload can still carry at runtime.
    const undefinedHalf = [{ modelContent: { value: undefined }, privateContent: null }] as WireJson[];
    if (undefinedHalf[0]) expect(validateVisualizationStatePayload(undefinedHalf[0]).ok).toBe(false);
    expect(validateVisualizationStatePayload(null).ok).toBe(false);
  });
});

describe("validateTweakRegistration", () => {
  test("accepts a registration and keeps its values", () => {
    const result = validateTweakRegistration(validRegistration());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.activeVariant).toBe("Compact");
    expect(result.data.targets[0]?.controls.map((item) => [item.kind, item.value, item.reference])).toEqual([
      ["range", 8, "--card-radius"],
      ["color", "#3b82f6", "--card-accent"],
      ["toggle", true, "--card-shadow"],
      ["select", "cozy", "--card-density"],
    ]);
  });

  test("rejects more than 12 controls in one container", () => {
    const controls = Array.from({ length: 13 }, (_, index) => control({ id: `pricing-card:${index}`, kind: "toggle", label: `Toggle ${index}`, value: true }));
    expect(VISUALIZATION_TWEAK_MAX_CONTROLS).toBe(12);
    expect(validateTweakRegistration(registration(target(controls))).ok).toBe(false);
  });

  test("rejects repeated container ids", () => {
    expect(validateTweakRegistration(registration(target([]), target([]))).ok).toBe(false);
  });

  test("rejects more than 12 select options", () => {
    const options = Array.from({ length: 13 }, (_, index) => `option-${index}`);
    const select = control({ kind: "select", label: "Density", value: "cozy", options });
    expect(VISUALIZATION_TWEAK_MAX_OPTIONS).toBe(12);
    expect(validateTweakRegistration(registration(target([select]))).ok).toBe(false);
  });

  test("accepts exactly 64 containers", () => {
    const at = Array.from({ length: 64 }, (_, index) => target(
      [control({ id: `group-${index}:0`, kind: "toggle", label: "On", value: true })],
      { groupId: `group-${index}`, title: `Group ${index}` },
    ));
    expect(VISUALIZATION_TWEAK_MAX_TARGETS).toBe(64);
    expect(validateTweakRegistration(registration(...at)).ok).toBe(true);
  });

  test("rejects more than 64 containers and a payload above 16 KiB", () => {
    const repeated = Array.from({ length: 65 }, (_, index) => target(
      [control({ id: `group-${index}:0`, kind: "toggle", label: "On", value: true })],
      { groupId: `group-${index}`, title: `Group ${index}` },
    ));
    expect(VISUALIZATION_TWEAK_MAX_TARGETS).toBe(64);
    expect(validateTweakRegistration(registration(...repeated)).ok).toBe(false);

    const heavy = registration(target([control({ label: "L".repeat(VISUALIZATION_TWEAK_MAX_BYTES) })]));
    expect(validateTweakRegistration(heavy).ok).toBe(false);
  });

  test("rejects an unsafe reference token", () => {
    for (const reference of ["has space", "<script>", "a/b", "a\"b", "x".repeat(65)]) {
      const color = control({ kind: "color", label: "Accent", value: "#3b82f6", reference });
      expect(validateTweakRegistration(registration(target([color]))).ok).toBe(false);
    }
  });

  test("rejects an invalid color", () => {
    for (const value of ["red", "#12", "#12345", "rgb(0,0,0)", "#GGGGGG"]) {
      const color = control({ kind: "color", label: "Accent", value });
      expect(validateTweakRegistration(registration(target([color]))).ok).toBe(false);
    }
    for (const value of ["#abc", "#A1B2C3", "#a1b2c3d4"]) {
      const color = control({ kind: "color", label: "Accent", value });
      expect(validateTweakRegistration(registration(target([color]))).ok).toBe(true);
    }
  });

  test("rejects a value that does not match its control kind", () => {
    const mismatched = [
      control({ kind: "range", label: "Radius", value: "8" }),
      control({ kind: "toggle", label: "Shadow", value: 1 }),
      control({ kind: "select", label: "Density", value: "wide", options: ["compact", "cozy"] }),
    ];
    for (const item of mismatched) {
      expect(validateTweakRegistration(registration(target([item]))).ok).toBe(false);
    }
  });

  test("rejects a control id repeated in another container", () => {
    const first = target([control({ id: "shared:0", kind: "toggle", label: "On", value: true })]);
    const second = target([control({ id: "shared:0", kind: "toggle", label: "Off", value: false })], { groupId: "second-card" });
    const result = validateTweakRegistration(registration(first, second));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toContain("shared:0");
  });

  test("rejects a missing or oversized title", () => {
    expect(validateTweakRegistration(registration(target([], { title: "" }))).ok).toBe(false);
    expect(validateTweakRegistration(registration(target([], { title: "T".repeat(121) }))).ok).toBe(false);
  });
});
