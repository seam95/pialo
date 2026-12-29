import { defineClassListRule } from "../shared/class-context.ts";

const MUTED_WITH_OPACITY =
  /(^|[\s:!])text-muted-foreground\/(\d{1,2}|\[)(?=$|[\s!])/;
const MUTED_AND_LOW_OPACITY =
  /(?=.*(^|[\s:!])text-muted-foreground(?=$|[\s!]))(?=.*(^|[\s:!])opacity-(?:[0-9]|[1-8][0-9]|9[0-5])(?=$|[\s!]))/;

export const noMutedTextOpacityRule = defineClassListRule({
  description: "Disallow fading muted text below its guaranteed contrast ratio.",
  messageId: "mutedOpacity",
  message:
    "Do not apply opacity to text-muted-foreground. Every theme tunes muted text to stay at 4.5:1; adding opacity drops it below WCAG AA contrast. Use tr-title-rest or tr-group-label for a quieter step instead.",
  test: (value) => MUTED_WITH_OPACITY.test(value) || MUTED_AND_LOW_OPACITY.test(value),
});
