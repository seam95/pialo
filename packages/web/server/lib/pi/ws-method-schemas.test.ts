import { describe, expect, test } from 'vitest';

import { schemas } from './ws-method-schemas.js';

describe('queue removal parameters', () => {
  test('visible queue removal stays valid without accepting the removed submitted selector', () => {
    const removal = { sessionId: 'session-1', kind: 'steering', index: 0, queueRevision: 1, expectedText: 'visible' };
    expect(schemas.sessionRemoveQueued.safeParse(removal).success).toBe(true);
    expect(schemas.sessionRemoveQueued.safeParse({ ...removal, submitted: true }).success).toBe(false);
  });
});
