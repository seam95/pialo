import type { Element } from 'hast';

export type RememberedMeasurement = {
  natural: number[];
  available: number;
  font: string;
  dir: string;
  surface: string;
  typography: string;
};

const rememberedMeasurements = new WeakMap<Element, RememberedMeasurement>();

export const rememberMeasurement = (node: Element | undefined, value: RememberedMeasurement): void => {
  if (node) rememberedMeasurements.set(node, value);
};

export const recallMeasurement = (
  node: Element | undefined,
  dir: string,
  surface: string,
  typography: string,
  font: string,
): RememberedMeasurement | null => {
  if (!node) return null;
  const remembered = rememberedMeasurements.get(node);
  if (!remembered) return null;
  return remembered.dir === dir && remembered.surface === surface
    && remembered.typography === typography && remembered.font === font
    ? remembered
    : null;
};

export const availableWidth = (container: HTMLElement, view: Window): number => {
  const style = view.getComputedStyle(container);
  return Math.max(0, container.clientWidth - (parseFloat(style.paddingInlineStart) || 0) - (parseFloat(style.paddingInlineEnd) || 0) - 2);
};
