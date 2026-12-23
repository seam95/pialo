import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { useEnterprisePolicyStore } from './useEnterprisePolicyStore';

const originalFetch = globalThis.fetch;

const stubFetch = (handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) => {
  globalThis.fetch = Object.assign(handler, originalFetch);
};

describe('useEnterprisePolicyStore', () => {
  beforeEach(() => {
    useEnterprisePolicyStore.getState().resetForRuntimeSwitch();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    useEnterprisePolicyStore.getState().resetForRuntimeSwitch();
  });

  test('loads enterprise policy and marks status as known', async () => {
    let calls = 0;
    stubFetch(async () => {
      calls += 1;
      return new Response(JSON.stringify({
        enterpriseMode: true,
        remoteAccessRestricted: false,
        skipOnboarding: true,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    await Promise.all([
      useEnterprisePolicyStore.getState().loadPolicy(),
      useEnterprisePolicyStore.getState().loadPolicy(),
    ]);

    expect(calls).toBe(1);
    const state = useEnterprisePolicyStore.getState();
    expect(state.status).toBe('known');
    expect(state.enterpriseMode).toBe(true);
    expect(state.remoteAccessRestricted).toBe(false);
    expect(state.skipOnboarding).toBe(true);
  });

  test('marks status as error when request fails or returns invalid payload', async () => {
    stubFetch(async () => new Response('boom', { status: 500 }));
    await useEnterprisePolicyStore.getState().loadPolicy();
    expect(useEnterprisePolicyStore.getState().status).toBe('error');

    useEnterprisePolicyStore.getState().resetForRuntimeSwitch();
    stubFetch(async () => new Response(JSON.stringify({ enterpriseMode: 'yes' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    await useEnterprisePolicyStore.getState().loadPolicy();
    expect(useEnterprisePolicyStore.getState().status).toBe('error');
  });

  test('discards stale in-flight response after resetForRuntimeSwitch', async () => {
    let resolveFetch!: (response: Response) => void;
    let fetchStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      fetchStarted = resolve;
    });
    stubFetch(() => new Promise<Response>((resolve) => {
      resolveFetch = resolve;
      fetchStarted();
    }));

    const pending = useEnterprisePolicyStore.getState().loadPolicy();
    await started;
    useEnterprisePolicyStore.getState().resetForRuntimeSwitch();
    resolveFetch(new Response(JSON.stringify({
      enterpriseMode: true,
      remoteAccessRestricted: true,
      skipOnboarding: false,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    await pending;

    const state = useEnterprisePolicyStore.getState();
    expect(state.status).toBe('idle');
    expect(state.enterpriseMode).toBe(false);
    expect(state.remoteAccessRestricted).toBe(false);
  });
});
