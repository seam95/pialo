import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import type { Session } from '@/lib/pi/model';
import { I18nProvider } from '@/lib/i18n';
import { PauseClock } from '@/components/ui/pause-clock';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useSessionActivityTimingStore } from '@/sync/session-activity-timing';
import { SessionRelativeTime } from './SessionRelativeTime';
import { SessionActivityDuration } from './SessionActivityDuration';
import { renderSessionRowTimeSlot, type SessionRowTimeSlotInput } from './sessionRowTimeSlot';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let root: Root | null = null;
let host: HTMLElement;
let testWindow: Window | null = null;
const originals = new Map<string, PropertyDescriptor | undefined>();

const render = (element: React.ReactElement) => act(async () => root?.render(<I18nProvider>{element}</I18nProvider>));

const makeSession = (id: string, durationMs?: number): Session => {
  const base: Session = {
    id,
    projectID: 'project',
    directory: '/repo',
    title: 'Session',
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: durationMs === undefined ? { created: 1_000, updated: 2_000 } : { created: 1_000, updated: 2_000, idle: 2_000 },
  };
  if (durationMs !== undefined) {
    base.metadata = {
      pialo: {
        turn: {
          endedAt: 2_000,
          durationMs,
        },
      },
    };
  }
  return base;
};

const SlotProbe: React.FC<SessionRowTimeSlotInput> = (props) => (
  <div data-slot-host>{renderSessionRowTimeSlot(props)}</div>
);

beforeEach(() => {
  testWindow = new Window({ url: 'http://localhost' });
  const globals = { window: testWindow, document: testWindow.document, navigator: testWindow.navigator, IS_REACT_ACT_ENVIRONMENT: true };
  for (const [name, value] of Object.entries(globals)) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  jest.useFakeTimers();
  host = document.createElement('div');
  root = createRoot(host);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  useGlobalSessionsStore.setState({ entityById: new Map() });
  useSessionActivityTimingStore.setState({ startedAt: new Map(), settledMs: new Map() });
  jest.useRealTimers();
  void testWindow?.close();
  testWindow = null;
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  originals.clear();
});

describe('SessionRelativeTime', () => {
  test('renders localized compact units with auto direction and updates when the minute turns', async () => {
    const updatedAt = Date.now() - 55 * MINUTE;
    await render(<SessionRelativeTime timestamp={updatedAt} className="typography-micro" />);

    const span = host.querySelector('span');
    expect(span?.textContent).toBe('55m');
    expect(span?.getAttribute('dir')).toBe('auto');
    expect(span?.getAttribute('title')).toBeNull();

    const untilNextMinute = 60_000 - (Date.now() % 60_000);
    await act(async () => {
      jest.advanceTimersByTime(untilNextMinute + 61_000);
    });
    expect(host.querySelector('span')?.textContent).toBe('56m');
  });

  test('renders nothing when timestamp is invalid', async () => {
    await render(<SessionRelativeTime timestamp={0} />);
    expect(host.textContent).toBe('');
  });

  test('pauses updates under PauseClock and refreshes immediately when visible again', async () => {
    const updatedAt = Date.now() - 55 * MINUTE;
    await render(
      <PauseClock paused>
        <SessionRelativeTime timestamp={updatedAt} />
      </PauseClock>,
    );
    expect(host.querySelector('span')?.textContent).toBe('55m');

    await act(async () => {
      jest.advanceTimersByTime(5 * MINUTE);
    });
    expect(host.querySelector('span')?.textContent).toBe('55m');

    await render(
      <PauseClock paused={false}>
        <SessionRelativeTime timestamp={updatedAt} />
      </PauseClock>,
    );
    expect(host.querySelector('span')?.textContent).toBe('1h');
  });
});

describe('renderSessionRowTimeSlot', () => {
  test('enforces waiting > live/unread duration > relative time and honors the toggle', async () => {
    const fiveDaysAgo = Date.now() - 5 * DAY;
    useGlobalSessionsStore.setState({ entityById: new Map([['s-unread', makeSession('s-unread', 38_000)]]) });

    await render(
      <SlotProbe
        waitingOnUser
        running={false}
        durationSessionId="s-unread"
        showActivityDuration
        showSessionTime
        timestamp={fiveDaysAgo}
      />,
    );
    expect(host.textContent).toBe('');

    await render(
      <SlotProbe
        waitingOnUser={false}
        running={false}
        durationSessionId="s-unread"
        showActivityDuration
        showSessionTime
        timestamp={fiveDaysAgo}
      />,
    );
    expect(host.textContent).toBe('38s');

    await render(
      <SlotProbe
        waitingOnUser={false}
        running={false}
        durationSessionId="s-unread"
        showActivityDuration={false}
        showSessionTime
        timestamp={fiveDaysAgo}
      />,
    );
    expect(host.textContent).toBe('5d');

    await render(
      <SlotProbe
        waitingOnUser={false}
        running
        durationSessionId="s-running"
        showActivityDuration={false}
        showSessionTime
        timestamp={fiveDaysAgo}
      />,
    );
    expect(host.textContent).toBe('');

    await render(
      <SlotProbe
        waitingOnUser={false}
        running={false}
        busy
        durationSessionId={null}
        showActivityDuration={false}
        showSessionTime
        timestamp={fiveDaysAgo}
      />,
    );
    expect(host.textContent).toBe('');

    await render(
      <SlotProbe
        waitingOnUser={false}
        running={false}
        durationSessionId="s-unread"
        showActivityDuration={false}
        showSessionTime={false}
        timestamp={fiveDaysAgo}
      />,
    );
    expect(host.textContent).toBe('');
  });

  test('renders running duration in muted foreground and unread settled duration in success color', async () => {
    useGlobalSessionsStore.setState({ entityById: new Map([['s-unread', makeSession('s-unread', 38_000)]]) });
    useSessionActivityTimingStore.setState({ startedAt: new Map([['s-running', Date.now() - 12_000]]) });

    await render(<SessionActivityDuration sessionId="s-running" running />);
    const runningSpan = host.querySelector('span');
    expect(runningSpan?.className).toContain('text-muted-foreground');
    expect(runningSpan?.className).not.toContain('status-info');

    await render(<SessionActivityDuration sessionId="s-unread" running={false} />);
    const settledSpan = host.querySelector('span');
    expect(settledSpan?.className).toContain('text-[var(--status-success)]');
  });
});
