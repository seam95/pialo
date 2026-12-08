import { describe, expect, test } from 'vitest';

import {
  BRIEF_MAX_CHARS,
  BRIEF_WARN_CHARS,
  STRAND_MAX_CHARS,
  STRANDS_MARKER,
  applyBriefUpdate,
  parseBriefDocument,
} from './brief-document.js';

describe('lead brief document', () => {
  test('parses free part and strands, preserves hand-written headings into free part, enforces 600-char strand and 12000-char total limits atomically, and warns at 9000 chars', () => {
    const raw = [
      '# Mission',
      'Ship the parser refactor.',
      '',
      STRANDS_MARKER,
      '',
      '### fix-login',
      'Reproduce the 401 loop, patch the refresh flow.',
      '',
      '### slow-tests',
      'Split the suite into tiers.',
      '',
      '## Hand written notes',
      'Keep these out of the strand machine.',
      '',
      '### Bad Id Here',
      'This is prose, not a strand.',
    ].join('\n');
    const parsed = parseBriefDocument(raw);
    expect(parsed.strands).toEqual([
      { id: 'fix-login', text: 'Reproduce the 401 loop, patch the refresh flow.' },
      { id: 'slow-tests', text: 'Split the suite into tiers.' },
    ]);
    expect(parsed.freePart).toContain('# Mission');
    expect(parsed.freePart).toContain('## Hand written notes');
    expect(parsed.freePart).toContain('This is prose, not a strand.');
    expect(parsed.freePart).not.toContain('### fix-login');

    const tooLongStrand = 'x'.repeat(STRAND_MAX_CHARS + 1);
    const strandReject = applyBriefUpdate({ current: raw, strands: [{ id: 'fat-strand', text: tooLongStrand }] });
    expect(strandReject.ok).toBe(false);
    if (!strandReject.ok) expect(strandReject.error).toContain('600');

    const headingStrand = applyBriefUpdate({ current: raw, strands: [{ id: 'heading-strand', text: 'line\n#### not a strand' }] });
    expect(headingStrand.ok).toBe(true);
    if (headingStrand.ok) {
      const reparsed = parseBriefDocument(headingStrand.document);
      expect(reparsed.strands.find((strand) => strand.id === 'heading-strand')?.text).toBe('line');
      expect(reparsed.freePart).toContain('#### not a strand');
    }

    const fatFree = `# Fat\n${'y'.repeat(BRIEF_MAX_CHARS)}`;
    const fatDoc = [fatFree, STRANDS_MARKER, '### fix-login', 'body'].join('\n');
    expect(fatDoc.length).toBeGreaterThan(BRIEF_MAX_CHARS);
    const totalReject = applyBriefUpdate({ current: fatDoc });
    expect(totalReject.ok).toBe(false);
    if (!totalReject.ok) expect(totalReject.error).toContain('12,000');

    const warnFree = `# Warn\n${'z'.repeat(BRIEF_WARN_CHARS)}`;
    const warnDoc = [warnFree, STRANDS_MARKER, '### fix-login', 'body'].join('\n');
    expect(warnDoc.length).toBeGreaterThanOrEqual(BRIEF_WARN_CHARS);
    expect(warnDoc.length).toBeLessThan(BRIEF_MAX_CHARS);
    const warnResult = applyBriefUpdate({ current: warnDoc });
    expect(warnResult.ok).toBe(true);
    if (warnResult.ok) expect(warnResult.warn).toBe(true);

    const calmResult = applyBriefUpdate({ current: raw });
    expect(calmResult.ok).toBe(true);
    if (calmResult.ok) expect(calmResult.warn).toBe(false);

    const closed = applyBriefUpdate({ current: raw, strands: [{ id: 'slow-tests', close: true }] });
    expect(closed.ok).toBe(true);
    if (closed.ok) {
      expect(closed.document).not.toContain('### slow-tests');
      expect(closed.document).toContain('### fix-login');
      const reopened = applyBriefUpdate({ current: closed.document, strands: [{ id: 'slow-tests', text: 'Back on the board.' }] });
      expect(reopened.ok).toBe(true);
      if (reopened.ok) {
        const reparsed = parseBriefDocument(reopened.document);
        expect(reparsed.strands.some((strand) => strand.id === 'slow-tests')).toBe(true);
        expect(closed.strands).toEqual(['fix-login']);
      }
    }
  });

  test('rejects edit when find matches 0 or 2+ times without writing partial changes', () => {
    const raw = ['# Goal', 'alpha beta alpha', '', STRANDS_MARKER, '', '### fix-login', 'alpha'].join('\n');

    const missing = applyBriefUpdate({ current: raw, edits: [{ find: 'gamma', replace: 'delta' }] });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toContain('gamma');

    const duplicated = applyBriefUpdate({ current: raw, edits: [{ find: 'alpha', replace: 'delta' }] });
    expect(duplicated.ok).toBe(false);
    if (!duplicated.ok) expect(duplicated.error).toContain('alpha');

    const unique = applyBriefUpdate({ current: raw, edits: [{ find: 'beta', replace: 'omega' }] });
    expect(unique.ok).toBe(true);
    if (unique.ok) {
      expect(unique.document).toContain('alpha omega alpha');
      expect(unique.document).toContain('### fix-login');
    }
    const atomic = applyBriefUpdate({ current: raw, edits: [
      { find: 'beta', replace: 'omega' },
      { find: 'missing-text', replace: 'x' },
    ] });
    expect(atomic.ok).toBe(false);
  });
});
