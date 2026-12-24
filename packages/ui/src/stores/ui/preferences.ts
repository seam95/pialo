import { UI_FONT_SIZE_BASE } from '@/lib/typography';
import type { FileEditorKeymap, LargeTextPasteBehavior } from './types';

export const clampContextEditorTreeWidth = (width: number): number =>
  Math.min(480, Math.max(200, Math.round(width)));

export const DEFAULT_LARGE_TEXT_PASTE_BEHAVIOR: LargeTextPasteBehavior = 'ask';

export const normalizeLargeTextPasteBehavior = (value: unknown): LargeTextPasteBehavior => {
  if (value === 'attach' || value === 'inline' || value === 'ask' || value === 'inline-double-paste') {
    return value;
  }
  return DEFAULT_LARGE_TEXT_PASTE_BEHAVIOR;
};

export function normalizeFileEditorKeymap(value: unknown): FileEditorKeymap {
  return value === 'vim' ? 'vim' : 'default';
}

export const DEFAULT_UI_FONT_SIZE = UI_FONT_SIZE_BASE;

export const MIN_UI_FONT_SIZE = 8;

export const DEFAULT_CODE_FONT_SIZE = 14;

export const DEFAULT_CONTEXT_EDITOR_TREE_WIDTH = 208;
