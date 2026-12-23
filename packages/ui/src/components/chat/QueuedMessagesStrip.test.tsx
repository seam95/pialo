import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { ThemeSystemContext, type ThemeContextValue } from '@/contexts/theme-system-context';
import { I18nProvider } from '@/lib/i18n';
import { getDefaultTheme } from '@/lib/theme/themes';
import { getMessageQueueKey, useMessageQueueStore, type MessageQueueTarget, type QueuedMessage } from '@/stores/messageQueueStore';
import { useUIStore } from '@/stores/useUIStore';
import { QueuedMessagesStrip } from './QueuedMessagesStrip';

const target: MessageQueueTarget = { runtimeKey: 'local', directory: '/repo', sessionId: 'ses_root' };

const queued = (id: string, content: string): QueuedMessage => ({ id, content, text: content, createdAt: 1 });

const theme = getDefaultTheme(false);
// Agent badges take their color from the theme.
const themeContext: ThemeContextValue = {
  currentTheme: theme, availableThemes: [theme], customThemeIds: [], setTheme: () => {}, customThemesLoading: false,
  reloadCustomThemes: async () => {}, importTheme: async () => theme, deleteImportedTheme: async () => {},
  isSystemPreference: false, setSystemPreference: () => {}, themeMode: 'light', setThemeMode: () => {},
  lightThemeId: theme.metadata.id, darkThemeId: theme.metadata.id, activeLightThemeId: theme.metadata.id, activeDarkThemeId: theme.metadata.id, setLightThemePreference: () => {}, setDarkThemePreference: () => {},
};

const setQueue = (...messages: QueuedMessage[]) => act(async () => {
  useMessageQueueStore.setState({ queuedMessages: messages.length ? { [getMessageQueueKey(target)]: messages } : {} });
});

describe('QueuedMessagesStrip', () => {
  let windowInstance: Window;
  let host: HTMLDivElement;
  let root: Root;
  let sent: string[];
  let deferred: string[];

  const renderStrip = () => act(async () => {
    root.render(
      <I18nProvider><ThemeSystemContext.Provider value={themeContext}>
        <QueuedMessagesStrip
          target={target}
          onEditMessage={() => {}}
          onDeferMessage={(id) => { deferred.push(id); }}
          onSendMessage={(id) => { sent.push(id); }}
        />
      </ThemeSystemContext.Provider></I18nProvider>,
    );
  });

  beforeEach(async () => {
    windowInstance = new Window({ url: 'http://localhost' });
    Object.assign(globalThis, {
      window: windowInstance,
      document: windowInstance.document,
      // The UI store persists the expanded preference.
      localStorage: windowInstance.localStorage,
      HTMLElement: windowInstance.HTMLElement,
      Element: windowInstance.Element,
      Node: windowInstance.Node,
      requestAnimationFrame: windowInstance.requestAnimationFrame.bind(windowInstance),
      cancelAnimationFrame: windowInstance.cancelAnimationFrame.bind(windowInstance),
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    sent = [];
    deferred = [];
    useMessageQueueStore.setState({ queuedMessages: {} });
    useUIStore.setState({ messageQueueExpanded: false });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await renderStrip();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    await windowInstance.happyDOM.close();
    useMessageQueueStore.setState({ queuedMessages: {} });
  });

  const buttons = () => [...host.querySelectorAll('button')];
  const button = (label: string) => buttons().find((item) => item.textContent === label || item.getAttribute('aria-label') === label);

  test('renders nothing while the queue is empty', () => {
    expect(host.innerHTML).toBe('');
  });

  test('one message is its own row with its actions and no header', async () => {
    await setQueue(queued('q1', 'Also pull main'));
    expect(host.textContent).toContain('Also pull main');
    expect(host.querySelector('[aria-expanded]')).toBeNull();
    expect(button('Drag to reorder')).toBeUndefined();
    await act(async () => button('send')?.click());
    expect(sent).toEqual(['q1']);
    expect(button('Remove from queue')).toBeDefined();
  });

  test('several messages collapse into a count that expands into a reorderable list', async () => {
    await setQueue(queued('q1', 'First'), queued('q2', 'Second'));
    expect(host.textContent).toContain('Queued messages 2');
    expect(host.textContent).not.toContain('First');

    const header = host.querySelector<HTMLButtonElement>('[aria-expanded]');
    expect(header?.getAttribute('aria-expanded')).toBe('false');
    await act(async () => header?.click());
    expect(header?.getAttribute('aria-expanded')).toBe('true');
    expect(useUIStore.getState().messageQueueExpanded).toBe(true);
    expect(host.textContent).toContain('First');
    expect(host.textContent).toContain('Second');
    expect(buttons().filter((item) => item.getAttribute('aria-label') === 'Drag to reorder')).toHaveLength(2);
  });

  test('steering rows show a badge and replace Send with After reply', async () => {
    await setQueue({ id: 'steer-1', content: 'Change direction', text: 'Change direction', lane: 'steering', submitted: true, createdAt: 1 });
    expect(host.textContent).toContain('Steering');
    expect(host.textContent).toContain('Change direction');
    expect(button('send')).toBeUndefined();
    expect(button('edit')).toBeDefined();
    expect(button('Remove from queue')).toBeDefined();
    await act(async () => button('After reply')?.click());
    expect(deferred).toEqual(['steer-1']);
  });

  test('queued attachment with a companion saved-copy note counts as one attachment and keeps both entries', async () => {
    const attachment = (id: string, mimeType: string) => ({
      id,
      file: new File(['x'], 'beeps.wav', { type: mimeType }),
      dataUrl: `data:${mimeType};base64,eA==`,
      mimeType,
      filename: 'beeps.wav',
      size: 1,
      source: 'local' as const,
    });
    const message: QueuedMessage = {
      ...queued('q1', 'Listen'),
      attachments: [attachment('a1', 'audio/wav'), attachment('a1-saved-copy', 'text/plain')],
    };
    await setQueue(message);
    expect(host.textContent).toContain('+1 file(s)');
    expect(host.textContent).not.toContain('+2');
    expect(useMessageQueueStore.getState().queuedMessages[getMessageQueueKey(target)]?.[0]?.attachments?.map((file) => file.id))
      .toEqual(['a1', 'a1-saved-copy']);
  });
});
