export const RELEASE_PRESENTATION_MAX_BYTES = 12_288;
export const RELEASE_PRESENTATION_VIEWBOX_MIN = 32;
export const RELEASE_PRESENTATION_VIEWBOX_MAX = 1024;
export const RELEASE_PRESENTATION_DEFAULT_VIEWBOX = { width: 220, height: 112 } as const;

export const RELEASE_PRESENTATION_PALETTE = ['accent', 'muted', 'paper', 'tint', 'none'] as const;
export type ReleasePresentationPalette = (typeof RELEASE_PRESENTATION_PALETTE)[number];

export const RELEASE_PRESENTATION_ICONS = [
  'team',
  'terminal',
  'mic',
  'chat-3',
  'image',
  'edit',
  'history',
  'git-branch',
  'git-merge',
  'computer',
  'server',
  'shield',
  'cpu',
  'code',
  'file',
  'folder',
  'settings-3',
  'search',
  'stack',
  'bug',
  'time',
  'window',
  'download',
  'sparkling',
  'smartphone',
] as const;
export type ReleasePresentationIcon = (typeof RELEASE_PRESENTATION_ICONS)[number];

export const RELEASE_PRESENTATION_PATH_RE = /^[Mm][MmZzLlHhVvCcSsQqTtAaEe\d., +-]*$/;
export const RELEASE_PRESENTATION_TRANSFORM_RE = /^(?:(?:translate|scale|rotate|skewY)\([-+.,\d ]+\) *){1,4}$/;

export interface ReleasePresentationViewBox {
  width: number;
  height: number;
}

export interface ReleasePresentationPath {
  d: string;
  stroke?: ReleasePresentationPalette;
  fill?: ReleasePresentationPalette;
  width?: number;
  opacity?: number;
  dashed?: true;
  transform?: string;
}

export interface ReleasePresentation {
  icons: ReleasePresentationIcon[];
  paths: ReleasePresentationPath[];
  viewBox?: ReleasePresentationViewBox;
}

const PALETTE_BY_NAME = new Map<string, ReleasePresentationPalette>(
  RELEASE_PRESENTATION_PALETTE.map((token) => [token, token]),
);
const ICON_BY_NAME = new Map<string, ReleasePresentationIcon>(
  RELEASE_PRESENTATION_ICONS.map((icon) => [icon, icon]),
);
const ROOT_KEYS = new Set(['icons', 'paths', 'viewBox']);
const PATH_KEYS = new Set(['d', 'stroke', 'fill', 'width', 'opacity', 'dashed', 'transform']);
const VIEWBOX_KEYS = new Set(['width', 'height']);
const utf8Encoder = new TextEncoder();

const hasOnlyKeys = (entries: ReadonlyArray<[string, unknown]>, allowed: ReadonlySet<string>): boolean => (
  entries.every(([key]) => allowed.has(key))
);

const isFiniteInRange = (value: unknown, min: number, max: number): value is number => (
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
);

const isValidViewBoxDimension = (value: unknown): value is number => (
  typeof value === 'number'
  && Number.isInteger(value)
  && value >= RELEASE_PRESENTATION_VIEWBOX_MIN
  && value <= RELEASE_PRESENTATION_VIEWBOX_MAX
);

const toObjectEntries = (value: unknown): ReadonlyArray<[string, unknown]> | undefined => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return Object.entries(value);
};

const parsePath = (raw: unknown): ReleasePresentationPath | undefined => {
  const entries = toObjectEntries(raw);
  if (!entries || !hasOnlyKeys(entries, PATH_KEYS)) return undefined;
  const fields = new Map(entries);
  const d = fields.get('d');
  if (typeof d !== 'string' || d.length === 0 || d.length > 512) return undefined;
  if (!RELEASE_PRESENTATION_PATH_RE.test(d)) return undefined;

  const entry: ReleasePresentationPath = { d };
  const strokeRaw = fields.get('stroke');
  if (strokeRaw !== undefined) {
    const stroke = typeof strokeRaw === 'string' ? PALETTE_BY_NAME.get(strokeRaw) : undefined;
    if (!stroke) return undefined;
    entry.stroke = stroke;
  }
  const fillRaw = fields.get('fill');
  if (fillRaw !== undefined) {
    const fill = typeof fillRaw === 'string' ? PALETTE_BY_NAME.get(fillRaw) : undefined;
    if (!fill) return undefined;
    entry.fill = fill;
  }
  const widthRaw = fields.get('width');
  if (widthRaw !== undefined) {
    if (!isFiniteInRange(widthRaw, 0, 8)) return undefined;
    entry.width = widthRaw;
  }
  const opacityRaw = fields.get('opacity');
  if (opacityRaw !== undefined) {
    if (!isFiniteInRange(opacityRaw, 0, 1)) return undefined;
    entry.opacity = opacityRaw;
  }
  const dashedRaw = fields.get('dashed');
  if (dashedRaw !== undefined) {
    if (dashedRaw !== true) return undefined;
    entry.dashed = true;
  }
  const transformRaw = fields.get('transform');
  if (transformRaw !== undefined) {
    if (
      typeof transformRaw !== 'string'
      || transformRaw.length === 0
      || transformRaw.length > 120
      || !RELEASE_PRESENTATION_TRANSFORM_RE.test(transformRaw)
    ) {
      return undefined;
    }
    entry.transform = transformRaw;
  }
  return entry;
};

export function parseReleasePresentation(value: unknown): ReleasePresentation | undefined {
  let candidate: unknown = value;
  if (typeof value === 'string') {
    if (value.length === 0 || utf8Encoder.encode(value).byteLength > RELEASE_PRESENTATION_MAX_BYTES) {
      return undefined;
    }
    if (/[<>\r\n]/.test(value)) return undefined;
    try {
      candidate = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  const entries = toObjectEntries(candidate);
  if (!entries || !hasOnlyKeys(entries, ROOT_KEYS)) return undefined;
  const fields = new Map(entries);

  const rawIcons = fields.get('icons');
  if (!Array.isArray(rawIcons) || rawIcons.length < 1 || rawIcons.length > 3) {
    return undefined;
  }
  const icons: ReleasePresentationIcon[] = [];
  for (const item of rawIcons) {
    const icon = typeof item === 'string' ? ICON_BY_NAME.get(item) : undefined;
    if (!icon) return undefined;
    icons.push(icon);
  }

  const rawPaths = fields.get('paths');
  if (!Array.isArray(rawPaths) || rawPaths.length < 1 || rawPaths.length > 64) {
    return undefined;
  }
  const paths: ReleasePresentationPath[] = [];
  for (const rawPath of rawPaths) {
    const parsedPath = parsePath(rawPath);
    if (!parsedPath) return undefined;
    paths.push(parsedPath);
  }

  const result: ReleasePresentation = { icons, paths };
  const rawViewBox = fields.get('viewBox');
  if (rawViewBox !== undefined) {
    const viewBoxEntries = toObjectEntries(rawViewBox);
    if (!viewBoxEntries || !hasOnlyKeys(viewBoxEntries, VIEWBOX_KEYS)) {
      return undefined;
    }
    const viewBoxFields = new Map(viewBoxEntries);
    const width = viewBoxFields.get('width');
    const height = viewBoxFields.get('height');
    if (!isValidViewBoxDimension(width) || !isValidViewBoxDimension(height)) {
      return undefined;
    }
    result.viewBox = { width, height };
  }

  const serialized = JSON.stringify(result);
  if (utf8Encoder.encode(serialized).byteLength > RELEASE_PRESENTATION_MAX_BYTES || /[<>\r\n]/.test(serialized)) {
    return undefined;
  }
  return result;
}
