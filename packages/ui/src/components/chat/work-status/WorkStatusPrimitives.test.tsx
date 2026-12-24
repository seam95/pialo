import { expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Window } from 'happy-dom';

import { useUIStore } from '@/stores/useUIStore';
import { WorkStatusCollapsibleSection, WorkStatusPanelCard, WorkStatusSection } from './WorkStatusPrimitives.tsx';

test('saved expansion overrides a section default, keeps chevrons visible, and aligns inline actions', async () => {
  const dom = new Window({ url: 'http://status.test' });
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    Event: dom.Event,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const previous = useUIStore.getState().workStatusExpandedSections;

  try {
    await act(async () => useUIStore.setState({ workStatusExpandedSections: { tasks: false } }));
    await act(async () => root.render(
      <WorkStatusPanelCard settleKey="ses-1">
        <WorkStatusSection
          sectionId="session"
          title="Session"
          icon="chat-4"
          action={<button type="button">Open context</button>}
        >
          <span>Session body</span>
        </WorkStatusSection>
        <WorkStatusCollapsibleSection
          id="tasks"
          title="Tasks"
          icon="list-check-2"
          defaultExpanded
          actionLayout="inline"
          summary={6}
          action={<button type="button">Open panel</button>}
        >
          <span>Frame body</span>
        </WorkStatusCollapsibleSection>
        <WorkStatusCollapsibleSection
          id="telemetry"
          title="Below"
          defaultExpanded={false}
          actionLayout="below"
          action={<button type="button">Guest action</button>}
        >
          <span>Below body</span>
        </WorkStatusCollapsibleSection>
      </WorkStatusPanelCard>,
    ));

    const card = container.querySelector<HTMLElement>('.tr-work-status-card');
    expect(card).not.toBeNull();
    expect(card?.className).toContain('tr-tile');

    const headings = container.querySelectorAll<HTMLElement>('[data-work-status-heading]');
    expect(headings[0]?.className).toContain('ps-1.5');
    expect(headings[0]?.className).not.toContain('px-1.5');
    const sessionGroup = headings[0]?.firstElementChild;
    expect(sessionGroup?.className).toContain('gap-2');
    expect(sessionGroup?.className).toContain('pe-0.5');
    const sessionIcon = sessionGroup?.querySelector('svg');
    expect(sessionIcon?.querySelector('use')?.getAttribute('href') ?? '').toContain('chat-4');

    const sessionSection = container.querySelector<HTMLElement>('[data-work-status-section="session"]');
    expect(sessionSection?.dataset.workStatusCategory).toBe('context');
    expect(sessionSection?.className).not.toContain('tr-tile');

    const tasksSection = container.querySelector<HTMLElement>('[data-work-status-section="tasks"]');
    expect(tasksSection?.dataset.workStatusCategory).toBe('execution');
    expect(tasksSection?.className).not.toContain('tr-tile');
    const telemetrySection = container.querySelector<HTMLElement>('[data-work-status-section="telemetry"]');
    expect(telemetrySection?.dataset.workStatusCategory).toBe('info');
    const toggle = tasksSection?.querySelector<HTMLButtonElement>('button[aria-expanded]');
    if (!toggle) throw new Error('Section toggle did not render');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.className).toContain('gap-2');
    expect(toggle.className).toContain('pe-0.5');
    const [tasksIconLayer, tasksChevron] = toggle.querySelectorAll<HTMLElement>(':scope > span > span, :scope > span > svg');
    expect(tasksIconLayer?.className).toContain('group-hover/section:opacity-0');
    expect(tasksIconLayer?.querySelector('use')?.getAttribute('href') ?? '').toContain('list-check-2');
    expect(tasksChevron?.getAttribute('class') ?? '').toContain('opacity-0');
    expect(tasksChevron?.getAttribute('class') ?? '').toContain('group-hover/section:opacity-100');
    expect(tasksChevron?.getAttribute('class') ?? '').not.toContain('rtl:-scale-x-100');
    expect(tasksChevron?.querySelector('use')?.getAttribute('href') ?? '').toContain('arrow-right-s');

    const telemetryToggle = telemetrySection?.querySelector<HTMLButtonElement>('button[aria-expanded]');
    if (!telemetryToggle) throw new Error('Telemetry toggle did not render');
    const telemetryChevron = telemetryToggle.querySelector('svg');
    expect(telemetryChevron?.getAttribute('class') ?? '').not.toContain('opacity-0');
    expect(telemetryChevron?.querySelector('use')?.getAttribute('href') ?? '').toContain('arrow-right-s');

    expect(container.textContent).toContain('Guest action');
    expect(container.textContent).not.toContain('Frame body');

    await act(async () => toggle.click());
    expect(tasksSection?.textContent).toContain('Frame body');
    const [expandedIconLayer, expandedChevron] = toggle.querySelectorAll<HTMLElement>(':scope > span > span, :scope > span > svg');
    expect(expandedIconLayer?.className).toContain('group-hover/section:opacity-0');
    expect(expandedChevron?.getAttribute('class') ?? '').toContain('opacity-0');
    expect(expandedChevron?.getAttribute('class') ?? '').toContain('group-hover/section:opacity-100');
    expect(expandedChevron?.querySelector('use')?.getAttribute('href') ?? '').toContain('arrow-down-s');

    await act(async () => telemetryToggle.click());
    const expandedTelemetryChevron = telemetryToggle.querySelector('svg');
    expect(expandedTelemetryChevron?.getAttribute('class') ?? '').not.toContain('opacity-0');
    expect(expandedTelemetryChevron?.querySelector('use')?.getAttribute('href') ?? '').toContain('arrow-down-s');
  } finally {
    await act(async () => useUIStore.setState({ workStatusExpandedSections: previous }));
    await act(async () => root.unmount());
    await dom.happyDOM.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
