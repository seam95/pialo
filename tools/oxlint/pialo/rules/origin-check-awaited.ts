import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

const ASYNC_ORIGIN_CHECKS = new Set(["isRequestOriginAllowed", "isPasswordlessSocketOriginAllowed"]);

const callName = (callee: ESTree.Expression | ESTree.Super): string | null => {
  if (callee.type === "Identifier") return callee.name;
  if (callee.type === "MemberExpression" && !callee.computed && callee.property.type === "Identifier") {
    return callee.property.name;
  }
  return null;
};

const isTransparentParent = (parent: ESTree.Node, child: ESTree.Node): boolean => {
  switch (parent.type) {
    case "ConditionalExpression":
      return parent.test !== child;
    case "SequenceExpression":
      return parent.expressions[parent.expressions.length - 1] === child;
    case "TSAsExpression":
    case "TSTypeAssertion":
    case "TSNonNullExpression":
    case "ChainExpression":
      return true;
    default:
      return false;
  }
};

export const originCheckAwaitedRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Require origin checks to be awaited before their result is used.",
    },
    messages: {
      awaitOriginCheck:
        "isRequestOriginAllowed and isPasswordlessSocketOriginAllowed return a Promise, so an unawaited call is always truthy and an untrusted origin passes the check. Await the call, return it, or chain .then() before branching on the result.",
    },
  },
  createOnce(context) {
    return {
      CallExpression(node) {
        const name = callName(node.callee);
        if (name === null || !ASYNC_ORIGIN_CHECKS.has(name)) return;

        let current: ESTree.Node = node;
        let parent = current.parent;
        while (parent && isTransparentParent(parent, current)) {
          current = parent;
          parent = current.parent;
        }
        if (!parent) return;
        if (parent.type === "AwaitExpression") return;
        if (parent.type === "ReturnStatement") return;
        if (parent.type === "ArrowFunctionExpression" && parent.body === current) return;
        if (
          parent.type === "MemberExpression"
          && parent.object === current
          && !parent.computed
          && parent.property.type === "Identifier"
          && parent.property.name === "then"
        ) return;

        context.report({ node, messageId: "awaitOriginCheck" });
      },
    };
  },
});
