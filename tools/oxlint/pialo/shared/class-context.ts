import { defineRule, type ESTree } from "@oxlint/plugins";

const CLASS_ATTRIBUTE = /[Cc]lass[Nn]ame$/;
const CLASS_FUNCTION = /^(cn|clsx|cva)$/;
const CLASS_VARIABLE = /[Cc]lass|CLASS/;
const CLASS_KEY = /[Cc]lass/;

function isClassContext(node: ESTree.Node): boolean {
  switch (node.type) {
    case "JSXAttribute":
      return node.name.type === "JSXIdentifier" && CLASS_ATTRIBUTE.test(node.name.name);
    case "CallExpression":
      return node.callee.type === "Identifier" && CLASS_FUNCTION.test(node.callee.name);
    case "VariableDeclarator":
      return node.id.type === "Identifier" && CLASS_VARIABLE.test(node.id.name);
    case "Property":
      return node.key.type === "Identifier" && CLASS_KEY.test(node.key.name);
    default:
      return false;
  }
}

export function insideClassList(node: ESTree.Node): boolean {
  for (let current = node.parent; current; current = current.parent) {
    if (isClassContext(current)) return true;
  }
  return false;
}

export function isStyleProperty(node: ESTree.Property, name: string): boolean {
  if (node.key.type === "Identifier" && node.key.name === name) return true;
  return node.key.type === "Literal" && node.key.value === name;
}

export function defineClassListRule(options: {
  description: string;
  messageId: string;
  message: string;
  test: (value: string) => boolean;
}) {
  return defineRule({
    meta: {
      type: "problem",
      docs: { description: options.description },
      messages: { [options.messageId]: options.message },
    },
    createOnce(context) {
      return {
        Literal(node) {
          if (typeof node.value !== "string" || !options.test(node.value)) return;
          if (insideClassList(node)) context.report({ node, messageId: options.messageId });
        },
        TemplateElement(node) {
          if (!options.test(node.value.raw)) return;
          if (insideClassList(node)) context.report({ node, messageId: options.messageId });
        },
      };
    },
  });
}
