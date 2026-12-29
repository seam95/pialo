import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

import { insideClassList } from "../shared/class-context.ts";
import { isBusinessUiFile } from "../shared/scope.ts";

const PALETTE_COLOR =
  /(?:^|[\s:!])(?:bg|text|border(?:-[trblxy])?|ring|outline|from|via|to|fill|stroke|decoration|shadow|accent|caret|divide|placeholder)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}(?:\/(?:\d+|\[[^\]]+\]))?(?=$|[\s!])/;
const NEUTRAL_COLOR =
  /(?:^|[\s:!])(?:bg|text|border(?:-[trblxy])?|ring|outline|from|via|to|fill|stroke|decoration|shadow|accent|caret|divide|placeholder)-(?:white|black)(?:\/(?:\d+|\[[^\]]+\]))?(?=$|[\s!])/;
const ARBITRARY_COLOR_UTILITY =
  /(?:^|[\s:!])(?:bg|text|border(?:-[trblxy])?|ring|outline|from|via|to|fill|stroke|decoration|shadow|accent|caret|divide|placeholder)-\[([^\]]+)\]/g;
const HEX_COLOR = /#[0-9a-fA-F]{3,8}(?![0-9a-fA-F])/;
const FUNCTIONAL_COLOR = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[-+\d.]/i;
const CSS_NAMED_COLORS = new Set((
  "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen"
).split(" "));
const COLOR_STYLE_PROPERTIES = new Set([
  "color",
  "background",
  "backgroundColor",
  "backgroundImage",
  "border",
  "borderTop",
  "borderRight",
  "borderBottom",
  "borderLeft",
  "borderColor",
  "borderTopColor",
  "borderRightColor",
  "borderBottomColor",
  "borderLeftColor",
  "borderBlockColor",
  "borderInlineColor",
  "outline",
  "outlineColor",
  "textDecorationColor",
  "caretColor",
  "accentColor",
  "fill",
  "stroke",
  "columnRuleColor",
  "boxShadow",
  "textShadow",
  "WebkitTextFillColor",
]);

function containsLiteralColor(value: string): boolean {
  const text = value.trim();
  if (!text) return false;
  if (/\burl\(/i.test(text)) return false;
  if (HEX_COLOR.test(text) || FUNCTIONAL_COLOR.test(text)) return true;
  const withoutPrefix = text.replace(/^color:\s*/i, "").toLowerCase();
  return withoutPrefix.split(/[^a-z]+/).some((word) => CSS_NAMED_COLORS.has(word));
}

function hasHardcodedClassColor(value: string): boolean {
  if (PALETTE_COLOR.test(value) || NEUTRAL_COLOR.test(value)) return true;
  for (const match of value.matchAll(ARBITRARY_COLOR_UTILITY)) {
    if (containsLiteralColor(match[1])) return true;
  }
  return false;
}

function stylePropertyName(key: ESTree.Node): string | null {
  if (key.type === "Identifier") return key.name;
  if (key.type === "Literal" && typeof key.value === "string") return key.value;
  return null;
}

function staticText(node: ESTree.Node | null | undefined): string | null {
  if (!node) return null;
  if (node.type === "Literal") return typeof node.value === "string" ? node.value : null;
  if (node.type === "TemplateLiteral") return node.quasis.map((quasi) => quasi.value.raw).join(" ");
  return null;
}

export const noHardcodedUiColorRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow hardcoded palette colors in business UI class names and JSX inline color styles.",
    },
    messages: {
      hardcodedColor:
        "Use semantic Pialo theme classes or tokens instead of hardcoded colors. Generic Tailwind palette colors and literal colors do not follow theme switches or custom themes; use surface, interactive, status, primary or syntax tokens, CSS variables, or color-mix with theme variables.",
    },
  },
  createOnce(context) {
    return {
      Literal(node) {
        if (!isBusinessUiFile(context.filename)) return;
        if (typeof node.value !== "string" || !hasHardcodedClassColor(node.value)) return;
        if (insideClassList(node)) context.report({ node, messageId: "hardcodedColor" });
      },
      TemplateElement(node) {
        if (!isBusinessUiFile(context.filename)) return;
        if (!hasHardcodedClassColor(node.value.raw)) return;
        if (insideClassList(node)) context.report({ node, messageId: "hardcodedColor" });
      },
      JSXAttribute(node) {
        if (!isBusinessUiFile(context.filename)) return;
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "style") return;
        const value = node.value;
        if (!value || value.type !== "JSXExpressionContainer" || value.expression.type !== "ObjectExpression") return;
        for (const property of value.expression.properties) {
          if (property.type !== "Property" || property.computed) continue;
          const name = stylePropertyName(property.key);
          if (!name || !COLOR_STYLE_PROPERTIES.has(name)) continue;
          const text = staticText(property.value);
          if (text !== null && containsLiteralColor(text)) {
            context.report({ node: property.value, messageId: "hardcodedColor" });
          }
        }
      },
    };
  },
});
