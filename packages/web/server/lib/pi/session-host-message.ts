import type { WireJson } from '@pialo/contracts';

import { PiHostError } from './errors.js';
import type { PiSessionEntry } from './session-lifecycle.js';

export interface HostCustomMessage {
  customType: string;
  content: string;
  display: boolean;
  details?: WireJson;
}

export interface HostMessageDelivery extends HostCustomMessage {
  wakeIfIdle?: boolean;
  persistWhenIdle?: boolean;
  deliverAs?: 'followUp' | 'steer' | undefined;
}

export async function deliverHostMessage(
  entry: PiSessionEntry,
  sessionId: string,
  message: HostMessageDelivery,
): Promise<void> {
  while (entry.delegationTransition) await entry.delegationTransition.ready;
  if (entry.disposed) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
  const custom: HostCustomMessage = {
    customType: message.customType,
    content: message.content,
    display: message.display,
  };
  if (message.details !== undefined) custom.details = message.details;
  const streaming = entry.session.isStreaming;
  const wake = !streaming && message.wakeIfIdle === true;
  if (!streaming && !wake && message.persistWhenIdle === true) {
    await entry.session.sendCustomMessage(custom, { triggerTurn: false });
    return;
  }
  if (!wake) {
    await entry.session.sendCustomMessage(custom, {
      deliverAs: streaming ? (message.deliverAs === 'steer' ? 'steer' : 'followUp') : 'nextTurn',
      triggerTurn: false,
    });
    return;
  }
  entry.activeTurnOrigin = 'agent';
  const run = entry.session.sendCustomMessage(custom, {
    deliverAs: 'followUp',
    triggerTurn: true,
  });
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const unsubscribe = entry.session.subscribe((event) => {
      if (event.type === 'agent_start') finish(resolve);
    });
    function finish(callback: () => void) {
      if (settled) return;
      settled = true;
      unsubscribe();
      callback();
    }
    void run.then(
      () => finish(resolve),
      (error: Error) => {
        if (settled) {
          console.warn(`[pi] host wake turn failed for ${sessionId}`, error);
          return;
        }
        finish(() => reject(error));
      },
    );
  });
}
