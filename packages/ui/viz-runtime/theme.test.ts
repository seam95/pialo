import { describe, expect, test } from "bun:test";

import * as chartsTheme from "./theme";
import * as widgetsTheme from "./widgets/theme";

describe("theme helpers", () => {
  test("the chart and widget copies expose the same symbols", () => {
    expect(Object.keys(widgetsTheme).sort()).toEqual(Object.keys(chartsTheme).sort());
  });
});
