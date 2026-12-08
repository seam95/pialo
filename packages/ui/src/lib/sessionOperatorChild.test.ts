import { describe, expect, test } from 'bun:test';

import { isOperatorChildSession, operatorChildParentId, permissionsAfterTakeOver } from '@/lib/sessionOperatorChild';
import type { Session } from '@/lib/pi/model';

const child = (metadata: Session['metadata']): Session => ({
  id: 'ses_child',
  projectID: 'proj_1',
  title: '',
  directory: '/repo',
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
  metadata,
});

describe('operator child sessions', () => {
  test('reads the link the server writes and nothing else', () => {
    expect(operatorChildParentId({ pialo: { kind: 'operator-child', parentID: 'ses_operator' } })).toBe('ses_operator');
    expect(isOperatorChildSession(child({ pialo: { kind: 'operator-child', parentID: 'ses_operator' } }))).toBe(true);
    expect(isOperatorChildSession(child({ pialo: { kind: 'workflow-agent', parentID: 'ses_run' } }))).toBe(false);
    expect(isOperatorChildSession(child(undefined))).toBe(false);
  });

  test('taking a session over gives the question and secret tools back and keeps every other rule', () => {
    const rules = [
      { action: 'bash', resource: '*', effect: 'ask' as const },
      { action: 'question', resource: '*', effect: 'deny' as const },
      { action: 'question', resource: 'x', effect: 'deny' as const },
      { action: 'pialo_secret', resource: '*', effect: 'deny' as const },
    ];
    expect(permissionsAfterTakeOver(rules)).toEqual([rules[0], rules[2]]);
    expect(permissionsAfterTakeOver(undefined)).toEqual([]);
  });
});
