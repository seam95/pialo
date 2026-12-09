import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from 'vitest';

import { isDirectRun } from './build-viz-validator.mjs';

test('a direct run is recognised through a path with spaces, a hash and non-ascii letters', () => {
  const entry = path.join(os.tmpdir(), 'pialo validator #1', '图表 build.mjs');
  const moduleUrl = pathToFileURL(entry).href;

  expect(isDirectRun(entry, moduleUrl)).toBe(true);
  expect(isDirectRun(undefined, moduleUrl)).toBe(false);
  expect(isDirectRun(path.join(os.tmpdir(), 'other.mjs'), moduleUrl)).toBe(false);
});
