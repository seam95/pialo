import { describe, expect, test } from 'bun:test';

import { getLeadDigest, isActiveLeadSession, leadMetadataOf } from './sessionLead';
import type { Metadata, Session } from '@/lib/pi/model';

interface TestLead {
  active: boolean;
  at: number;
  digest?: {
    updatedAt: number;
    needsYou: Array<{ question: string; options: string[]; recommended?: string }>;
    now: string[];
    news: string[];
    suggestions: string[];
  };
}

// SAFETY: the tests build metadata records exactly as the metadata store persists them.
const meta = (lead: TestLead): Metadata => JSON.parse(JSON.stringify({ pialo: { lead } })) as Metadata;

describe('sessionLead', () => {
  test('isActiveLeadSession excludes active false and sessions with a parent', () => {
    expect(isActiveLeadSession({ metadata: meta({ active: true, at: 1 }) })).toBe(true);
    expect(isActiveLeadSession({ metadata: meta({ active: false, at: 1 }) })).toBe(false);
    expect(isActiveLeadSession({ metadata: undefined })).toBe(false);
    expect(isActiveLeadSession(undefined)).toBe(false);
    // SAFETY: only the two fields isActiveLeadSession reads are on this fixture.
    // SAFETY: the cast narrows only the fixture's partial Session surface.
    const nested = JSON.parse(JSON.stringify({ metadata: meta({ active: true, at: 1 }), parentID: 'ses_parent' })) as Session;
    expect(isActiveLeadSession(nested)).toBe(false);
  });

  test('getLeadDigest tolerates malformed digests and returns null when absent', () => {
    expect(getLeadDigest(meta({ active: true, at: 1 }))).toBeNull();
    expect(getLeadDigest(meta({ active: true, at: 1, digest: { updatedAt: 5, needsYou: [], now: [], news: [], suggestions: [] } }))?.updatedAt).toBe(5);
    // SAFETY: JSON.parse lets the malformed digest through to exercise the zod rejection path.
    const malformed = JSON.parse(JSON.stringify({ pialo: { lead: { active: true, at: 1, digest: { updatedAt: 'x' } } } })) as Metadata;
    expect(getLeadDigest(malformed)).toBeNull();
    expect(leadMetadataOf(meta({ active: true, at: 3 }))?.at).toBe(3);
    expect(leadMetadataOf(undefined)).toBeNull();
  });

  test('parses structured tasks and approvedModels while keeping legacy digests valid', () => {
    const rich = JSON.parse(JSON.stringify({
      pialo: {
        lead: {
          active: true,
          at: 10,
          approvedModels: ['anthropic/claude-sonnet-4'],
          digest: {
            updatedAt: 20,
            needsYou: [],
            now: [],
            news: [],
            suggestions: [],
            tasks: [{
              title: 'Wire batching',
              status: 'blocked',
              dependsOn: ['Schema'],
              elapsedMs: 120_000,
              evidence: ['dispatch tests 8/8'],
              sessionId: 'child-9',
            }],
          },
        },
      },
    })) satisfies Metadata;
    expect(leadMetadataOf(rich)?.approvedModels).toEqual(['anthropic/claude-sonnet-4']);
    expect(getLeadDigest(rich)?.tasks).toEqual([{
      title: 'Wire batching',
      status: 'blocked',
      dependsOn: ['Schema'],
      elapsedMs: 120_000,
      evidence: ['dispatch tests 8/8'],
      sessionId: 'child-9',
    }]);
  });
});
