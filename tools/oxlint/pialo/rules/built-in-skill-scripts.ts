import { defineRule } from "@oxlint/plugins";

import { toPosix } from "../shared/scope.ts";

const SKILL_SCRIPTS = "/packages/web/server/built-in-skills/";

export const builtInSkillScriptsRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow bare imports in built-in skill scripts, which ship without node_modules.",
    },
    messages: {
      bareImport:
        "A built-in skill script runs from Resources/built-in-skills next to no node_modules, so a bare import fails with ERR_MODULE_NOT_FOUND on a packaged install while dev and tests stay green. Inline the code or import a node: built-in.",
    },
  },
  createOnce(context) {
    const check = (node: { source?: { value?: unknown } }) => {
      if (!toPosix(context.filename).includes(SKILL_SCRIPTS)) return;
      const value = node.source?.value;
      if (typeof value !== "string" || value.startsWith("node:")) return;
      context.report({ node, messageId: "bareImport" });
    };
    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
    };
  },
});
