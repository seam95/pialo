import { describe, expect, test } from 'bun:test';
import { parseReleaseNotesMarkdown } from './releaseNotes';

describe('parseReleaseNotesMarkdown', () => {
  test('reads the title, intro and groups the server writes for a release', () => {
    expect(parseReleaseNotesMarkdown('**Comments everywhere**\n\nA short intro.\n\n### New\n\n- **Comments:** on code.\n\n### Fixes\n\n- Chat: no freeze (thanks to @someone).\n- Git: faster.')).toEqual({
      title: 'Comments everywhere',
      intro: 'A short intro.',
      groups: [
        { key: 'new', bullets: ['**Comments:** on code.'] },
        { key: 'fixes', bullets: ['Chat: no freeze (thanks to @someone).', 'Git: faster.'] },
      ],
    });
  });

  test('a release without a title starts with its groups', () => {
    expect(parseReleaseNotesMarkdown('### Improvements\n\n- Faster.')).toEqual({ title: null, intro: null, groups: [{ key: 'improvements', bullets: ['Faster.'] }] });
  });

  test('other Markdown stays Markdown', () => {
    expect(parseReleaseNotesMarkdown('See release notes at https://github.com/pialo/pialo/releases')).toBe(null);
    expect(parseReleaseNotesMarkdown('### Highlights\n\n- Something.')).toBe(null);
    expect(parseReleaseNotesMarkdown('### New\n\nA paragraph under a group.')).toBe(null);
  });

  test('parses valid pialo-art marker and drops invalid presentation silently', () => {
    const valid = JSON.stringify({ icons: ['terminal'], paths: [{ d: 'M0 0 L10 10', stroke: 'accent' }] });
    expect(parseReleaseNotesMarkdown(`<!--pialo-art:${valid}-->\n\n**Title**\n\n### New\n\n- **Shell:** faster.`)).toEqual({
      title: 'Title',
      intro: null,
      presentation: { icons: ['terminal'], paths: [{ d: 'M0 0 L10 10', stroke: 'accent' }] },
      groups: [{ key: 'new', bullets: ['**Shell:** faster.'] }],
    });

    expect(parseReleaseNotesMarkdown('<!--pialo-art:{"icons":["bad"],"paths":[{"d":"M0 0"}]}-->\n\n### New\n\n- Safe.')).toEqual({
      title: null,
      intro: null,
      groups: [{ key: 'new', bullets: ['Safe.'] }],
    });
  });
});
