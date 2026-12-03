import type { Part } from '@/lib/pi/model';


const partRecord = (part: Part): Record<string, unknown> => part as unknown as Record<string, unknown>;

const partTypeOf = (part: Part): string => {
  const value = partRecord(part).type;
  return typeof value === 'string' ? value : '';
};

const partToolOf = (part: Part): string => {
  const value = partRecord(part).tool;
  return typeof value === 'string' ? value : '';
};

const partTextOf = (part: Part): string => {
  const value = partRecord(part).text;
  return typeof value === 'string' ? value : '';
};

const labelForPart = (part: Part): string => {
  const type = partTypeOf(part);
  if (type === 'tool') {
    const tool = partToolOf(part).trim().toLowerCase();
    return tool || 'tool';
  }
  return type || 'unknown';
};

export const derivePartsLabel = (parts: Part[]): string => {
  if (parts.length === 0) return '';
  const seen: string[] = [];
  for (const part of parts) {
    const label = labelForPart(part);
    if (!seen.includes(label)) {
      seen.push(label);
    }
  }
  return seen.join(' + ');
};

const collapseWhitespace = (text: string): string =>
  text.replace(/\s+/g, ' ').trim();

export const deriveUserSnippet = (parts: Part[]): string => {
  for (const part of parts) {
    if (partTypeOf(part) === 'text') {
      const cleaned = collapseWhitespace(partTextOf(part));
      if (cleaned.length === 0) continue;
      return cleaned;
    }
  }
  const nonTextCount = parts.filter((part) => partTypeOf(part) !== 'text').length;
  if (nonTextCount === 0) return '';
  return `${nonTextCount} attachment${nonTextCount === 1 ? '' : 's'}`;
};

export const formatMessagePreviewTime = (timestamp: number | null): string => {
  if (!timestamp || !Number.isFinite(timestamp)) return '-';
  return new Date(timestamp).toLocaleString(undefined, {
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
};
