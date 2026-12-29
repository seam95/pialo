import { defineRule } from "@oxlint/plugins";
import { insideClassList, isStyleProperty } from "../shared/class-context.ts";

const BACKDROP_BLUR_CLASS = /(^|[\s:!])backdrop-blur(?:-((?!none(?=$|[\s!]))[\w\[\].-]+))?(?=$|[\s!])/;

export const noBackdropBlurRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow backdrop-blur classes and backdropFilter blur styles.",
    },
    messages: {
      backdropBlur:
        "Use solid opaque elevated surfaces instead of backdrop-blur or backdrop-filter. Blurred layers violate the surface depth contract and add compositor cost inside long scrollable lists.",
    },
  },
  createOnce(context) {
    return {
      Literal(node) {
        if (typeof node.value !== "string" || !BACKDROP_BLUR_CLASS.test(node.value)) return;
        if (insideClassList(node)) context.report({ node, messageId: "backdropBlur" });
      },
      TemplateElement(node) {
        if (!BACKDROP_BLUR_CLASS.test(node.value.raw)) return;
        if (insideClassList(node)) context.report({ node, messageId: "backdropBlur" });
      },
      Property(node) {
        if (!isStyleProperty(node, "backdropFilter") && !isStyleProperty(node, "WebkitBackdropFilter")) return;
        if (node.value.type === "Literal" && node.value.value === "none") return;
        context.report({ node, messageId: "backdropBlur" });
      },
    };
  },
});
