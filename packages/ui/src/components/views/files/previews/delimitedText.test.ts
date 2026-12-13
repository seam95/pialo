import { describe, expect, test } from 'bun:test';

import { delimiterForPath, parseDelimitedText, setDelimitedFields, shiftDelimitedColumn, shiftDelimitedRow } from './delimitedText';
import type { TableDelimiter } from './tableDelimiter';

const setField = (content: string, delimiter: TableDelimiter, record: number, column: number, value: string) => (
  setDelimitedFields(content, delimiter, [{ record, column, value }])
);

describe('parseDelimitedText', () => {
  test('splits a plain CSV into a header and rows, ignoring the trailing newline', () => {
    const table = parseDelimitedText('name,age\nAda,36\nLinus,54\n', ',');
    expect(table.header).toEqual(['name', 'age']);
    expect(table.rows).toEqual([['Ada', '36'], ['Linus', '54']]);
    expect(table.totalRows).toBe(2);
    expect(table.columnCount).toBe(2);
    expect(table.truncated).toBe(false);
  });

  test('keeps delimiters, newlines and doubled quotes inside quoted fields', () => {
    const table = parseDelimitedText('id,note\r\n1,"a, b"\r\n2,"line one\nline two"\r\n3,"say ""hi"""\r\n', ',');
    expect(table.rows).toEqual([['1', 'a, b'], ['2', 'line one\nline two'], ['3', 'say "hi"']]);
  });

  test('reads TSV by path and a UTF-8 BOM does not leak into the first header', () => {
    expect(delimiterForPath('/x/data.tsv')).toBe('\t');
    expect(delimiterForPath('/x/data.CSV')).toBe(',');
    const table = parseDelimitedText('﻿a\tb\n1\t2\n', '\t');
    expect(table.header).toEqual(['a', 'b']);
    expect(table.rows).toEqual([['1', '2']]);
  });

  test('counts every row but keeps only the capped ones', () => {
    const lines = ['n', ...Array.from({ length: 10 }, (_, index) => String(index))];
    const table = parseDelimitedText(lines.join('\n'), ',', 4);
    expect(table.rows).toHaveLength(4);
    expect(table.totalRows).toBe(10);
    expect(table.truncated).toBe(true);
  });

  test('a ragged file reports the widest row and an empty file has no columns', () => {
    expect(parseDelimitedText('a,b\n1,2,3\n', ',').columnCount).toBe(3);
    const file = 'a,b\n1,2\n3,4,5\n';
    expect(parseDelimitedText(file, ',', 1)).toMatchObject({ columnCount: 2, dataColumnCount: 3, totalRows: 2, rows: [['1', '2']] });
    expect(parseDelimitedText(setField(file, ',', 1, 0, '9'), ',', 1)).toMatchObject({ columnCount: 2, dataColumnCount: 3, totalRows: 2 });
    const wideTail = `a,b\n1,2\n${Array.from({ length: 10_000 }, () => 'x').join(',')}`;
    expect(parseDelimitedText(wideTail, ',', 1)).toMatchObject({ columnCount: 2, dataColumnCount: 10_000, rows: [['1', '2']] });
    expect(parseDelimitedText('', ',')).toEqual({ header: [], rows: [], totalRows: 0, columnCount: 0, dataColumnCount: 0, truncated: false });
  });
});

describe('setDelimitedFields', () => {
  test('replaces one field and keeps every other byte', () => {
    const file = '﻿a,"b, q"\r\n1,"x ""y"""\r\n\r\n3,4';
    expect(setField(file, ',', 1, 0, '9')).toBe('﻿a,"b, q"\r\n9,"x ""y"""\r\n\r\n3,4');
    expect(setField(file, ',', 1, 1, 'z')).toBe('﻿a,"b, q"\r\n1,z\r\n\r\n3,4');
    expect(setField(file, ',', 2, 1, '5')).toBe('﻿a,"b, q"\r\n1,"x ""y"""\r\n\r\n3,5');
  });

  test('quotes what needs it', () => {
    expect(setField('a,b\n', ',', 0, 1, 'x,"y"')).toBe('a,"x,""y"""\n');
  });

  test('adds a missing column and a new row', () => {
    expect(setField('a,b\n1\n', ',', 1, 2, 'c')).toBe('a,b\n1,,c\n');
    expect(setField('a,b\n1,2\n', ',', 2, 1, 'n')).toBe('a,b\n1,2\n,n\n');
    expect(setField('a\tb', '\t', 1, 0, 'n')).toBe('a\tb\nn\n');
  });

  test('reads back through the parser', () => {
    const edited = setField('name,note\nAda,"line one\nline two"\n', ',', 1, 1, 'new\nvalue');
    expect(parseDelimitedText(edited, ',').rows).toEqual([['Ada', 'new\nvalue']]);
  });

  test('emptying a one-column row keeps the row', () => {
    const emptied = setField('h\na\nb\nc\n', ',', 1, 0, '');
    expect(parseDelimitedText(setField(emptied, ',', 2, 0, ''), ',').rows).toEqual([[''], [''], ['c']]);
  });

  test('many cells at once preserve rows without stray blank lines and parse identically to sequential edits', () => {
    const cells = [
      { record: 0, column: 1, value: '' }, { record: 1, column: 0, value: 'x,"y"' }, { record: 1, column: 3, value: 'pad' }, { record: 1, column: 5, value: 'more' },
      { record: 2, column: 0, value: '' }, { record: 3, column: 1, value: 'line\nbreak' }, { record: 6, column: 1, value: 'new' }, { record: 6, column: 2, value: 'row' },
      { record: 8, column: 0, value: '' }, { record: 8, column: 1, value: 'after a blank' },
    ];
    const written: Array<[string, TableDelimiter, string]> = [
      ['\ufeffa,"b, q"\r\n1,"x ""y"""\r\n\r\n3,4', ',', '\ufeffa,\r\n"x,""y""","x ""y""",,pad,,more\r\n\r\n,4\r\n,"line\nbreak"\r\n,\r\n,\r\n,new,row\r\n,\r\n,after a blank\r\n'],
      ['h\na\nb\nc\n', ',', 'h,\n"x,""y""",,,pad,,more\n""\nc,"line\nbreak"\n,\n,\n,new,row\n,\n,after a blank\n'],
      ['a,b\n1\n2,3', ',', 'a,\n"x,""y""",,,pad,,more\n,3\n,"line\nbreak"\n,\n,\n,new,row\n,\n,after a blank\n'],
      ['a\tb', '\t', 'a\t\n"x,""y"""\t\t\tpad\t\tmore\n""\n\t"line\nbreak"\n\t\n\t\n\tnew\trow\n\t\n\tafter a blank\n'],
      ['a\rb\r', ',', 'a,\r"x,""y""",,,pad,,more\r""\n,"line\nbreak"\n,\n,\n,new,row\n,\n,after a blank\n'],
    ];
    for (const [file, delimiter, expected] of written) {
      expect(setDelimitedFields(file, delimiter, cells)).toBe(expected);
      const sequential = cells.reduce((text, cell) => setField(text, delimiter, cell.record, cell.column, cell.value), file);
      expect(parseDelimitedText(expected, delimiter)).toEqual(parseDelimitedText(sequential, delimiter));
    }
  });

  test('appending empty-first-column rows, lone empty rows and unsorted cells stays aligned', () => {
    expect(setDelimitedFields('a,b\n', ',', [{ record: 1, column: 1, value: 'x' }, { record: 1, column: 0, value: '' }])).toBe('a,b\n,x\n');
    expect(setDelimitedFields('a,b\n', ',', [{ record: 1, column: 0, value: '' }])).toBe('a,b\n""\n');
    const twoRows = setDelimitedFields('a,b\n', ',', [{ record: 1, column: 0, value: '' }, { record: 2, column: 0, value: 'y' }]);
    expect(twoRows).toBe('a,b\n""\ny\n');
    expect(parseDelimitedText(twoRows, ',').rows).toEqual([[''], ['y']]);
  });
});

describe('rows and columns of a delimited file', () => {
  const file = 'a,b\r\n1,"x,y"\r\n\r\n3,4\r\n';

  test('a row goes in or out and the rest stays as it was', () => {
    expect(shiftDelimitedRow(file, ',', 1, 1)).toBe('a,b\r\n,\r\n1,"x,y"\r\n\r\n3,4\r\n');
    expect(shiftDelimitedRow(file, ',', 1, -1)).toBe('a,b\r\n\r\n3,4\r\n');
    expect(parseDelimitedText(shiftDelimitedRow('a\nb\n', ',', 1, 1), ',').rows).toEqual([[''], ['b']]);
  });

  test('a column goes in or out of every row', () => {
    expect(shiftDelimitedColumn(file, ',', 1, 1)).toBe('a,,b\r\n1,,"x,y"\r\n\r\n3,,4\r\n');
    expect(shiftDelimitedColumn(file, ',', 1, -1)).toBe('a\r\n1\r\n\r\n3\r\n');
    expect(shiftDelimitedColumn(file, ',', 0, -1)).toBe('b\r\n"x,y"\r\n\r\n4\r\n');
    expect(shiftDelimitedColumn('a,b\n1\n', ',', 1, 1)).toBe('a,,b\n1,\n');
  });
});

describe('other separators', () => {
  test('parses semicolon and pipe tables with quoted fields', () => {
    expect(parseDelimitedText('a;b\n1;"x;y"', ';').rows).toEqual([['1', 'x;y']]);
    expect(parseDelimitedText('a|b\n1|2', '|').rows).toEqual([['1', '2']]);
    expect(parseDelimitedText('a,b\n1,2', ';')).toMatchObject({ header: ['a,b'], rows: [['1,2']] });
  });

  test('edits a semicolon file without touching quoted separators', () => {
    const edited = setField('a;b\n1;"x;y"', ';', 1, 0, '2');
    expect(edited).toBe('a;b\n2;"x;y"');
  });
});
