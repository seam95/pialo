const MAX_REMEMBERED_HEIGHTS = 500;
const rememberedHeights = new Map<string, number>();

export const visualizationPartId = (messageId: string, refIndex: number): string => `${messageId}:viz:${refIndex}`;

export const rememberVisualizationHeight = (id: string, height: number): void => {
  rememberedHeights.delete(id);
  rememberedHeights.set(id, height);
  if (rememberedHeights.size > MAX_REMEMBERED_HEIGHTS) {
    const oldest = rememberedHeights.keys().next().value;
    if (oldest !== undefined) rememberedHeights.delete(oldest);
  }
};

export const rememberedVisualizationHeight = (id: string): number | undefined => rememberedHeights.get(id);

const printable = (value: string): string => (
  Array.from(value).filter((character) => character.charCodeAt(0) >= 0x20).join('')
);

export const visualizationFileName = (title: string): string => {
  const base = printable(title)
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .slice(0, 80)
    .trim();
  const name = base || 'visualization';
  return name.toLowerCase().endsWith('.html') ? name : `${name}.html`;
};

export const MAX_SNAPSHOT_REBUILDS = 2;

export const loadMeansNavigation = (loads: number): boolean => loads > 1;
