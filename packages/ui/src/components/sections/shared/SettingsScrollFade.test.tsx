/**
 * Settings panes meet their scroll edges the way the rest of the app does: the
 * shared scroll shadow fades the content out, on the colour of the pane behind
 * it. A pane that leaves the switch off ends in a hard cut, and a save status
 * left inside the scroller would be covered by the fade.
 */

import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { I18nProvider } from '@/lib/i18n';

import { SettingsPageLayout } from './SettingsPageLayout';
import { SettingsSidebarLayout } from './SettingsSidebarLayout';

const parse = (markup: string): HTMLElement => {
  const window = new Window();
  window.document.body.innerHTML = markup;
  return window.document.body as unknown as HTMLElement;
};

const scrollEdges = (root: HTMLElement) => {
  const scroller = root.querySelector('[data-scroll-shadow="true"]');
  expect(scroller?.getAttribute('data-scroll-fade-bands')).toBe('true');
  const surfaces = [...root.querySelectorAll('.scroll-fade-band')].map(
    (band) => (band as HTMLElement).style.getPropertyValue('--scroll-fade-surface'),
  );
  return { scroller, surfaces };
};

describe('settings scroll edges', () => {
  test('a settings page fades its content out over the background', () => {
    const root = parse(renderToStaticMarkup(
      <I18nProvider>
        <SettingsPageLayout title="Plugins" namedBySidebar showSaveStatus>
          <div />
        </SettingsPageLayout>
      </I18nProvider>,
    ));

    const { scroller, surfaces } = scrollEdges(root);
    expect(surfaces).toEqual(['var(--background)', 'var(--background)']);
    expect(scroller?.querySelector('[data-settings-save-overlay]')).toBeNull();
    expect(root.querySelector('[data-settings-save-overlay]')).not.toBeNull();
  });

  test('a settings sidebar fades over the surface it sits on', () => {
    const sidebar = parse(renderToStaticMarkup(
      <SettingsSidebarLayout>
        <div />
      </SettingsSidebarLayout>,
    ));
    const background = parse(renderToStaticMarkup(
      <SettingsSidebarLayout variant="background">
        <div />
      </SettingsSidebarLayout>,
    ));

    expect(scrollEdges(sidebar).surfaces).toEqual(['var(--sidebar)', 'var(--sidebar)']);
    expect(scrollEdges(background).surfaces).toEqual(['var(--background)', 'var(--background)']);
  });
});
