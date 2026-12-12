import { createHash } from 'node:crypto';

import { ACCEPTED_IMAGE_TYPES, PI_IMAGES_ROUTE, type WireJson } from '@pialo/contracts';

import { isRecord, isString } from '../shared/object-guards.js';

export interface ImageBlock {
  type: 'image';
  data: string;
  mimeType: string;
}

export interface ServedImage {
  mimeType: string;
  bytes: Buffer;
}

export interface ImageSourceLookup {
  found: ImageBlock | null;
  discovered?: readonly ImageBlock[];
}

export interface ImageSource {
  isServable: (sessionId: string) => boolean;
  find: (sessionId: string, hash: string) => ImageBlock | null;
  findAll?: (sessionId: string, hash: string) => ImageSourceLookup;
}

interface Memo {
  data: string;
  mimeType: string;
  hash: string;
  width?: number;
  height?: number;
}

interface Cached {
  sessionId: string;
  data: string;
  mimeType: string;
}

export interface ImageDimensions {
  width: number;
  height: number;
}

export interface ImageStoreOptions {
  cacheLimitChars?: number;
}

export interface ImageStore {
  project: <Value>(value: Value, sessionId: string) => Value;
  setSource: (source: ImageSource | null) => void;
  forgetSession: (sessionId: string) => void;
  reset: (options?: ImageStoreOptions) => void;
  serve: (sessionId: string, hash: string) => ServedImage | null;
  isServable: (sessionId: string) => boolean;
}

export const IMAGE_CACHE_LIMIT_CHARS = 256 * 1024 * 1024;
const MAX_SNIFF_BYTES = 256 * 1024;
const MAX_SNIFF_BASE64_CHARS = Math.ceil(MAX_SNIFF_BYTES / 3) * 4;
const HASH = /^[0-9a-f]{64}$/;
const SESSION_SEGMENT = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,198}[A-Za-z0-9])?$/;
const ACCEPTED: ReadonlySet<string> = new Set(ACCEPTED_IMAGE_TYPES);

function pngDimensions(bytes: Buffer): ImageDimensions | undefined {
  if (bytes.length < 24) return undefined;
  if (bytes.readUInt32BE(0) !== 0x89504e47 || bytes.toString('ascii', 12, 16) !== 'IHDR') return undefined;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function jpegDimensions(bytes: Buffer): ImageDimensions | undefined {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  let offset = 2;
  while (offset + 2 <= bytes.length) {
    if (bytes[offset] !== 0xff) return undefined;
    const marker = bytes[offset + 1] ?? 0;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }
    const isStartOfFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isStartOfFrame) {
      if (offset + 9 > bytes.length) return undefined;
      return { width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) };
    }
    if (marker === 0xd9 || marker === 0xda) return undefined;
    if (offset + 4 > bytes.length) return undefined;
    const segmentLength = bytes.readUInt16BE(offset + 2);
    if (segmentLength < 2) return undefined;
    offset += 2 + segmentLength;
  }
  return undefined;
}

function gifDimensions(bytes: Buffer): ImageDimensions | undefined {
  if (bytes.length < 10 || bytes.toString('ascii', 0, 3) !== 'GIF') return undefined;
  return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
}

function webpDimensions(bytes: Buffer): ImageDimensions | undefined {
  if (
    bytes.length < 30
    || bytes.toString('ascii', 0, 4) !== 'RIFF'
    || bytes.toString('ascii', 8, 12) !== 'WEBP'
  ) {
    return undefined;
  }
  const chunk = bytes.toString('ascii', 12, 16);
  if (chunk === 'VP8X') {
    return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  }
  if (chunk === 'VP8 ') {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return undefined;
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === 'VP8L') {
    if (bytes[20] !== 0x2f) return undefined;
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return undefined;
}

export function imageDimensions(base64: string): ImageDimensions | undefined {
  if (!base64) return undefined;
  let bytes: Buffer;
  try {
    bytes = Buffer.from(base64.slice(0, MAX_SNIFF_BASE64_CHARS), 'base64');
  } catch {
    return undefined;
  }
  if (bytes.length < 10) return undefined;
  try {
    return pngDimensions(bytes) ?? jpegDimensions(bytes) ?? gifDimensions(bytes) ?? webpDimensions(bytes);
  } catch {
    return undefined;
  }
}

export function isImageBlock<Value>(value: Value): value is Value & ImageBlock {
  if (!isRecord(value)) return false;
  return value.type === 'image' && isString(value.data) && isString(value.mimeType);
}

export function findImageBlock<Block>(blocks: readonly Block[], hash: string): ImageBlock | null {
  for (const block of blocks) {
    if (!isRecord(block) || !isImageBlock(block)) continue;
    if (block.data.length > 0 && imageHash(block) === hash) return block;
  }
  return null;
}

const memoized = new WeakMap<object, Memo>();

function imageHash(block: ImageBlock): string {
  return rememberMemo(block).hash;
}

function rememberMemo(block: ImageBlock): Memo {
  const known = memoized.get(block);
  if (known && known.data === block.data && known.mimeType === block.mimeType) return known;
  const hash = createHash('sha256')
    .update(block.mimeType)
    .update('\0')
    .update(block.data)
    .digest('hex');
  const memo: Memo = { data: block.data, mimeType: block.mimeType, hash };
  const dimensions = imageDimensions(block.data);
  if (dimensions) {
    memo.width = dimensions.width;
    memo.height = dimensions.height;
  }
  memoized.set(block, memo);
  return memo;
}

function refOf(block: ImageBlock, sessionId: string): WireJson {
  const memo = rememberMemo(block);
  const ref: WireJson = {
    type: 'image',
    mimeType: block.mimeType,
    ref: `${PI_IMAGES_ROUTE}${encodeURIComponent(sessionId)}/${memo.hash}`,
  };
  if (memo.width !== undefined && memo.height !== undefined) {
    ref.width = memo.width;
    ref.height = memo.height;
  }
  return ref;
}

export function createImageStore(options: ImageStoreOptions = {}): ImageStore {
  const cache = new Map<string, Cached>();
  let cachedChars = 0;
  let cacheLimit = options.cacheLimitChars ?? IMAGE_CACHE_LIMIT_CHARS;
  let source: ImageSource | null = null;

  const cacheKey = (sessionId: string, hash: string) => `${sessionId}/${hash}`;

  const touch = (key: string, entry: Cached) => {
    cache.delete(key);
    cache.set(key, entry);
  };

  const register = (sessionId: string, memo: Memo) => {
    const key = cacheKey(sessionId, memo.hash);
    const existing = cache.get(key);
    if (existing) {
      touch(key, existing);
      return;
    }
    if (memo.data.length > cacheLimit) return;
    cache.set(key, { sessionId, data: memo.data, mimeType: memo.mimeType });
    cachedChars += memo.data.length;
    for (const [oldest, entry] of cache) {
      if (cachedChars <= cacheLimit) break;
      cache.delete(oldest);
      cachedChars -= entry.data.length;
    }
  };

  const projectValue = <Value>(value: Value, sessionId: string): Value => {
    const toRef = (block: ImageBlock): WireJson => {
      const ref = refOf(block, sessionId);
      register(sessionId, rememberMemo(block));
      return ref;
    };
    return projectNode(value, sessionId, toRef);
  };

  const lookup = (sessionId: string, hash: string): Cached | null => {
    const key = cacheKey(sessionId, hash);
    const cached = cache.get(key);
    if (cached) {
      touch(key, cached);
      return cached;
    }
    if (!source) return null;
    const result: ImageSourceLookup = source.findAll
      ? source.findAll(sessionId, hash)
      : { found: source.find(sessionId, hash) };
    for (const block of result.discovered ?? []) register(sessionId, rememberMemo(block));
    if (!result.found || imageHash(result.found) !== hash) return null;
    register(sessionId, rememberMemo(result.found));
    return { sessionId, data: result.found.data, mimeType: result.found.mimeType };
  };

  return {
    project: (value, sessionId) => projectValue(value, sessionId),
    setSource: (next) => {
      source = next;
    },
    forgetSession: (sessionId) => {
      for (const [key, entry] of cache) {
        if (entry.sessionId !== sessionId) continue;
        cache.delete(key);
        cachedChars -= entry.data.length;
      }
    },
    reset: (resetOptions = {}) => {
      cache.clear();
      cachedChars = 0;
      cacheLimit = resetOptions.cacheLimitChars ?? IMAGE_CACHE_LIMIT_CHARS;
      source = null;
    },
    serve: (sessionId, hash) => {
      if (!SESSION_SEGMENT.test(sessionId) || !HASH.test(hash)) return null;
      if (!source?.isServable(sessionId)) return null;
      const image = lookup(sessionId, hash);
      const mimeType = image?.mimeType.toLowerCase();
      if (!image || mimeType === undefined || !ACCEPTED.has(mimeType)) return null;
      return { mimeType, bytes: Buffer.from(image.data, 'base64') };
    },
    isServable: (sessionId) => source?.isServable(sessionId) === true,
  };
}

function projectNode<Value>(
  value: Value,
  sessionId: string,
  toRef: (block: ImageBlock) => WireJson,
): Value {
  const done = new Map<object, WireJson>();
  const walk = (node: WireJson): WireJson => {
    if (!isRecord(node) && !Array.isArray(node)) return node;
    const known = done.get(node);
    if (known !== undefined) return known;
    done.set(node, node);
    let result: WireJson = node;
    if (Array.isArray(node)) {
      let copy: WireJson[] | undefined;
      for (let index = 0; index < node.length; index += 1) {
        const item = node[index];
        const next = walk(item);
        if (next === item) continue;
        copy ??= node.slice();
        copy[index] = next;
      }
      result = copy ?? node;
    } else if (isRecord(node) && isImageBlock(node)) {
      if (node.data.length > 0) result = toRef(node);
    } else if (isRecord(node) && Object.getPrototypeOf(node) === Object.prototype) {
      let copy: { [key: string]: WireJson } | undefined;
      for (const key of Object.keys(node)) {
        const item = node[key];
        const next = walk(item);
        if (next === item) continue;
        copy ??= { ...node };
        copy[key] = next;
      }
      result = copy ?? node;
    }
    done.set(node, result);
    return result;
  };
  // SAFETY: transcript and event payloads are JSON, and the projection keeps their value shape.
  return walk(value as WireJson) as Value;
}

