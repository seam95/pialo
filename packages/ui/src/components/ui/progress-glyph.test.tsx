import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { ClockPausedContext } from '@/hooks/clockPausedContext';
import { ProgressGlyph, type Activity } from './progress-glyph';

const STATES: Activity[] = [
  'running',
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
    <ClockPausedContext.Provider value={paused}><ProgressGlyph state="running" /></ClockPausedContext.Provider>,
  );
  expect(markup(true)).toContain('data-paused=""');
  expect(markup(false)).not.toContain('data-paused');
});

test('all 11 glyphs draw only paths with stroke on the root svg', () => {
  for (const state of STATES) {
    const markup = renderToStaticMarkup(<ProgressGlyph state={state} />);
    expect({ state, hasPath: /<path\b/.test(markup) }).toEqual({ state, hasPath: true });
    expect({ state, hasStroke: markup.includes('stroke="currentColor"') }).toEqual({ state, hasStroke: true });
    expect({ state, clearedInButtons: /<(rect|circle|ellipse|polygon|line)\b/.test(markup) }).toEqual({ state, clearedInButtons: false });
  }
});
