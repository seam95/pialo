import { describe, expect, test } from 'bun:test';
import { describeUiBlockAnswer, describeUiBlockReplyAnswer, pageAnswerNamesButton, pageAnswerSummary, readUiBlockAnswerMarker, stableReplyInputId, uiBlockAnswerData, uiBlockKey } from './answer';

describe('describeUiBlockAnswer', () => {
  const fields = [
    { name: 'database', label: 'Which database do you use?' },
    { name: 'tags', label: 'Tags' },
    { name: 'notes', label: 'Notes' },
  ];

  test('reads as what the user said: the button, then each filled field', () => {
    expect(describeUiBlockAnswer(fields, { button: 'Send', values: { database: 'PostgreSQL', tags: ['a', 'b'], notes: '  ' } }, 'Note'))
      .toBe('Send\nWhich database do you use? PostgreSQL\nTags: a, b');
  });

  test('the Send button the form adds itself stays out of the summary', () => {
    expect(describeUiBlockAnswer(fields, { button: 'Send', values: { database: 'PostgreSQL' }, note: 'soon' }, 'Note', false))
      .toBe('Which database do you use? PostgreSQL\nNote: soon');
  });

  test('a button value names what the pressed button is about', () => {
    expect(describeUiBlockAnswer(fields, { button: 'Take it', value: '#5931', values: {} }, 'Note')).toBe('Take it · #5931');
  });

  test('the user\'s note comes last under its label', () => {
    expect(describeUiBlockAnswer(fields, { button: 'Minimal fix', values: {}, note: 'add a regression test' }, 'Note'))
      .toBe('Minimal fix\nNote: add a regression test');
  });

  test('a page with several decisions names each choice by its card, then the fields and the note', () => {
    expect(describeUiBlockAnswer([], {
      picks: [{ button: 'Both', value: 'Where to fix' }, { button: 'No', value: 'Show cache time' }],
      values: {},
      skipped: [],
      note: 'soon',
    }, 'Note')).toBe('Where to fix: Both\nShow cache time: No\nNote: soon');
  });

  test('a page summary fits the server limit', () => {
    expect(pageAnswerSummary('x'.repeat(800))).toHaveLength(500);
  });
});

describe('pageAnswerNamesButton', () => {
  test('a page with one decision names its button only when it has no fields; the Send button under fields stays out', () => {
    expect(pageAnswerNamesButton(1, 2)).toBe(false);
    expect(pageAnswerNamesButton(0, 2)).toBe(false);
    expect(pageAnswerNamesButton(0, 0)).toBe(false);
    expect(pageAnswerNamesButton(1, 0)).toBe(true);
  });
});

describe('uiBlockAnswerData', () => {
  test('a page with several decisions answers in picks and names the cards left without a choice', () => {
    const parsed = uiBlockAnswerData.safeParse({
      picks: [{ button: 'Both', value: 'Where to fix' }],
      values: {},
      skipped: ['Show cache time'],
    });
    expect(parsed.success).toBe(true);
  });

  test('a page with one decision keeps answering with its button and value', () => {
    expect(uiBlockAnswerData.safeParse({ button: 'Take it', value: '#5931', values: {} }).success).toBe(true);
    expect(uiBlockAnswerData.safeParse({ value: '#5931', values: {} }).success).toBe(false);
    expect(uiBlockAnswerData.safeParse({ button: 'Take it', values: {} }).success).toBe(true);
  });
});

describe('describeUiBlockReplyAnswer', () => {
  test('lists one choice per decision, the fields, and what was left without a choice', () => {
    const text = describeUiBlockReplyAnswer([{ name: 'note', label: 'Note' }], {
      picks: [{ button: 'Take it', value: '#12' }, { button: 'Later', value: '#15' }],
      values: { note: 'by Friday' },
      skipped: ['#18', ''],
    });
    expect(text).toBe([
      'The user answered the UI block in your previous reply:',
      '- #12: Take it',
      '- #15: Later',
      '- Note: by Friday',
      'They sent it without a choice for: #18, the buttons that name no item.',
    ].join('\n'));
  });
});

test('a note goes under its decision, and a note alone answers one', () => {
  const text = describeUiBlockReplyAnswer([], {
    picks: [{ button: 'Take it', value: '#12', note: 'after the release' }, { value: '#15', note: 'ask Yulia first' }],
    values: {},
    skipped: [],
  });
  expect(text).toBe([
    'The user answered the UI block in your previous reply:',
    '- #12: Take it',
    '  Their note: after the release',
    '- #15: no option chosen',
    '  Their note: ask Yulia first',
  ].join('\n'));
});

describe('uiBlockKey', () => {
  test('is stable for a source and differs between sources', () => {
    expect(uiBlockKey('root = Stack([])')).toBe(uiBlockKey('root = Stack([])'));
    expect(uiBlockKey('root = Stack([])')).not.toBe(uiBlockKey('root = Stack([x])'));
  });
});

describe('stableReplyInputId', () => {
  const tabStorage = () => {
    const items = new Map<string, string>();
    return {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => { items.set(key, value); },
    };
  };

  test('a retry after a reload sends the input ID OpenCode may already have admitted', () => {
    const storage = tabStorage();
    let next = 0;
    const create = () => `msg_${++next}`;
    const first = stableReplyInputId('block', storage, new Map(), create);
    const afterReload = stableReplyInputId('block', storage, new Map(), create);
    expect(afterReload).toBe(first);
    expect(stableReplyInputId('other block', storage, new Map(), create)).not.toBe(first);
  });

  test('skips a malformed marker and reads the sound one after it', () => {
    const record = { messageId: 'm', block: 'b', answer: { picks: [], values: {}, skipped: [] } };
    const text = '<!--pialo-ui-block-answer:example--><!--pialo-ui-block-answer:' + JSON.stringify(record) + '-->';
    expect(readUiBlockAnswerMarker(text)).toEqual(record);
    expect(readUiBlockAnswerMarker('<!--pialo-ui-block-answer:example-->')).toBeNull();
  });

  test('without usable storage the ID still holds for the page', () => {
    const memory = new Map<string, string>();
    const broken = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
    };
    let next = 0;
    const create = () => `msg_${++next}`;
    const first = stableReplyInputId('block', broken, memory, create);
    expect(stableReplyInputId('block', broken, memory, create)).toBe(first);
  });
});
