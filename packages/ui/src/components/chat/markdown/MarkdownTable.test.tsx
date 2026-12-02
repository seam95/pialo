import { expect, test } from 'bun:test';
import type { Element } from 'hast';

import { recallMeasurement, rememberMeasurement } from './tableMeasurementCache';

const tableNode = (): Element => ({ type: 'element', tagName: 'table', properties: {}, children: [] });

const measurement = {
  natural: [180, 240],
  available: 640,
  font: '14px Inter',
  dir: 'ltr',
  surface: 'chat|session-1',
  typography: 'ui-monospace|12px',
};

test('a table keeps its measurement while the font, direction and surface hold', () => {
  const node = tableNode();
  rememberMeasurement(node, measurement);

  expect(recallMeasurement(node, 'ltr', 'chat|session-1', 'ui-monospace|12px', '14px Inter')).toEqual(measurement);
  expect(recallMeasurement(node, 'rtl', 'chat|session-1', 'ui-monospace|12px', '14px Inter')).toBeNull();
  expect(recallMeasurement(node, 'ltr', 'image|session-1', 'ui-monospace|12px', '14px Inter')).toBeNull();
  expect(recallMeasurement(node, 'ltr', 'chat|session-2', 'ui-monospace|12px', '14px Inter')).toBeNull();
  expect(recallMeasurement(node, 'ltr', 'chat|session-1', 'ui-monospace|13px', '14px Inter')).toBeNull();
  expect(recallMeasurement(node, 'ltr', 'chat|session-1', 'ui-monospace|12px', '16px Inter')).toBeNull();
});

test('an unknown or missing node has no remembered measurement', () => {
  const node = tableNode();
  expect(recallMeasurement(node, 'ltr', 'chat|', 'x|y', '14px Inter')).toBeNull();
  expect(recallMeasurement(undefined, 'ltr', 'chat|', 'x|y', '14px Inter')).toBeNull();
});
