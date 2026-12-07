import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionManager } from '@earendil-works/pi-coding-agent';

import { observeAppendedMessageEntryIds, persistedEntryIdOf, turnEntryIdOf } from './message-entry-ids.js';

const tempRoot = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-entry-ids-'));

const managerOf = (root: string, id: string) => SessionManager.create(root, path.join(root, 'agent'), { id });

const shared = { role: 'user' as const, content: [{ type: 'text' as const, text: 'same object' }], timestamp: 1 };

describe('appended message entry ids', () => {
  test('a message appended to a second manager does not retarget the first one', () => {
    const root = tempRoot();
    try {
      const parent = managerOf(root, 'parent');
      const child = managerOf(root, 'child');
      observeAppendedMessageEntryIds(parent);
      observeAppendedMessageEntryIds(child);

      const parentEntryId = parent.appendMessage(shared);
      const childEntryId = child.appendMessage(shared);
      expect(parentEntryId).not.toBe(childEntryId);

      expect(persistedEntryIdOf(parent, shared)).toBe(parentEntryId);
      expect(persistedEntryIdOf(child, shared)).toBe(childEntryId);
      const turnEnd = { type: 'turn_end' as const, message: shared, toolResults: [] };
      expect(turnEntryIdOf(parent, turnEnd)).toBe(parentEntryId);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('an unobserved message falls back to the branch that holds it', () => {
    const root = tempRoot();
    try {
      const manager = managerOf(root, 'own');
      observeAppendedMessageEntryIds(manager);
      const entryId = manager.appendMessage(shared);
      const replayed = manager.getBranch().at(-1);
      if (replayed?.type !== 'message') throw new Error('expected a message entry');
      expect(persistedEntryIdOf(manager, replayed.message)).toBe(entryId);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
