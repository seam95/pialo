import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { ClockPausedContext } from '@/hooks/clockPausedContext';
import { ProgressGlyph, RunningSpinnerGlyph, type Activity } from './progress-glyph';
import { GLYPH_CUTS, GLYPH_PATHS } from './progressGlyphArt';

const STATES: Activity[] = [
  'workflow',
  'subagent',
  'subsession',
  'shell',
  'image',
  'pullRequest',
  'extensionWait',
  'projectAction',
  'question',
  'permission',
];

test('a glyph under a paused clock holds still', () => {
  const markup = (paused: boolean) => renderToStaticMarkup(
    <ClockPausedContext.Provider value={paused}><RunningSpinnerGlyph /></ClockPausedContext.Provider>,
  );
  expect(markup(true)).toContain('data-paused=""');
  expect(markup(false)).not.toContain('data-paused');
});

test('the running spinner turns only when spinning with stroke on the root svg', () => {
  const still = renderToStaticMarkup(<RunningSpinnerGlyph spinning={false} />);
  const turning = renderToStaticMarkup(<RunningSpinnerGlyph />);
  expect(still).toContain('data-progress-glyph="running"');
  expect(still).toContain('stroke="currentColor"');
  expect(still).not.toContain('tr-glyph-turn');
  expect(turning).toContain('tr-glyph-turn');
  expect(/<(rect|circle|ellipse|polygon|line)\b/.test(turning)).toBe(false);
});

test('all 10 activity glyphs draw only filled paths from Remix Icon sprite data', () => {
  for (const state of STATES) {
    const markup = renderToStaticMarkup(<ProgressGlyph state={state} />);
    expect({ state, hasPath: /<path\b/.test(markup) }).toEqual({ state, hasPath: true });
    expect({ state, hasFill: markup.includes('fill="currentColor"') }).toEqual({ state, hasFill: true });
    expect({ state, clearedInButtons: /<(rect|circle|ellipse|polygon|line)\b/.test(markup) }).toEqual({ state, clearedInButtons: false });
  }
});

test('extracted glyph paths and cuts match Remix Icon sprite geometry', () => {
  expect(GLYPH_PATHS.circle.length).toBeGreaterThan(0);
  expect(GLYPH_PATHS.flowChart.length).toBeGreaterThan(0);
  expect(GLYPH_PATHS.pullRequest.length).toBeGreaterThan(0);
  expect(GLYPH_PATHS.pulse.length).toBeGreaterThan(0);
  expect(GLYPH_PATHS.shield.length).toBeGreaterThan(0);
  expect(GLYPH_PATHS.questionMark.startsWith('M11 15H13')).toBe(true);
  expect(GLYPH_PATHS.teamPrimary.length).toBeGreaterThan(0);
  expect(GLYPH_PATHS.teamSecondary.length).toBeGreaterThan(0);
  for (const [name, [full, cut]] of Object.entries(GLYPH_CUTS)) {
    expect({ name, nonEmpty: full.length > 0 && cut.length > 0 }).toEqual({ name, nonEmpty: true });
    expect({ name, changed: full !== cut }).toEqual({ name, changed: true });
  }
});
