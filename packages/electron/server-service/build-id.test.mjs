import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { serviceBuildId } from './build-id.mjs';

test('serviceBuildId hashes entry file and appends server-build.json when present', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-build-id-'));
  try {
    const entry = path.join(dir, 'service.mjs');
    await fs.writeFile(entry, 'export const ok = true;\n');
    const first = serviceBuildId('0.3.0', entry);
    assert.match(first, /^0\.3\.0\+[0-9a-f]{12}$/);

    await fs.writeFile(path.join(dir, 'server-build.json'), JSON.stringify({ server: 'srv99' }));
    assert.equal(serviceBuildId('0.3.0', entry), `${first}+srv99`);
    assert.equal(serviceBuildId('0.3.0', path.join(dir, 'missing.mjs')), '0.3.0');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
