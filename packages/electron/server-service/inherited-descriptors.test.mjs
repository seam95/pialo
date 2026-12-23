import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  INHERITED_DESCRIPTORS_ENV,
  closeInheritedDescriptors,
  listInheritableDescriptors,
} from './inherited-descriptors.mjs';

test('lists only inheritable descriptors > 2 on Linux and closes them while clearing env', async () => {
  const proc = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-fd-'));
  try {
    await fs.mkdir(path.join(proc, 'fd'));
    await fs.mkdir(path.join(proc, 'fdinfo'));
    await fs.writeFile(path.join(proc, 'fd', '0'), '');
    await fs.writeFile(path.join(proc, 'fd', '4'), '');
    await fs.writeFile(path.join(proc, 'fd', '7'), '');
    await fs.writeFile(path.join(proc, 'fdinfo', '0'), 'flags:\t0000000\n');
    await fs.writeFile(path.join(proc, 'fdinfo', '4'), 'flags:\t0000002\n');
    await fs.writeFile(path.join(proc, 'fdinfo', '7'), 'flags:\t02000002\n');

    assert.deepEqual(listInheritableDescriptors({ platform: 'linux', procSelf: proc }), [4]);
    assert.deepEqual(listInheritableDescriptors({ platform: 'darwin', procSelf: proc }), []);

    const closed = [];
    const env = { [INHERITED_DESCRIPTORS_ENV]: '2,4,9,bad' };
    assert.deepEqual(
      closeInheritedDescriptors({ platform: 'linux', env, closeFd: (fd) => closed.push(fd) }),
      [4, 9],
    );
    assert.deepEqual(closed, [4, 9]);
    assert.equal(INHERITED_DESCRIPTORS_ENV in env, false);
  } finally {
    await fs.rm(proc, { recursive: true, force: true });
  }
});
