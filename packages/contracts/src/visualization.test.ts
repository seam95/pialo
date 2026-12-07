import { describe, expect, test } from "bun:test";

import {
  extractVisualizationRefs,
  extractVisualizationRefsFromBlocks,
  parseVisualizationRefBlock,
  VISUALIZATION_FENCE_LANGUAGE,
  VISUALIZATION_MAX_TITLE_LENGTH,
  VIZ_ASSETS_VERSION,
  VISUALIZATION_MAX_BYTES,
} from "./index.js";

const ABSOLUTE = "/Users/alice/.config/pialo/visualizations/sessions/sess_1/latency.html";

const fence = (body: string, info = VISUALIZATION_FENCE_LANGUAGE): string =>
  `\`\`\`${info}\n${body}\n\`\`\``;

describe("visualization constants", () => {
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
