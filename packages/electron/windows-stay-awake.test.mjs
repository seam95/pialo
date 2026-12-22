import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createWindowsStayAwake } from './windows-stay-awake.mjs';

test('createWindowsStayAwake spawns hidden PowerShell with Pialo.Power and stops cleanly', () => {
  const calls = [];
  const warnings = [];
  let killed = 0;
  const fakeChild = Object.assign(new EventEmitter(), {
    stdin: Object.assign(new EventEmitter(), {}),
    kill() { killed += 1; },
  });
  const blocker = createWindowsStayAwake({
    log: { warn: (...args) => warnings.push(args) },
    spawn: (binary, args, options) => {
      calls.push({ binary, args, options });
      return fakeChild;
    },
  });

  const id = blocker.start();
  assert.equal(blocker.isStarted(id), true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].binary, /powershell\.exe$/i);
  assert.equal(calls[0].options.windowsHide, true);
  const encodedIndex = calls[0].args.indexOf('-EncodedCommand');
  assert.ok(encodedIndex >= 0);
  const decoded = Buffer.from(calls[0].args[encodedIndex + 1], 'base64').toString('utf16le');
  assert.match(decoded, /Add-Type -Namespace Pialo -Name Power/);
  assert.match(decoded, /SetThreadExecutionState\(0x80000001\)/);

  blocker.stop(id);
  assert.equal(killed, 1);
  assert.equal(blocker.isStarted(id), false);
  assert.equal(warnings.length, 0);

  const id2 = blocker.start();
  assert.equal(blocker.isStarted(id2), true);
  fakeChild.emit('exit', 1);
  assert.equal(blocker.isStarted(id2), false);
  assert.equal(warnings.length, 1);
});
