import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { wrapInOwnScope } from './oom-scope.mjs';

const makeSpawn = (results) => {
  const calls = [];
  const spawnFn = (command, args) => {
    calls.push([command, args]);
    const code = results.shift();
    const child = new EventEmitter();
    queueMicrotask(() => {
      if (code instanceof Error) child.emit('error', code);
      else child.emit('exit', code);
    });
    return child;
  };
  return { spawnFn, calls };
};

test('prefers --expand-environment=no, falls back to base scope args, and never caches probe failures', async () => {
  const base = { command: '/opt/pialo', args: ['--service'], env: {} };
  assert.deepEqual(await wrapInOwnScope(base, 'darwin'), { command: '/opt/pialo', args: ['--service'] });

  const literal = makeSpawn([0]);
  const wrapped = await wrapInOwnScope({ ...base, spawnFn: literal.spawnFn }, 'linux');
  assert.equal(wrapped.command, 'systemd-run');
  assert.ok(wrapped.args.includes('--expand-environment=no'));
  assert.ok(wrapped.args.includes('--description=Pialo server'));

  const fallback = makeSpawn([1, 0]);
  const wrappedFallback = await wrapInOwnScope({ ...base, spawnFn: fallback.spawnFn }, 'linux');
  assert.equal(wrappedFallback.command, 'systemd-run');
  assert.equal(wrappedFallback.args.includes('--expand-environment=no'), false);

  const failed = makeSpawn([new Error('ENOENT'), new Error('ENOENT'), 0]);
  const unwrapped = await wrapInOwnScope({ ...base, spawnFn: failed.spawnFn }, 'linux');
  assert.deepEqual(unwrapped, { command: '/opt/pialo', args: ['--service'] });
  const retried = await wrapInOwnScope({ ...base, spawnFn: failed.spawnFn }, 'linux');
  assert.equal(retried.command, 'systemd-run');
});
