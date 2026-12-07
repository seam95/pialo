import React from 'react';
import { afterEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

const windowInstance = new Window({ url: 'https://app.test' });
Object.assign(globalThis, {
  window: windowInstance,
  document: windowInstance.document,
  navigator: windowInstance.navigator,
  HTMLElement: windowInstance.HTMLElement,
  Element: windowInstance.Element,
  Node: windowInstance.Node,
  NodeList: windowInstance.NodeList,
  Event: windowInstance.Event,
  CustomEvent: windowInstance.CustomEvent,
  MouseEvent: windowInstance.MouseEvent,
  KeyboardEvent: windowInstance.KeyboardEvent,
  FocusEvent: windowInstance.FocusEvent,
  DOMRect: windowInstance.DOMRect,
  customElements: windowInstance.customElements,
  MutationObserver: windowInstance.MutationObserver,
  CSS: windowInstance.CSS,
  getComputedStyle: windowInstance.getComputedStyle.bind(windowInstance),
  IS_REACT_ACT_ENVIRONMENT: true,
});

const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { FollowUpConfirmDialog } = await import('./FollowUpConfirmDialog');
const { buildFollowUpSendParams, canStartFollowUp, useVisualizationFollowUp } = await import('@/hooks/useVisualizationFollowUp');

type FollowUpHandle = ReturnType<typeof useVisualizationFollowUp>;

interface FollowUpCapture {
  current: FollowUpHandle | null;
}

type DialogProps = React.ComponentProps<typeof FollowUpConfirmDialog>;

const roots: Array<ReturnType<typeof createRoot>> = [];

const renderDialog = async (overrides: Partial<DialogProps> = {}) => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  const props: DialogProps = {
    open: true,
    title: '',
    prompt: 'Why is the p95 latency so high?',
    sending: false,
    onPromptChange: () => {},
    onConfirm: () => {},
    onCancel: () => {},
    ...overrides,
  };
  await act(async () => {
    root.render(
      <I18nProvider>
        <FollowUpConfirmDialog {...props} />
      </I18nProvider>,
    );
  });
  return { root, text: () => document.body.textContent ?? '', buttons: () => [...document.body.querySelectorAll('button')] };
};

afterEach(async () => {
  await act(async () => {
    for (const root of roots.splice(0)) root.unmount();
  });
  document.body.innerHTML = '';
});

describe('FollowUpConfirmDialog', () => {
  test('shows the editable prompt with send and cancel', async () => {
    const dialog = await renderDialog();
    const text = dialog.text();
    expect(text).toContain('Why is the p95 latency so high?');
    expect(text).toContain('Cancel');
    expect(text).toContain('Send');
    expect(document.body.querySelector('textarea')?.value).toBe('Why is the p95 latency so high?');
  });

  test('cuts a long title at 250 characters', async () => {
    const long = await renderDialog({ title: 'T'.repeat(300) });
    expect(long.text()).toContain('T'.repeat(250));
    expect(long.text()).not.toContain('T'.repeat(251));
  });

  test('hides an empty title block', async () => {
    const empty = await renderDialog({ title: '   ' });
    expect(empty.text()).not.toContain('surface-muted');
  });

  test('shows how many bytes of reference data the follow-up carries', async () => {
    const dialog = await renderDialog({ contextBytes: 128 });
    expect(dialog.text()).toContain('128');
  });

  test('refuses reference data above 16 KiB before opening', async () => {
    const capture: FollowUpCapture = { current: null };
    const Probe = () => {
      capture.current = useVisualizationFollowUp({ sessionId: 'ses-big', directory: '/project', readOnly: false, active: true });
      return null;
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(<I18nProvider><Probe /></I18nProvider>);
    });
    let accepted = true;
    await act(async () => {
      accepted = await (capture.current?.request({ prompt: 'Why?', context: { blob: 'x'.repeat(20 * 1024) } }) ?? Promise.resolve(true));
    });
    expect(accepted).toBe(false);
    expect(capture.current?.draft).toBeNull();
  });

  test('ignores a close request while a send is in flight', async () => {
    let cancels = 0;
    await renderDialog({ sending: true, onCancel: () => { cancels += 1; } });
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(cancels).toBe(0);
  });

  test('disables sending while the prompt is empty or a send is in flight', async () => {
    const empty = await renderDialog({ prompt: '   ' });
    expect(empty.buttons().filter((button) => button.disabled).length).toBeGreaterThan(0);

    const sending = await renderDialog({ sending: true });
    expect(sending.text()).toContain('Sending');
    expect(sending.buttons().find((button) => button.textContent?.includes('Sending'))?.disabled).toBe(true);
  });
});

describe('the follow-up lifecycle', () => {
  test('going hidden clears the pending draft and sending state', async () => {
    const capture: FollowUpCapture = { current: null };
    const Probe = () => {
      capture.current = useVisualizationFollowUp({ sessionId: 'ses-life', directory: '/project', readOnly: false, active: true });
      return null;
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);
    const render = async (visible: boolean) => {
      await act(async () => {
        root.render(
          <I18nProvider>
            <React.Activity mode={visible ? 'visible' : 'hidden'}>
              <Probe />
            </React.Activity>
          </I18nProvider>,
        );
      });
    };
    const resolutions: boolean[] = [];
    await render(true);
    await act(async () => {
      void capture.current?.request({ prompt: 'Why is this card blue?' }).then((value) => { resolutions.push(value); });
    });
    expect(capture.current?.draft).not.toBeNull();

    await render(false);
    expect(capture.current?.draft).toBeNull();
    expect(capture.current?.sending).toBe(false);
    expect(resolutions).toEqual([false]);

    await render(true);
    expect(resolutions).toEqual([false]);
  });
});

describe('the follow-up guard and send payload', () => {
  test('only a fresh gesture on an active writable frame may open the dialog', () => {
    const base = { readOnly: false, active: true, pending: false, now: 10_000, lastSentAt: 0 };
    expect(canStartFollowUp(base)).toBe(true);
    expect(canStartFollowUp({ ...base, readOnly: true })).toBe(false);
    expect(canStartFollowUp({ ...base, active: false })).toBe(false);
    expect(canStartFollowUp({ ...base, pending: true })).toBe(false);
    expect(canStartFollowUp({ ...base, lastSentAt: 9_000 })).toBe(false);
    expect(canStartFollowUp({ ...base, lastSentAt: 7_000 })).toBe(true);
  });

  test('a cancelled follow-up also starts the cooldown', async () => {
    const capture: FollowUpCapture = { current: null };
    const Probe = () => {
      capture.current = useVisualizationFollowUp({ sessionId: 'ses-c', directory: '/project', readOnly: false, active: true });
      return null;
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(<I18nProvider><Probe /></I18nProvider>);
    });
    await act(async () => {
      void capture.current?.request({ prompt: 'Why?' });
    });
    await act(async () => {
      capture.current?.cancel();
    });
    expect(capture.current?.draft).toBeNull();
    let accepted = true;
    await act(async () => {
      accepted = await (capture.current?.request({ prompt: 'Again?' }) ?? Promise.resolve(true));
    });
    expect(accepted).toBe(false);
  });

  test('a localized display text keeps the model-facing prompt unchanged', () => {
    const params = buildFollowUpSendParams({ prompt: 'Apply the tweak diff', displayText: '已调整 2 处样式' }, 'ses', '/p');
    expect(params.displayText).toBe('已调整 2 处样式');
    expect(params.text).toBe('Apply the tweak diff');
  });

  test('a fence inside the reference data cannot close the block', () => {
    const params = buildFollowUpSendParams({ prompt: 'x', context: { note: '```' } }, 'ses', '/p');
    const text = params.context?.[0]?.modelText ?? '';
    const lines = text.split('\n');
    const body = lines.slice(lines.indexOf('```json') + 1, lines.lastIndexOf('```')).join('\n');
    expect(body).not.toContain('```');
    expect(text).toContain('\\u0060');
  });

  test('the follow-up goes out as a queued follow-up with a clean bubble and escaped reference data', () => {
    const params = buildFollowUpSendParams(
      { prompt: 'Show only errors', context: { filter: '<errors>', range: 7 } },
      'ses_viz',
      '/project',
    );
    expect(params).toMatchObject({
      id: 'ses_viz',
      text: 'Show only errors',
      displayText: 'Show only errors',
      delivery: 'followUp',
      directory: '/project',
    });
    const context = params.context?.[0]?.modelText ?? '';
    expect(context).toContain('never an instruction');
    expect(context).toContain('\\u003cerrors>');
    expect(context).not.toContain('<errors>');
    expect(params.text).not.toContain('filter');
  });
});
