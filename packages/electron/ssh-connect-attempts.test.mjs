import assert from 'node:assert/strict';
import test from 'node:test';
import { SshConnectAttempts, SshConnectCancelled, abortableDelay, reconnectAfterDrop } from './ssh-connect-attempts.mjs';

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

test('reconnectAfterDrop stores a cancellable backoff timer and stops after retry limit', async () => {
  const statuses = [];
  let retries = 0;
  let connectCalls = 0;
  const manager = {
    monitorTimers: new Map(),
    appendLogWithLevel: () => undefined,
    disconnectInternal: async () => undefined,
    nextRetryAttempt: () => ++retries,
    setStatus: (id, phase, detail, _localUrl, _localPort, _remotePort, _started, attempt, requiresUserAction) => {
      statuses.push({ id, phase, detail, attempt, requiresUserAction });
    },
    connect: async () => { connectCalls += 1; },
  };

  await reconnectAfterDrop(manager, 'ssh-1', 'dropped');
  const timer = manager.monitorTimers.get('ssh-1');
  assert.ok(timer);
  assert.equal(statuses.at(-1)?.phase, 'degraded');
  clearTimeout(timer);
  manager.monitorTimers.delete('ssh-1');

  retries = 5;
  await reconnectAfterDrop(manager, 'ssh-1', 'dropped');
  assert.equal(statuses.at(-1)?.phase, 'error');
  assert.equal(statuses.at(-1)?.requiresUserAction, true);
  assert.equal(connectCalls, 0);
});
