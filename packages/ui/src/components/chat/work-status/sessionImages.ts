import { isLocalMarkdownImageSource } from '@/components/chat/markdown/markdownImageAssets';
import { isPiImageRef } from '@/lib/pi/image-url';
import { hasParts, type FilePart, type Message, type Part } from '@/lib/pi/model';

export type SessionImageItem = {
  id: string;
  url: string;
  messageId: string;
  filename?: string;
  mimeType?: string;
  sourceKind: 'inline' | 'pi' | 'local-markdown';
  localSource?: string;
};

type ExtractedPartImage = {
  url: string;
  filename?: string;
  mimeType?: string;
  sourceKind: 'inline' | 'pi' | 'local-markdown';
  localSource?: string;
};

const INLINE_DATA_IMAGE_PATTERN = /^data:image\/(?:png|jpeg|gif|webp);base64,/i;
const ANY_DATA_OR_BLOB_IMAGE_PATTERN = /^(?:data:image\/|blob:)/i;
const FENCED_CODE_BLOCK_PATTERN = /```[\s\S]*?```|~~~[\s\S]*?~~~/g;
const INLINE_CODE_PATTERN = /`[^`\n]*`/g;
const MARKDOWN_IMAGE_PATTERN = /!\[([^\]]*)\]\(([^)]+)\)/g;
const WINDOWS_DRIVE_PATTERN = /^[a-zA-Z]:[\\/]/;
const CUSTOM_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:/i;

const partImageCache = new WeakMap<readonly Part[], { directory: string; items: readonly ExtractedPartImage[] }>();

const basenameOf = (source: string): string | undefined => {
  const cleaned = source.replace(/[?#].*$/, '').replace(/[\\/]+$/, '');
  const parts = cleaned.split(/[\\/]/);
  const last = parts[parts.length - 1]?.trim();
  return last || undefined;
};

const parseMarkdownImageTarget = (rawTarget: string): string | null => {
  const trimmed = rawTarget.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('<')) {
    const close = trimmed.indexOf('>');
    if (close <= 1) return null;
    return trimmed.slice(1, close).trim() || null;
  }
  const match = trimmed.match(/^(\S+)/);
  if (!match?.[1]) return null;
  const candidate = match[1].replace(/^['"]|['"]$/g, '').trim();
  return candidate || null;
};

const isAllowedLocalSource = (source: string): boolean => {
  if (!isLocalMarkdownImageSource(source)) return false;
  if (WINDOWS_DRIVE_PATTERN.test(source)) return true;
  return !CUSTOM_SCHEME_PATTERN.test(source);
};

const toFilePartImage = (part: FilePart): ExtractedPartImage | null => {
  if (!part.mime.toLowerCase().startsWith('image/')) return null;
  const url = part.url;
  if (isPiImageRef(url)) {
    return {
      url,
      filename: part.filename?.trim() || undefined,
      mimeType: part.mime,
      sourceKind: 'pi',
    };
  }
  if (ANY_DATA_OR_BLOB_IMAGE_PATTERN.test(url)) {
    return {
      url,
      filename: part.filename?.trim() || undefined,
      mimeType: part.mime,
      sourceKind: 'inline',
    };
  }
  return null;
};

const extractTextImages = (text: string, allowLocal: boolean): ExtractedPartImage[] => {
  const stripped = text
    .replace(FENCED_CODE_BLOCK_PATTERN, '')
    .replace(INLINE_CODE_PATTERN, '');
  const found: ExtractedPartImage[] = [];
  const matches = [...stripped.matchAll(MARKDOWN_IMAGE_PATTERN)];
  for (let index = matches.length - 1; index >= 0; index -= 1) {
    const match = matches[index];
    if (!match) continue;
    const alt = match[1]?.trim() || '';
    const target = parseMarkdownImageTarget(match[2] ?? '');
    if (!target || target === 'streamdown:incomplete-image') continue;
    if (INLINE_DATA_IMAGE_PATTERN.test(target)) {
      found.push({
        url: target,
        filename: alt || undefined,
        sourceKind: 'inline',
      });
      continue;
    }
    if (allowLocal && isAllowedLocalSource(target)) {
      found.push({
        url: `local:${target}`,
        filename: alt || basenameOf(target),
        sourceKind: 'local-markdown',
        localSource: target,
      });
    }
  }
  return found;
};

const extractPartsImages = (parts: readonly Part[], directory: string | null): readonly ExtractedPartImage[] => {
  const directoryKey = directory ? 'local' : '';
  const cached = partImageCache.get(parts);
  if (cached && cached.directory === directoryKey) return cached.items;
  const items: ExtractedPartImage[] = [];
  const allowLocal = Boolean(directory);
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index];
    if (!part) continue;
    if (part.type === 'file') {
      const image = toFilePartImage(part);
      if (image) items.push(image);
      continue;
    }
    if (part.type === 'tool') {
      if (part.state.status === 'pending' || !part.state.attachments?.length) continue;
      const attachments = part.state.attachments;
      for (let attachmentIndex = attachments.length - 1; attachmentIndex >= 0; attachmentIndex -= 1) {
        const attachment = attachments[attachmentIndex];
        if (!attachment) continue;
        const image = toFilePartImage(attachment);
        if (image) items.push(image);
      }
      continue;
    }
    if (part.type === 'text' && part.text.includes('![')) {
      items.push(...extractTextImages(part.text, allowLocal));
    }
  }
  partImageCache.set(parts, { directory: directoryKey, items });
  return items;
};

export const collectSessionImages = (
  messages: readonly Message[],
  partsByMessageId: Readonly<Record<string, readonly Part[] | undefined>>,
  directory: string | null,
): SessionImageItem[] => {
  const seen = new Set<string>();
  const collected: SessionImageItem[] = [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || !hasParts(message)) continue;
    const parts = partsByMessageId[message.id];
    if (!parts?.length) continue;
    const extracted = extractPartsImages(parts, directory);
    for (const item of extracted) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      collected.push({
        id: `${message.id}:${item.url}`,
        url: item.url,
        messageId: message.id,
        filename: item.filename,
        mimeType: item.mimeType,
        sourceKind: item.sourceKind,
        localSource: item.localSource,
      });
    }
  }
  return collected;
};

export const isSameSessionImageList = (
  left: readonly SessionImageItem[],
  right: readonly SessionImageItem[],
): boolean => {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (!a || !b) return false;
    if (
      a.id !== b.id
      || a.url !== b.url
      || a.messageId !== b.messageId
      || a.filename !== b.filename
      || a.mimeType !== b.mimeType
      || a.sourceKind !== b.sourceKind
      || a.localSource !== b.localSource
    ) {
      return false;
    }
  }
  return true;
};
