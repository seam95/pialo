import assert from 'node:assert/strict';
import test from 'node:test';
import { SshConnectAttempts, SshConnectCancelled, abortableDelay } from './ssh-connect-attempts.mjs';

test('SshConnectAttempts cancels an in-flight attempt without running onFailure', async () => {
  const attempts = new SshConnectAttempts();
  let failureCalled = false;
  const task = attempts.start(
    'ssh-1',
    (signal) => abortableDelay(10_000, signal),
    async () => { failureCalled = true; },
  );
  assert.equal(attempts.has('ssh-1'), true);
  assert.equal(attempts.cancel('ssh-1'), true);
  assert.equal(attempts.has('ssh-1'), false);
  await assert.rejects(task, (error) => error instanceof SshConnectCancelled);
  assert.equal(failureCalled, false);
});
