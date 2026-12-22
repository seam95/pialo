import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_CHAT_LINE_HEIGHT,
  MAX_CHAT_LINE_HEIGHT,
  MIN_CHAT_LINE_HEIGHT,
  clampChatLineHeight,
  getChatLineHeightStyle,
} from './typography';

describe('chat line height helpers', () => {
  test('clamps percentages into the supported integer range', () => {
    expect(clampChatLineHeight(50)).toBe(MIN_CHAT_LINE_HEIGHT);
    expect(clampChatLineHeight(200)).toBe(MAX_CHAT_LINE_HEIGHT);
    expect(clampChatLineHeight(112.6)).toBe(113);
    expect(clampChatLineHeight(Number.NaN)).toBe(DEFAULT_CHAT_LINE_HEIGHT);
  });

  test('omits the custom CSS variable at the default 100%', () => {
    expect(getChatLineHeightStyle(100)).toBeUndefined();
    expect(getChatLineHeightStyle(99.6)).toBeUndefined();
    expect(getChatLineHeightStyle(125)).toEqual({ '--chat-line-height-scale': '1.25' });
    expect(getChatLineHeightStyle(40)).toEqual({ '--chat-line-height-scale': '0.75' });
  });
});
