import {
  RELEASE_PRESENTATION_DEFAULT_VIEWBOX,
  RELEASE_PRESENTATION_ICONS,
  RELEASE_PRESENTATION_MAX_BYTES,
  RELEASE_PRESENTATION_PALETTE,
  RELEASE_PRESENTATION_PATH_RE,
  RELEASE_PRESENTATION_TRANSFORM_RE,
  RELEASE_PRESENTATION_VIEWBOX_MAX,
  RELEASE_PRESENTATION_VIEWBOX_MIN,
  type ReleasePresentation,
} from '@pialo/contracts';
import { z } from 'zod';
import type { IconName } from '../icon/icons';

const PRESENTATION_ICONS = RELEASE_PRESENTATION_ICONS satisfies readonly IconName[];
const paletteSchema = z.enum(RELEASE_PRESENTATION_PALETTE);
const viewBoxDimensionSchema = z
  .number()
  .int()
  .min(RELEASE_PRESENTATION_VIEWBOX_MIN)
  .max(RELEASE_PRESENTATION_VIEWBOX_MAX);

const presentationSchema = z.strictObject({
  icons: z.array(z.enum(PRESENTATION_ICONS)).min(1).max(3),
  viewBox: z.strictObject({
    width: viewBoxDimensionSchema,
    height: viewBoxDimensionSchema,
  }).optional(),
  paths: z.array(z.strictObject({
    d: z.string().min(1).max(512).regex(RELEASE_PRESENTATION_PATH_RE),
    stroke: paletteSchema.optional(),
    fill: paletteSchema.optional(),
    width: z.number().finite().min(0).max(8).optional(),
    opacity: z.number().finite().min(0).max(1).optional(),
    dashed: z.literal(true).optional(),
    transform: z.string().min(1).max(120).regex(RELEASE_PRESENTATION_TRANSFORM_RE).optional(),
  })).min(1).max(64),
});

export type Presentation = z.infer<typeof presentationSchema> & ReleasePresentation;

const utf8Encoder = new TextEncoder();

export const resolvePresentationViewBox = (presentation: Presentation) => (
  presentation.viewBox ?? RELEASE_PRESENTATION_DEFAULT_VIEWBOX
);

export const readPresentation = (value?: string): Presentation | undefined => {
  if (!value || utf8Encoder.encode(value).byteLength > RELEASE_PRESENTATION_MAX_BYTES) return undefined;
  if (/[<>\r\n]/.test(value)) return undefined;
  try {
    const parsed = presentationSchema.safeParse(JSON.parse(value));
    if (!parsed.success) return undefined;
    const serialized = JSON.stringify(parsed.data);
    if (utf8Encoder.encode(serialized).byteLength > RELEASE_PRESENTATION_MAX_BYTES || /[<>\r\n]/.test(serialized)) {
      return undefined;
    }
    return parsed.data;
  } catch {
    return undefined;
  }
};
