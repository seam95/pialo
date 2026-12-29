import React, { act } from 'react';
import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { renderToStaticMarkup } from 'react-dom/server';

import { SettingsChip, SettingsChipGroup, SettingsChipTrack } from './SettingsSection';

const buttonFor = (markup: string, label: string): string => {
  const start = markup.indexOf(`>${label}</button>`);
  return markup.slice(markup.lastIndexOf('<button', start), start);
};

describe('SettingsChipGroup', () => {
  test('a chip with a tooltip keeps the tooltip trigger on its own button', () => {
    const markup = renderToStaticMarkup(
      <SettingsChipGroup
        value="ask"
        aria-label="Permission mode"
        onChange={() => undefined}
        options={[
          { value: 'ask', label: 'Ask', tooltip: 'Asks before each tool call' },
          { value: 'auto', label: 'Auto', tooltip: 'Runs the allowed tools' },
          { value: 'off', label: 'Off', disabled: true },
        ]}
      />,
    );

    const ask = buttonFor(markup, 'Ask');
    const auto = buttonFor(markup, 'Auto');
    const off = buttonFor(markup, 'Off');
    expect(ask).toContain('data-base-ui-tooltip-trigger');
    expect(ask).toContain('aria-pressed="true"');
    expect(auto).toContain('data-base-ui-tooltip-trigger');
    expect(auto).toContain('aria-pressed="false"');
    expect(off).toContain('disabled');
    expect(markup).toContain('role="group" aria-label="Permission mode"');
  });

  test('disables the single sliding indicator when multiple chips are selected in one track', async () => {
    const dom = new Window({ url: 'http://settings-chip.test' });
    const names = ['window', 'document', 'HTMLElement', 'Element', 'Node', 'IS_REACT_ACT_ENVIRONMENT'] as const;
    const saved = new Map(names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    const values = {
      window: dom,
      document: dom.document,
      HTMLElement: dom.HTMLElement,
      Element: dom.Element,
      Node: dom.Node,
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const name of names) {
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: values[name] });
    }
    const host = document.createElement('div');
    document.body.append(host);
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(host);

    const stubMetrics = (element: HTMLElement, left: number) => {
      Object.defineProperty(element, 'offsetWidth', { configurable: true, value: 60 });
      Object.defineProperty(element, 'offsetHeight', { configurable: true, value: 28 });
      Object.defineProperty(element, 'offsetLeft', { configurable: true, value: left });
      Object.defineProperty(element, 'offsetTop', { configurable: true, value: 2 });
    };

    try {
      await act(async () => {
        root.render(
          <SettingsChipTrack aria-label="Platforms">
            <SettingsChip selected onClick={() => undefined}>macOS</SettingsChip>
            <SettingsChip selected={false} onClick={() => undefined}>Linux</SettingsChip>
          </SettingsChipTrack>,
        );
      });
      const track = host.querySelector<HTMLElement>('[role="group"]');
      const buttons = host.querySelectorAll<HTMLElement>('button');
      buttons.forEach((button, index) => {
        stubMetrics(button, index * 64);
        Object.defineProperty(button, 'offsetParent', { configurable: true, value: track });
      });

      await act(async () => {
        root.render(
          <SettingsChipTrack aria-label="Platforms">
            <SettingsChip selected onClick={() => undefined}>macOS</SettingsChip>
            <SettingsChip selected={false} onClick={() => undefined}>Linux</SettingsChip>
          </SettingsChipTrack>,
        );
      });

      await act(async () => {
        root.render(
          <SettingsChipTrack aria-label="Platforms">
            <SettingsChip selected onClick={() => undefined}>macOS</SettingsChip>
            <SettingsChip selected onClick={() => undefined}>Linux</SettingsChip>
          </SettingsChipTrack>,
        );
      });

      expect(track?.getAttribute('data-sliding-indicator')).toBeNull();
    } finally {
      await act(async () => root.unmount());
      await dom.happyDOM.close();
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
      host.remove();
    }
  });
});
