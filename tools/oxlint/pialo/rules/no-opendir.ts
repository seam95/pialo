import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

const FORBIDDEN_CALLS = new Set(["opendir", "opendirSync"]);

const calleeName = (callee: ESTree.Expression | ESTree.Super): string | null => {
  if (callee.type === "Identifier") return callee.name;
  if (callee.type === "MemberExpression" && !callee.computed && callee.property.type === "Identifier") {
    return callee.property.name;
  }
  return null;
};

export const noOpendirRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow opendir on server and Electron code paths that run under Electron 45 on Windows.",
    },
    messages: {
      noOpendir:
        "Electron 45 crashes in libuv AfterOpenDir when a Windows process calls fs.opendir, which takes the window down with no JavaScript error. List names with readdir and inspect the entries you need with lstat or stat instead.",
    },
  },
  createOnce(context) {
    return {
      CallExpression(node) {
        const name = calleeName(node.callee);
        if (name === null || !FORBIDDEN_CALLS.has(name)) return;
        context.report({ node: node.callee, messageId: "noOpendir" });
      },
    };
  },
});
