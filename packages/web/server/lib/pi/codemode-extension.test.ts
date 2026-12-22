import { describe, expect, test } from 'vitest';

import type { InlineExtension } from '@earendil-works/pi-coding-agent';

import { CODEMODE_EXTENSION_NAME, createCodemodeExtension } from './codemode-extension.js';

type ObjectExtension = Extract<InlineExtension, { factory: unknown }>;

function isObjectExtension(value: InlineExtension): value is ObjectExtension {
  return 'factory' in value;
}

interface RegisteredTool {
  name: string;
  exposure?: 'direct' | 'codemode' | 'deferred' | 'model-only' | 'hidden';
  namespace?: { name: string };
}

interface ExtensionApi {
  registerTool: (definition: { name: string; defaultActive?: boolean }) => void;
  on: (event: 'before_agent_start', handler: (event: { systemPromptOptions: { sections: Record<string, string> } }) => void) => void;
  getActiveTools: () => string[];
  getAllTools: () => RegisteredTool[];
  getPendingNamespaces: () => never[];
  getSettings: () => { codemode: { mode: 'on' | 'only'; inlineBudget: number } };
}

function fakeApi(tools: RegisteredTool[]) {
  const active = tools.map((tool) => tool.name);
  let startHandler: ((event: { systemPromptOptions: { sections: Record<string, string> } }) => void) | undefined;
  const api: ExtensionApi = {
    registerTool: () => {},
    on: (event, handler) => {
      if (event === 'before_agent_start') startHandler = handler;
    },
    getActiveTools: () => active,
    getAllTools: () => tools,
    getPendingNamespaces: () => [],
    getSettings: () => ({ codemode: { mode: 'only', inlineBudget: 0 } }),
  };
  return {
    api,
    removeActive: (name: string) => {
      const index = active.indexOf(name);
      if (index >= 0) active.splice(index, 1);
    },
    start: () => {
      if (startHandler === undefined) throw new Error('codemode registered no before_agent_start handler');
      const sections: Record<string, string> = {};
      startHandler({ systemPromptOptions: { sections } });
      return sections;
    },
  };
}

describe('codemode extension', () => {
  test('ships as a replaceable builtin under the name the wiring mounts it by', () => {
    const extension = createCodemodeExtension();
    expect(CODEMODE_EXTENSION_NAME).toBe('codemode');
    expect(extension).toMatchObject({ name: 'codemode', builtin: true, replaceable: true });
    if (!isObjectExtension(extension)) throw new Error('codemode must be mounted as an object extension');
    expect(extension.factory).toBeTypeOf('function');
  });

  test('lists the direct tools that stay active until the prompt is built', () => {
    const tools: RegisteredTool[] = [
      { name: 'codemode', exposure: 'model-only' },
      { name: 'TodoWrite', exposure: 'direct' },
      { name: 'bash', exposure: 'direct' },
      { name: 'mcp__docs__search', exposure: 'codemode', namespace: { name: 'mcp__docs' } },
    ];
    const extension = createCodemodeExtension();
    if (!isObjectExtension(extension)) throw new Error('codemode must be mounted as an object extension');

    const beforeSwitch = fakeApi(tools);
    // SAFETY: the fake implements the ExtensionAPI members codemode's handler reads.
    extension.factory(beforeSwitch.api as never);
    expect(beforeSwitch.start().codemode).toContain('TodoWrite');

    const afterSwitch = fakeApi(tools);
    afterSwitch.removeActive('TodoWrite');
    // SAFETY: the fake implements the ExtensionAPI members codemode's handler reads.
    extension.factory(afterSwitch.api as never);
    const section = afterSwitch.start().codemode ?? '';
    expect(section).not.toContain('TodoWrite');
    expect(section).toContain('mcp__docs');
  });
});
