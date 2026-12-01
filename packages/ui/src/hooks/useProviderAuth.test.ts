import { describe, expect, test } from 'bun:test';
import type { ProviderLoginState } from '@pialo/contracts';

import { mergeProviderLoginPush, reconcileStartedLogin } from './useProviderAuth';

describe('useProviderAuth login state reconciliation', () => {
  test('keeps a pushed prompt when the start RPC response resolves afterwards', () => {
    const pushedWithPrompt: ProviderLoginState = {
      loginId: 'deepseek:1',
      provider: 'deepseek',
      method: 'api_key',
      status: 'pending',
      prompt: { type: 'secret', message: 'Enter DeepSeek API key' },
    };
    const startResponse: ProviderLoginState = {
      loginId: 'deepseek:1',
      provider: 'deepseek',
      method: 'api_key',
      status: 'pending',
    };

    expect(reconcileStartedLogin(pushedWithPrompt, startResponse)).toEqual(pushedWithPrompt);
  });

  test('accepts the prompt push for the newly started provider after clearing stale state', () => {
    const incoming: ProviderLoginState = {
      loginId: 'deepseek:2',
      provider: 'deepseek',
      method: 'api_key',
      status: 'pending',
      prompt: { type: 'secret', message: 'Enter DeepSeek API key' },
    };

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
});
