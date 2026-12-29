import { defineRule } from "@oxlint/plugins";
import { insideClassList, isStyleProperty } from "../shared/class-context.ts";

const ARBITRARY_Z_CLASS = /(^|[\s:!])z-\[-?\d+\](?=$|[\s!])/;

export const noArbitraryZIndexRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow numeric z-[N] classes and numeric inline zIndex values.",
    },
    messages: {
      arbitraryZIndex:
        "Use the stacking scale tokens in styles/design-system.css (z-base, z-raised, z-overlay, z-modal, z-dropdown, z-popover, z-tooltip, z-toast) instead of numeric z-[N] or inline zIndex numbers.",
    },
  },
  createOnce(context) {
    return {
      Literal(node) {
        if (typeof node.value !== "string" || !ARBITRARY_Z_CLASS.test(node.value)) return;
        if (insideClassList(node)) context.report({ node, messageId: "arbitraryZIndex" });
      },
      TemplateElement(node) {
        if (!ARBITRARY_Z_CLASS.test(node.value.raw)) return;
        if (insideClassList(node)) context.report({ node, messageId: "arbitraryZIndex" });
      },
      Property(node) {
        if (!isStyleProperty(node, "zIndex")) return;
        if (node.value.type === "Literal" && typeof node.value.value === "number") {
          context.report({ node, messageId: "arbitraryZIndex" });
        }
      },
    };
  },
});
