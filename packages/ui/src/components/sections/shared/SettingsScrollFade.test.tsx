/**
 * Settings panes meet their scroll edges the way the rest of the app does: the
 * shared scroll shadow fades the content out, on the colour of the pane behind
 * it. A pane that leaves the switch off ends in a hard cut.
 */

import { describe, expect, test } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { SettingsPageLayout } from './SettingsPageLayout';
import { SettingsSidebarLayout } from './SettingsSidebarLayout';

const bandSurfaces = (markup: string): string[] => {
  const bands = markup.match(/<div[^>]*class="scroll-fade-band[^"]*"[^>]*>/g) ?? [];
  return bands.map((band) => {
    const style = band.match(/style="([^"]*)"/)?.[1] ?? '';
    return style.match(/--scroll-fade-surface:\s*([^;"]+)/)?.[1] ?? '';
  });
};

const scroller = (markup: string): string => {
  const start = markup.indexOf('data-scroll-shadow="true"');
  expect(start).toBeGreaterThan(-1);
  return markup.slice(markup.lastIndexOf('<', start), start + 200);
};

describe('settings scroll edges', () => {
  test('a settings page fades its content out over the background', () => {
    const markup = renderToStaticMarkup(
      <SettingsPageLayout title="Plugins">
        <div style={{ height: 4000 }} />
      </SettingsPageLayout>,
    );

    expect(scroller(markup)).toContain('data-scroll-fade-bands="true"');
    expect(bandSurfaces(markup)).toEqual(['var(--background)', 'var(--background)']);
  });

  test('a settings sidebar fades over the surface it sits on', () => {
    const sidebar = renderToStaticMarkup(
      <SettingsSidebarLayout>
        <div style={{ height: 4000 }} />
      </SettingsSidebarLayout>,
    );
    const background = renderToStaticMarkup(
      <SettingsSidebarLayout variant="background">
        <div style={{ height: 4000 }} />
      </SettingsSidebarLayout>,
    );

    expect(scroller(sidebar)).toContain('data-scroll-fade-bands="true"');
    expect(bandSurfaces(sidebar)).toEqual(['var(--sidebar)', 'var(--sidebar)']);
    expect(bandSurfaces(background)).toEqual(['var(--background)', 'var(--background)']);
  });
});
