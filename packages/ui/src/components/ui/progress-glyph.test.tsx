import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { ClockPausedContext } from '@/hooks/clockPausedContext';
import { ProgressGlyph, RunningSpinnerGlyph, type Activity } from './progress-glyph';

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

test('the running spinner turns only when spinning', () => {
  const still = renderToStaticMarkup(<RunningSpinnerGlyph spinning={false} />);
  const turning = renderToStaticMarkup(<RunningSpinnerGlyph />);
  expect(still).toContain('data-progress-glyph="running"');
  expect(still).not.toContain('tr-glyph-turn');
  expect(turning).toContain('tr-glyph-turn');
});

test('all 10 glyphs draw only paths with stroke on the root svg', () => {
  for (const state of STATES) {
    const markup = renderToStaticMarkup(<ProgressGlyph state={state} />);
    expect({ state, hasPath: /<path\b/.test(markup) }).toEqual({ state, hasPath: true });
    expect({ state, hasStroke: markup.includes('stroke="currentColor"') }).toEqual({ state, hasStroke: true });
    expect({ state, clearedInButtons: /<(rect|circle|ellipse|polygon|line)\b/.test(markup) }).toEqual({ state, clearedInButtons: false });
  }
});
