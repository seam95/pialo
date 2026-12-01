import { describe, expect, test } from 'bun:test';
import type { ProviderLoginState } from '@pialo/contracts';

import {
  clearRepliedPrompt,
  mergeProviderLoginPush,
  reconcileStartedLogin,
} from './useProviderAuth';

const pendingPrompt = (loginId: string, provider: string): ProviderLoginState => ({
  loginId,
  provider,
  method: 'api_key',
  status: 'pending',
  prompt: { type: 'secret', message: `Enter ${provider} API key` },
});

describe('useProviderAuth login state reconciliation', () => {
  test('keeps a pushed prompt when the start RPC response resolves afterwards', () => {
    const pushedWithPrompt = pendingPrompt('deepseek:1', 'deepseek');
    const startResponse: ProviderLoginState = {
      loginId: 'deepseek:1',
      provider: 'deepseek',
      method: 'api_key',
      status: 'pending',
    };

    expect(reconcileStartedLogin(pushedWithPrompt, startResponse)).toEqual(pushedWithPrompt);
  });

  test('accepts the prompt push for the newly started provider after clearing stale state', () => {
    const incoming = pendingPrompt('deepseek:2', 'deepseek');

    expect(mergeProviderLoginPush(null, incoming, 'deepseek')).toEqual(incoming);
    expect(mergeProviderLoginPush(null, incoming, 'openai')).toBeNull();
  });

  test('ignores MCP login pushes on the provider auth channel', () => {
    const mcpPush: ProviderLoginState = {
      loginId: 'mcplogin_1',
      provider: 'docs',
      method: 'oauth',
      status: 'pending',
    };

    expect(mergeProviderLoginPush(null, mcpPush, 'docs')).toBeNull();
  });

  test('accepts a pushed login without a local start, as MCP tests and a second window expect', () => {
    const pushed = pendingPrompt('openai:1', 'openai');

    expect(mergeProviderLoginPush(null, pushed, null)).toEqual(pushed);
  });

  test('drops the superseded login pushed after a retry replaces it', () => {
    const cancelled: ProviderLoginState = {
      loginId: 'deepseek:1',
      provider: 'deepseek',
      method: 'api_key',
      status: 'cancelled',
    };
    const replaced: ProviderLoginState = {
      loginId: 'deepseek:2',
      provider: 'deepseek',
      method: 'api_key',
      status: 'pending',
    };
    const ignored = new Set(['deepseek:1']);

    expect(mergeProviderLoginPush(null, cancelled, 'deepseek', ignored)).toBeNull();
    expect(mergeProviderLoginPush(cancelled, replaced, 'deepseek', ignored)).toEqual(replaced);
    expect(mergeProviderLoginPush(null, replaced, 'deepseek', ignored)).toEqual(replaced);
  });

  test('lets the provider the user just started replace another provider still waiting', () => {
    const waitingCopilot: ProviderLoginState = {
      loginId: 'github-copilot:1',
      provider: 'github-copilot',
      method: 'oauth',
      status: 'pending',
      authUrl: 'https://github.example/authorize',
    };
    const deepseek = pendingPrompt('deepseek:1', 'deepseek');

    expect(mergeProviderLoginPush(waitingCopilot, deepseek, 'deepseek')).toEqual(deepseek);
    expect(mergeProviderLoginPush(waitingCopilot, pendingPrompt('openai:1', 'openai'), 'deepseek')).toEqual(waitingCopilot);
  });
});

describe('clearRepliedPrompt', () => {
  test('keeps a prompt that arrived for the next step while the reply was in flight', () => {
    const firstPrompt: ProviderLoginState['prompt'] = { type: 'text', message: 'Enter the domain' };
    const nextPrompt: ProviderLoginState['prompt'] = { type: 'secret', message: 'Enter the API key' };
    const current: ProviderLoginState = {
      loginId: 'cloudflare:1',
      provider: 'cloudflare-workers-ai',
      method: 'api_key',
      status: 'pending',
      prompt: nextPrompt,
    };

    expect(clearRepliedPrompt(current, 'cloudflare:1', firstPrompt)).toEqual(current);
  });

  test('clears the prompt that was answered when no next step arrived', () => {
    const answered: ProviderLoginState['prompt'] = { type: 'secret', message: 'Enter the API key' };
    const current: ProviderLoginState = {
      loginId: 'deepseek:1',
      provider: 'deepseek',
      method: 'api_key',
      status: 'pending',
      prompt: answered,
    };

    expect(clearRepliedPrompt(current, 'deepseek:1', answered)).toEqual({
      loginId: 'deepseek:1',
      provider: 'deepseek',
      method: 'api_key',
      status: 'pending',
    });
  });
});
