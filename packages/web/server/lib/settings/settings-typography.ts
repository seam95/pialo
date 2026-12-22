import { z } from 'zod';
import type { SettingsDocument } from './settings-helpers.js';

const clampedInt = (min: number, max: number) =>
  z.number().finite().transform((value) => Math.max(min, Math.min(max, Math.round(value)))).optional().catch(undefined);

const minInt = (min: number) =>
  z.number().finite().transform((value) => Math.max(min, Math.round(value))).optional().catch(undefined);

const typographySettingsSchema = z.object({
  fontSize: clampedInt(50, 200),
  uiFontSize: minInt(8),
  codeFontSize: clampedInt(9, 52),
  chatLineHeight: clampedInt(75, 150),
});

export type TypographySettings = {
  fontSize?: number;
  uiFontSize?: number;
  codeFontSize?: number;
  chatLineHeight?: number;
};

export const sanitizeTypographySettings = (candidate: SettingsDocument): TypographySettings => {
  const parsed = typographySettingsSchema.parse(candidate);
  const result: TypographySettings = {};
  if (parsed.fontSize !== undefined) result.fontSize = parsed.fontSize;
  if (parsed.uiFontSize !== undefined) result.uiFontSize = parsed.uiFontSize;
  if (parsed.codeFontSize !== undefined) result.codeFontSize = parsed.codeFontSize;
  if (parsed.chatLineHeight !== undefined) result.chatLineHeight = parsed.chatLineHeight;
  return result;
};
