import type { TweakValue } from '@pialo/contracts';

const isStringValue = (value: TweakValue): value is string => Object.prototype.toString.call(value) === '[object String]';

export const normalizeColor = (value: TweakValue): string => {
  if (!isStringValue(value)) return String(value);
  const text = value.trim();
  const short = /^#([0-9a-fA-F]{3})$/.exec(text);
  if (short?.[1] !== undefined) {
    return `#${[...short[1]].map((channel) => channel + channel).join('')}`.toLowerCase();
  }
  const full = /^#([0-9a-fA-F]{6})(?:[0-9a-fA-F]{2})?$/.exec(text);
  if (full?.[1] !== undefined) return `#${full[1]}`.toLowerCase();
  return value;
};
