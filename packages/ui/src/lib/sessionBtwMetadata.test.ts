import { describe, expect, test } from 'bun:test';
import type { Session } from '@/lib/pi/model';
import {
  getBtwBoundaryMessageID,
  getBtwOriginalSessionID,
  getBtwSessionID,
  getBtwSessionIDFromMetadata,
  isBtwSession,
  replaceBtwSessionLink,
  withBtwSessionLink,
  withBtwSessionMarker,
  withoutBtwSessionLink,
  wasPromotedBtwSession,
  withoutBtwSessionMarker,
} from './sessionBtwMetadata';

const sessionWith = (metadata: unknown): Session => ({ id: 's', metadata }) as unknown as Session;

describe('parent link', () => {
  test('withBtwSessionLink preserves unrelated pialo metadata', () => {
    const next = withBtwSessionLink({ pialo: { reviewSessionID: 'r-1' }, other: 1 }, 'fork-1');
    expect(next).toEqual({ pialo: { reviewSessionID: 'r-1', btwSessionID: 'fork-1' }, other: 1 });
  });

  test('getBtwSessionID reads the link and rejects blank values', () => {
    expect(getBtwSessionID(sessionWith({ pialo: { btwSessionID: 'fork-1' } }))).toBe('fork-1');
    expect(getBtwSessionID(sessionWith({ pialo: { btwSessionID: '  ' } }))).toBeNull();
    expect(getBtwSessionID(sessionWith(undefined))).toBeNull();
    expect(getBtwSessionID(null)).toBeNull();
  });

  test('withoutBtwSessionLink removes only a matching link', () => {
    const linked = { pialo: { btwSessionID: 'fork-1', reviewSessionID: 'r-1' } };
    expect(withoutBtwSessionLink(linked, 'fork-2')).toBe(linked);
    expect(withoutBtwSessionLink(linked, 'fork-1')).toEqual({ pialo: { reviewSessionID: 'r-1' } });
  });

  test('withoutBtwSessionLink drops an emptied pialo object', () => {
    expect(withoutBtwSessionLink({ pialo: { btwSessionID: 'fork-1' } }, 'fork-1')).toEqual({});
  });

  test('getBtwSessionIDFromMetadata reads a non-empty link directly from metadata', () => {
    expect(getBtwSessionIDFromMetadata({ pialo: { btwSessionID: 'fork-1' } })).toBe('fork-1');
    expect(getBtwSessionIDFromMetadata({ pialo: { btwSessionID: '   ' } })).toBeNull();
    expect(getBtwSessionIDFromMetadata({})).toBeNull();
  });

  test('replaceBtwSessionLink swaps or removes only when the expected link matches', () => {
    const linked = { pialo: { btwSessionID: 'fork-2', reviewSessionID: 'r-1' } };
    expect(replaceBtwSessionLink(linked, 'fork-other', 'fork-1')).toBe(linked);
    expect(replaceBtwSessionLink(linked, 'fork-2', 'fork-1')).toEqual({
      pialo: { btwSessionID: 'fork-1', reviewSessionID: 'r-1' },
    });
    expect(replaceBtwSessionLink(linked, 'fork-2', null)).toEqual({
      pialo: { reviewSessionID: 'r-1' },
    });
  });
});

describe('fork marker', () => {
  test('withBtwSessionMarker replaces inherited pialo metadata', () => {
    const inherited = { pialo: { btwSessionID: 'stale', reviewSessionID: 'r-1' }, other: 1 };
    expect(withBtwSessionMarker(inherited, 'parent-1', 'msg-9')).toEqual({
      pialo: { kind: 'btw', originalSessionID: 'parent-1', btwBoundaryMessageID: 'msg-9' },
      other: 1,
    });
  });

  test('withBtwSessionMarker omits a null boundary (empty parent)', () => {
    expect(withBtwSessionMarker({}, 'parent-1', null)).toEqual({
      pialo: { kind: 'btw', originalSessionID: 'parent-1' },
    });
  });

  test('marker readers only apply to btw-kind sessions', () => {
    const fork = sessionWith({ pialo: { kind: 'btw', originalSessionID: 'parent-1', btwBoundaryMessageID: 'msg-9' } });
    expect(isBtwSession(fork)).toBe(true);
    expect(getBtwOriginalSessionID(fork)).toBe('parent-1');
    expect(getBtwBoundaryMessageID(fork)).toBe('msg-9');

    const review = sessionWith({ pialo: { kind: 'review', originalSessionID: 'parent-1', btwBoundaryMessageID: 'msg-9' } });
    expect(isBtwSession(review)).toBe(false);
    expect(getBtwOriginalSessionID(review)).toBeNull();
    expect(getBtwBoundaryMessageID(review)).toBeNull();
  });

  test('withoutBtwSessionMarker strips the marker, keeps the origin and other keys, and records the promotion', () => {
    const marked = { pialo: { kind: 'btw', originalSessionID: 'parent-1', btwBoundaryMessageID: 'msg-9', btwSessionID: 'nested' } };
    expect(withoutBtwSessionMarker(marked)).toEqual({ pialo: { btwSessionID: 'nested', btwPromoted: true, originalSessionID: 'parent-1' } });
    expect(withoutBtwSessionMarker({ pialo: { kind: 'btw', originalSessionID: 'parent-1' } })).toEqual({ pialo: { btwPromoted: true, originalSessionID: 'parent-1' } });
    const plain = { pialo: { kind: 'review' } };
    expect(withoutBtwSessionMarker(plain)).toBe(plain);
  });

  test('wasPromotedBtwSession only reports a session that went through promotion', () => {
    expect(wasPromotedBtwSession(sessionWith({ pialo: { btwPromoted: true } }))).toBe(true);
    // Still a live btw fork: the boundary applies, the notice must not.
    expect(wasPromotedBtwSession(sessionWith({ pialo: { kind: 'btw', originalSessionID: 'p-1' } }))).toBe(false);
    expect(wasPromotedBtwSession(sessionWith({ pialo: {} }))).toBe(false);
    expect(wasPromotedBtwSession(sessionWith(undefined))).toBe(false);
    expect(wasPromotedBtwSession(null)).toBe(false);
  });
});
