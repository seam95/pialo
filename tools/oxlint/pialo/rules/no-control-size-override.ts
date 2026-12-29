import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

import { isBusinessUiFile } from "../shared/scope.ts";

function importedName(specifier: ESTree.ImportSpecifier): string {
  return specifier.imported.type === "Identifier" ? specifier.imported.name : String(specifier.imported.value);
}

function findAttribute(opening: ESTree.JSXOpeningElement, name: string): ESTree.JSXAttribute | null {
  for (const attribute of opening.attributes) {
    if (attribute.type !== "JSXAttribute") continue;
    if (attribute.name.type !== "JSXIdentifier" || attribute.name.name !== name) continue;
    return attribute;
  }
  return null;
}

function staticAttributeValue(attribute: ESTree.JSXAttribute): string | null {
  const value = attribute.value;
  if (!value) return null;
  if (value.type === "Literal") return typeof value.value === "string" ? value.value : null;
  if (
    value.type === "JSXExpressionContainer"
    && value.expression.type === "Literal"
    && typeof value.expression.value === "string"
  ) {
    return value.expression.value;
  }
  return null;
}

function collectClassText(node: ESTree.Node | null | undefined, out: string[]): void {
  if (!node) return;
  switch (node.type) {
    case "Literal":
      if (typeof node.value === "string") out.push(node.value);
      return;
    case "TemplateLiteral":
      for (const quasi of node.quasis) out.push(quasi.value.raw);
      return;
    case "JSXExpressionContainer":
      collectClassText(node.expression, out);
      return;
    case "ConditionalExpression":
      collectClassText(node.consequent, out);
      collectClassText(node.alternate, out);
      return;
    case "LogicalExpression":
      collectClassText(node.left, out);
      collectClassText(node.right, out);
      return;
    case "BinaryExpression":
      if (node.operator === "+") {
        collectClassText(node.left, out);
        collectClassText(node.right, out);
      }
      return;
    case "ArrayExpression":
      for (const element of node.elements) {
        if (element && element.type !== "SpreadElement") collectClassText(element, out);
      }
      return;
    case "CallExpression":
      if (node.callee.type === "Identifier" && (node.callee.name === "cn" || node.callee.name === "clsx")) {
        for (const argument of node.arguments) {
          if (argument.type !== "SpreadElement") collectClassText(argument, out);
        }
      }
      return;
    default:
  }
}

function classTokens(attribute: ESTree.JSXAttribute | null): Set<string> {
  if (!attribute) return new Set();
  const parts: string[] = [];
  collectClassText(attribute.value, parts);
  const tokens = new Set<string>();
  for (const part of parts) {
    for (const raw of part.split(/\s+/)) {
      if (!raw) continue;
      tokens.add(raw.replace(/^!+|!+$/g, ""));
    }
  }
  return tokens;
}

export const noControlSizeOverrideRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow redundant height overrides on shared Button, Input and SelectTrigger controls.",
    },
    messages: {
      iconButtonOverride:
        "Button size=\"icon\" is the standard 32px square action. Use size=\"icon-sm\" (28px) and remove the h-7 w-7 or size-7 override so compact icon actions share control-sizes.ts.",
      inputHeightOverride:
        "Input owns its heights: default is 32px and compact is 28px. Use inputSize=\"compact\" instead of adding h-7 so the control follows the shared size table and interface scaling.",
      triggerHeightOverride:
        "SelectTrigger already takes its height from dropdownTriggerVariants: 28px on desktop with documented mobile and touch variants. Remove the redundant h-7 from className.",
    },
  },
  createOnce(context) {
    const buttonNames = new Set<string>();
    const inputNames = new Set<string>();
    const triggerNames = new Set<string>();

    return {
      Program() {
        buttonNames.clear();
        inputNames.clear();
        triggerNames.clear();
      },
      ImportDeclaration(node) {
        if (!isBusinessUiFile(context.filename)) return;
        const source = node.source.value;
        if (typeof source !== "string") return;
        for (const specifier of node.specifiers) {
          if (specifier.type !== "ImportSpecifier") continue;
          const imported = importedName(specifier);
          if (imported === "Button" && /(?:^|\/)ui\/button$/.test(source)) buttonNames.add(specifier.local.name);
          else if (imported === "Input" && /(?:^|\/)ui\/input$/.test(source)) inputNames.add(specifier.local.name);
          else if (imported === "SelectTrigger" && /(?:^|\/)ui\/select$/.test(source)) triggerNames.add(specifier.local.name);
        }
      },
      JSXElement(node) {
        if (!isBusinessUiFile(context.filename)) return;
        const opening = node.openingElement;
        if (opening.name.type !== "JSXIdentifier") return;
        const tag = opening.name.name;
        if (buttonNames.has(tag)) {
          const size = findAttribute(opening, "size");
          if (!size || staticAttributeValue(size) !== "icon") return;
          const tokens = classTokens(findAttribute(opening, "className"));
          if ((tokens.has("h-7") && tokens.has("w-7")) || tokens.has("size-7")) {
            context.report({ node: opening, messageId: "iconButtonOverride" });
          }
          return;
        }
        if (inputNames.has(tag)) {
          const size = findAttribute(opening, "inputSize");
          if (size && staticAttributeValue(size) !== "default") return;
          if (classTokens(findAttribute(opening, "className")).has("h-7")) {
            context.report({ node: opening, messageId: "inputHeightOverride" });
          }
          return;
        }
        if (triggerNames.has(tag) && classTokens(findAttribute(opening, "className")).has("h-7")) {
          context.report({ node: opening, messageId: "triggerHeightOverride" });
        }
      },
    };
  },
});
