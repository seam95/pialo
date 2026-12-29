import { defineClassListRule } from "../shared/class-context.ts";

const OFF_LADDER_RADIUS =
  /(^|[\s:!])rounded(?:-[se]{1,2}|-[tblr]{1,2}|-[es][se])?-(?:2xl|3xl|\[\d+(?:\.\d+)?(?:px|rem)\])(?=$|[\s!])/;

export const noOffLadderRadiusRule = defineClassListRule({
  description: "Disallow border-radius utilities outside the 6/8/12/14/16px ladder.",
  messageId: "offLadderRadius",
  message:
    "Stay on the border radius ladder (rounded-sm 6px, rounded-md 8px, rounded-lg 12px, rounded-xl 14px, var(--radius-composer) 16px, or rounded-full) instead of off-ladder rounded-2xl/3xl/rounded-[Npx].",
  test: (value) => OFF_LADDER_RADIUS.test(value),
});
