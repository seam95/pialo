const MAX_BYTES = 12_288;
const VIEWBOX_MIN = 32;
const VIEWBOX_MAX = 1024;
const PALETTE = new Set(['accent', 'muted', 'paper', 'tint', 'none']);
const ICONS = new Set([
  'team', 'terminal', 'mic', 'chat-3', 'image', 'edit', 'history', 'git-branch', 'git-merge',
  'computer', 'server', 'shield', 'cpu', 'code', 'file', 'folder', 'settings-3', 'search',
  'stack', 'bug', 'time', 'window', 'download', 'sparkling', 'smartphone',
]);
const ROOT_KEYS = new Set(['icons', 'paths', 'viewBox']);
const PATH_KEYS = new Set(['d', 'stroke', 'fill', 'width', 'opacity', 'dashed', 'transform']);
const VIEWBOX_KEYS = new Set(['width', 'height']);
const PATH_RE = /^[Mm][MmZzLlHhVvCcSsQqTtAaEe\d., +-]*$/;
const TRANSFORM_RE = /^(?:(?:translate|scale|rotate|skewY)\([-+.,\d ]+\) *){1,4}$/;
const encoder = new TextEncoder();

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasOnlyKeys = (obj, allowed) => Object.keys(obj).every((key) => allowed.has(key));
const isFiniteInRange = (value, min, max) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const isViewBoxDim = (value) => typeof value === 'number' && Number.isInteger(value) && value >= VIEWBOX_MIN && value <= VIEWBOX_MAX;

const parsePath = (raw) => {
  if (!isPlainObject(raw) || !hasOnlyKeys(raw, PATH_KEYS)) return undefined;
  if (typeof raw.d !== 'string' || raw.d.length === 0 || raw.d.length > 512 || !PATH_RE.test(raw.d)) return undefined;
  const entry = { d: raw.d };
  if (raw.stroke !== undefined) {
    if (typeof raw.stroke !== 'string' || !PALETTE.has(raw.stroke)) return undefined;
    entry.stroke = raw.stroke;
  }
  if (raw.fill !== undefined) {
    if (typeof raw.fill !== 'string' || !PALETTE.has(raw.fill)) return undefined;
    entry.fill = raw.fill;
  }
  if (raw.width !== undefined) {
    if (!isFiniteInRange(raw.width, 0, 8)) return undefined;
    entry.width = raw.width;
  }
  if (raw.opacity !== undefined) {
    if (!isFiniteInRange(raw.opacity, 0, 1)) return undefined;
    entry.opacity = raw.opacity;
  }
  if (raw.dashed !== undefined) {
    if (raw.dashed !== true) return undefined;
    entry.dashed = true;
  }
  if (raw.transform !== undefined) {
    if (typeof raw.transform !== 'string' || raw.transform.length === 0 || raw.transform.length > 120 || !TRANSFORM_RE.test(raw.transform)) {
      return undefined;
    }
    entry.transform = raw.transform;
  }
  return entry;
};

export const readPresentation = (value) => {
  let candidate = value;
  if (typeof value === 'string') {
    if (!value || encoder.encode(value).byteLength > MAX_BYTES || /[<>\r\n]/.test(value)) return undefined;
    try {
      candidate = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  if (!isPlainObject(candidate) || !hasOnlyKeys(candidate, ROOT_KEYS)) return undefined;
  if (!Array.isArray(candidate.icons) || candidate.icons.length < 1 || candidate.icons.length > 3) return undefined;
  const icons = [];
  for (const icon of candidate.icons) {
    if (typeof icon !== 'string' || !ICONS.has(icon)) return undefined;
    icons.push(icon);
  }
  if (!Array.isArray(candidate.paths) || candidate.paths.length < 1 || candidate.paths.length > 64) return undefined;
  const paths = [];
  for (const rawPath of candidate.paths) {
    const parsed = parsePath(rawPath);
    if (!parsed) return undefined;
    paths.push(parsed);
  }
  const result = { icons, paths };
  if (candidate.viewBox !== undefined) {
    if (!isPlainObject(candidate.viewBox) || !hasOnlyKeys(candidate.viewBox, VIEWBOX_KEYS)) return undefined;
    if (!isViewBoxDim(candidate.viewBox.width) || !isViewBoxDim(candidate.viewBox.height)) return undefined;
    result.viewBox = { width: candidate.viewBox.width, height: candidate.viewBox.height };
  }
  const serialized = JSON.stringify(result);
  if (encoder.encode(serialized).byteLength > MAX_BYTES || /[<>\r\n]/.test(serialized)) return undefined;
  return result;
};
