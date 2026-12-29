import { defineClassListRule } from "../shared/class-context.ts";

const ARBITRARY_FONT_SIZE = /(^|[\s:!])text-\[\d+(?:\.\d+)?(?:px|rem)\](?=$|[\s!])/;

export const noArbitraryFontSizeRule = defineClassListRule({
  description: "Disallow literal px/rem font-size utilities that bypass --font-scale.",
  messageId: "arbitraryFontSize",
  message:
    "Use typography-* classes or theme text-* utilities instead of text-[Npx]/text-[Nrem]. Literal sizes bypass --font-scale and stop scaling when users adjust font size.",
  test: (value) => ARBITRARY_FONT_SIZE.test(value),
});
