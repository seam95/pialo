// Custom Pialo glyphs kept outside `@remixicon/react`, drawn on Remix Icon's
// 24x24 grid using `<path>` elements only so button SVG rules never clear them.

export const brandAndCustomGlyphs = [
  // Worktree: Remix Icon folder with the bottom-right corner cut away for a
  // three-node branch in 2px lines matching `git-branch`.
  [
    'worktree',
    '<path fill="currentColor" d="M22 11H20V7H11.5858L9.58579 5H4V19H11V21H3C2.44772 21 2 20.5523 2 20V4C2 3.44772 2.44772 3 3 3H10.4142L12.4142 5H21C21.5523 5 22 5.44772 22 6V11Z"/><path fill="none" stroke="currentColor" stroke-width="2" d="M15.5 14V21M21 14V14.5C21 16.4 19.9 17.5 18 17.5H17.5C16.4 17.5 15.5 18.4 15.5 19.5"/><path fill="currentColor" d="M15.5 12a2 2 0 1 0 0 4 2 2 0 1 0 0-4ZM21 12a2 2 0 1 0 0 4 2 2 0 1 0 0-4ZM15.5 19a2 2 0 1 0 0 4 2 2 0 1 0 0-4Z"/>',
  ],
  // Session card toggle: rounded frame matching `panel-left`, with the upper
  // right corner partitioned off as a card.
  [
    'panel-card',
    '<path fill="currentColor" fill-rule="evenodd" d="M5 3H19A3 3 0 0 1 22 6V19A3 3 0 0 1 19 22H5A3 3 0 0 1 2 19V6A3 3 0 0 1 5 3ZM5 5A1 1 0 0 0 4 6V19A1 1 0 0 0 5 20H19A1 1 0 0 0 20 19V6A1 1 0 0 0 19 5ZM12.5 5H14.5V12H20V14H12.5Z"/>',
  ],
  // Left sidebar toggle: paired with `panel-card` using the same rounded frame
  // and full-height divider.
  [
    'panel-left',
    '<path fill="currentColor" fill-rule="evenodd" d="M5 3H19A3 3 0 0 1 22 6V19A3 3 0 0 1 19 22H5A3 3 0 0 1 2 19V6A3 3 0 0 1 5 3ZM5 5A1 1 0 0 0 4 6V19A1 1 0 0 0 5 20H19A1 1 0 0 0 20 19V6A1 1 0 0 0 19 5ZM7 5H9V20H7Z"/>',
  ],
  // Fork-from-here: a branch leaving the current turn.
  [
    'fork',
    '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21v-8"/><path d="M12 13c0-3 2-5 5-5h3"/><path d="M12 13c0-3-2-5-5-5H4"/><path d="m17 5 3 3-3 3"/><path d="m7 5-3 3 3 3"/></g>',
  ],
  // Hang-up handset: Remix Icon has no phone-off glyph.
  [
    'phone-off',
    '<path d="M2 15.8v-3.4C2 10 6.2 7.6 12 7.6s10 2.4 10 4.8v3.4l-5.5-1.1-.6-3a15 15 0 0 0-7.8 0l-.6 3Z" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="2"/>',
  ],
  // File diff: matches Remix Icon `file-text` outer frame with `+` and `-`.
  [
    'file-diff',
    '<path fill="currentColor" d="M21 8V20.9932C21 21.5501 20.5552 22 20.0066 22H3.9934C3.44495 22 3 21.556 3 21.0082V2.9918C3 2.45531 3.4487 2 4.00221 2H14.9968L21 8ZM19 9H14V4H5V20H19V9ZM11 8H13V10H15V12H13V14H11V12H9V10H11V8ZM9 16H15V18H9V16Z"/>',
  ],
  // Square activity: matches Remix Icon `terminal-box` frame with a pulse wave.
  [
    'square-activity',
    '<path fill="currentColor" d="M3 3H21C21.5523 3 22 3.44772 22 4V20C22 20.5523 21.5523 21 21 21H3C2.44772 21 2 20.5523 2 20V4C2 3.44772 2.44772 3 3 3ZM4 5V19H20V5H4Z"/><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="M6 12H8.5L10.3 8.2L13.7 15.8L15.5 12H18"/>',
  ],
]
