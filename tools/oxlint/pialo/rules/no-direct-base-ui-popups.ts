import { defineRule } from "@oxlint/plugins";

const POPUP_MODULES = new Set([
  "@base-ui/react/popover",
  "@base-ui/react/dialog",
  "@base-ui/react/menu",
  "@base-ui/react/context-menu",
  "@base-ui/react/select",
  "@base-ui/react/alert-dialog",
]);

export const noDirectBaseUiPopupsRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Require feature code to use shared popup primitives from components/ui.",
    },
    messages: {
      directPopup:
        "Import popup primitives from @/components/ui/* instead of {{source}} directly, so surface elevation, radius, z-index, flip behavior, and focus management stay consistent.",
    },
  },
  createOnce(context) {
    return {
      ImportDeclaration(node) {
        const filename = context.filename.replace(/\\/g, "/");
        if (!filename.includes("/packages/ui/src/")) return;
        if (filename.includes("/packages/ui/src/components/ui/")) return;
        const source = node.source.value;
        if (typeof source !== "string" || !POPUP_MODULES.has(source)) return;
        context.report({ node, messageId: "directPopup", data: { source } });
      },
    };
  },
});
