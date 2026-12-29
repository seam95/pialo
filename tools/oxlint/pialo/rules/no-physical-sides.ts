import { defineClassListRule } from "../shared/class-context.ts";

const PHYSICAL_CLASS = new RegExp(
  "(^|[\\s:!])-?(m[lr]|p[lr]|left|right|scroll-[mp][lr])-(?!1/2)(\\d|\\[|\\(|(auto|px|full)(?=$|[\\s!]))" +
    "|(^|[\\s:!])text-(left|right)(?=$|[\\s!])" +
    "|(^|[\\s:!])(rounded-(l|r|tl|tr|bl|br)|border-(l|r))(?=$|[\\s!-])",
);

/** Flag physical horizontal classes in class lists, so the layout mirrors in right-to-left locales. */
export const noPhysicalSidesRule = defineClassListRule({
  description: "Disallow physical horizontal Tailwind classes in class lists; use logical sides.",
  messageId: "physicalSide",
  message:
    "Use logical sides (ms/me, ps/pe, inset-s/inset-e, text-start/end, rounded-s/e, border-s/e) so the layout mirrors in Arabic and Hebrew. A side that is physical on purpose takes an oxlint-disable-next-line comment saying why; see the rtl-layout skill.",
  test: (value) => PHYSICAL_CLASS.test(value),
});
