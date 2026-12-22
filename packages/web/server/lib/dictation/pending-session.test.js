import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { PendingTranscriptionSession } from './pending-session.js';

const createFakeStt = (requiredSampleRate = 16000) => {
  const emitter = new EventEmitter();
  const calls = [];
  emitter.requiredSampleRate = requiredSampleRate;
  emitter.appendPcm16 = (audio) => calls.push(['append', audio.toString('utf8')]);
  emitter.commit = () => calls.push(['commit']);
  emitter.clear = () => calls.push(['clear']);
  emitter.close = () => calls.push(['close']);
  return { session: emitter, calls };
};

describe('PendingTranscriptionSession', () => {
  it('buffers audio, commit, and clear until the local model finishes loading', async () => {
    const ready = Promise.withResolvers();
    const fake = createFakeStt(16000);
    const pending = new PendingTranscriptionSession({
      connect: () => ready.promise,
      requiredSampleRate: 16000,
    });
    pending.appendPcm16(Buffer.from('a'));
    pending.appendPcm16(Buffer.from('b'));
    pending.commit();
    pending.clear();
    expect(fake.calls).toEqual([]);

    const transcripts = [];
    pending.on('transcript', (payload) => transcripts.push(payload));
    ready.resolve({ session: fake.session });
    await new Promise((resolve) => setImmediate(resolve));
    await Promise.resolve();
    await Promise.resolve();

    expect(fake.calls).toEqual([['append', 'a'], ['append', 'b'], ['commit'], ['clear']]);
    expect(pending.startupTimeoutMs).toBe(0);
    fake.session.emit('transcript', { segmentId: 1, transcript: 'hi', isFinal: true });
    expect(transcripts).toEqual([{ segmentId: 1, transcript: 'hi', isFinal: true }]);
  });

  it('closes a late session when closed before startup completes', async () => {
    const ready = Promise.withResolvers();
    const fake = createFakeStt(16000);
    const pending = new PendingTranscriptionSession({ connect: () => ready.promise });
    pending.appendPcm16(Buffer.from('drop'));
    pending.close();
    ready.resolve({ session: fake.session });
    await new Promise((resolve) => setImmediate(resolve));
    await Promise.resolve();
    await Promise.resolve();

    expect(fake.calls).toEqual([['close']]);
  });

  it('emits an error and closes the session on sample-rate mismatch', async () => {
    const fake = createFakeStt(24000);
    const pending = new PendingTranscriptionSession({
      connect: async () => ({ session: fake.session }),
      requiredSampleRate: 16000,
    });
    const error = await new Promise((resolve) => pending.once('error', resolve));
    expect(error.message).toMatch(/24000 Hz/);
    expect(error.retryable).toBe(false);
    expect(fake.calls).toEqual([['close']]);
  });
});
