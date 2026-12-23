import { afterEach, describe, expect, test } from 'bun:test';

import { isSvgPicture, pictureActionPlan, pictureDisplayName, savedPictureName } from './pictureActions';

const originalCanShare = Object.getOwnPropertyDescriptor(navigator, 'canShare');

afterEach(() => {
  if (originalCanShare) Object.defineProperty(navigator, 'canShare', originalCanShare);
  else Reflect.deleteProperty(navigator, 'canShare');
});

describe('pictureActions', () => {
  test('pictureDisplayName removes unsafe characters, rejects URL schemes, and truncates long names', () => {
    expect(pictureDisplayName('cat\u202e\n.png')).toBe('cat.png');
    expect(pictureDisplayName('https://example.com/a.png')).toBeNull();
    expect(pictureDisplayName('data:image/png;base64,abc')).toBeNull();
    expect(pictureDisplayName('a'.repeat(150))?.length).toBe(120);
  });

  test('savedPictureName derives a safe filename and fallback extension', () => {
    expect(savedPictureName('/tmp/photo.webp', 'image/png')).toBe('photo.webp');
    expect(savedPictureName('screenshot', 'image/jpeg')).toBe('screenshot.jpg');
    expect(savedPictureName('javascript:alert(1)', 'image/png')).toBe('image.png');
  });

  test('isSvgPicture recognizes SVG mime types and extensions', () => {
    expect(isSvgPicture('icon.svg', undefined)).toBe(true);
    expect(isSvgPicture('icon', 'image/svg+xml')).toBe(true);
    expect(isSvgPicture('photo.png', 'image/png')).toBe(false);
  });

  test('pictureActionPlan exposes link download on desktop and optional web share on handheld', () => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, writable: true, value: () => true });
    expect(pictureActionPlan({ handheld: false })).toEqual({ download: 'link', share: null });
    expect(pictureActionPlan({ handheld: true })).toEqual({ download: 'link', share: 'web' });

    Object.defineProperty(navigator, 'canShare', { configurable: true, writable: true, value: () => false });
    expect(pictureActionPlan({ handheld: true })).toEqual({ download: 'link', share: null });
  });
});
