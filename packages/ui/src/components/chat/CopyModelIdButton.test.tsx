import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nProvider } from '@/lib/i18n';
import { formatModelSelection } from '@/lib/modelIdentifier';
import * as clipboard from '@/lib/clipboard';
import { toast } from '@/components/ui/toast';
import type { ModelPickerEntry } from '@/components/model-picker/ModelPickerList';
import { CopyModelIdButton } from './CopyModelIdButton';

const ENTRY: ModelPickerEntry = {
  providerID: 'anthropic',
  modelID: 'claude-sonnet-4',
  model: { id: 'claude-sonnet-4', name: 'Claude Sonnet 4' },
};

const GLOBAL_NAMES = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'HTMLInputElement',
  'Element',
  'Node',
  'SVGElement',
  'Event',
  'MouseEvent',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

describe('formatModelSelection', () => {
  test('formats provider/model with optional #variant', () => {
    expect(formatModelSelection({ providerID: 'anthropic', modelID: 'claude-sonnet-4' })).toBe('anthropic/claude-sonnet-4');
    expect(formatModelSelection({ providerID: 'anthropic', modelID: 'claude-sonnet-4', variant: 'high' })).toBe('anthropic/claude-sonnet-4#high');
    expect(formatModelSelection({ providerID: ' ', modelID: 'claude-sonnet-4' })).toBeNull();
  });
});

describe('CopyModelIdButton', () => {
  let dom: Window;
  let host: HTMLDivElement;
  let root: Root;
  let saved: Map<string, PropertyDescriptor | undefined>;

  beforeEach(() => {
    dom = new Window({ url: 'http://copy-model-id.test' });
    saved = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    Object.assign(globalThis, {
      window: dom,
      document: dom.document,
      navigator: dom.navigator,
      HTMLElement: dom.HTMLElement,
      HTMLInputElement: dom.HTMLInputElement,
      Element: dom.Element,
      Node: dom.Node,
      SVGElement: dom.SVGElement,
      Event: dom.Event,
      MouseEvent: dom.MouseEvent,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    await dom.happyDOM.close();
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  test('copies provider/model#variant without bubbling clicks and toasts success', async () => {
    const copied: string[] = [];
    const successes: Array<[unknown, unknown]> = [];
    const copySpy = spyOn(clipboard, 'copyTextToClipboard').mockImplementation(async (text) => {
      copied.push(text);
      return { ok: true, method: 'clipboard' };
    });
    const prevSuccess = toast.success;
    toast.success = ((message: unknown, data?: unknown) => {
      successes.push([message, data]);
      return '1';
    }) as typeof toast.success;
    let parentClicks = 0;

    try {
      await act(async () => {
        root.render(
          <I18nProvider>
            <div onClick={() => { parentClicks += 1; }}>
              <CopyModelIdButton entry={ENTRY} variant="high" isSelected />
            </div>
          </I18nProvider>,
        );
      });

      const button = host.querySelector('button');
      expect(button?.getAttribute('data-replaces-check')).toBe('true');
      expect(button?.getAttribute('aria-label')).toBe('Copy model ID: anthropic/claude-sonnet-4#high');

      await act(async () => {
        button?.click();
        await Promise.resolve();
      });

      expect(parentClicks).toBe(0);
      expect(copied).toEqual(['anthropic/claude-sonnet-4#high']);
      expect(successes).toEqual([['Model ID copied', { description: 'anthropic/claude-sonnet-4#high' }]]);
    } finally {
      copySpy.mockRestore();
      toast.success = prevSuccess;
    }
  });

  test('toasts an error when clipboard copy fails', async () => {
    const errors: unknown[] = [];
    const copySpy = spyOn(clipboard, 'copyTextToClipboard').mockResolvedValue({ ok: false, error: 'denied' });
    const prevError = toast.error;
    toast.error = ((message: unknown) => {
      errors.push(message);
      return '1';
    }) as typeof toast.error;

    try {
      await act(async () => {
        root.render(
          <I18nProvider>
            <CopyModelIdButton entry={ENTRY} isSelected={false} />
          </I18nProvider>,
        );
      });

      const button = host.querySelector('button');
      expect(button?.getAttribute('data-replaces-check')).toBeNull();
      expect(button?.getAttribute('aria-label')).toBe('Copy model ID: anthropic/claude-sonnet-4');

      await act(async () => {
        button?.click();
        await Promise.resolve();
      });

      expect(errors).toEqual(['Could not copy to the clipboard']);
    } finally {
      copySpy.mockRestore();
      toast.error = prevError;
    }
  });
});
