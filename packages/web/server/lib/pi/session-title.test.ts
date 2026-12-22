import { describe, expect, it } from 'vitest';
import type { AgentMessage } from '@earendil-works/pi-agent-core';

import type {
  SessionTitlePatch,
  SessionTitleState,
  SessionTitleStore,
} from '../host-sessions/session-title-store.js';
import {
  createSessionTitleController,
  firstUserText,
  normalizeTitleInput,
  parseGeneratedTitle,
  parseTitleModelIdentifier,
  resolveSessionTitleModel,
  titleFromInput,
  titleTextOf,
  type TitleSession,
} from './session-title.js';

type TestModel = { provider: string; id: string };

const model: TestModel = { provider: 'test', id: 'small' };

const fakeStore = (initial: SessionTitleState = { attempted: false }) => {
  const states = new Map<string, SessionTitleState>();
  states.set('ses_1', { ...initial });
  const store: SessionTitleStore = {
    read: async (sessionId) => ({ ...(states.get(sessionId) ?? { attempted: false }) }),
    claim: async (sessionId, expectedSources, patch: SessionTitlePatch) => {
      const current = states.get(sessionId) ?? { attempted: false };
      if (!expectedSources.includes(current.source)) return false;
      states.set(sessionId, { ...current, ...patch });
      return true;
    },
    set: async (sessionId, patch) => {
      const current = states.get(sessionId) ?? { attempted: false };
      states.set(sessionId, { ...current, ...patch });
    },
  };
  return { store, state: (sessionId: string) => states.get(sessionId) ?? { attempted: false } };
};

const fakeSession = (input: {
  name?: string;
  messages?: readonly AgentMessage[];
} = {}) => {
  let name = input.name;
  const session: TitleSession<TestModel> = {
    sessionId: 'ses_1',
    model,
    messages: input.messages ?? [],
    get sessionName() {
      return name;
    },
    setSessionName: (next: string) => {
      name = next;
    },
  };
  return { session, name: () => name };
};

const userMessage = (text: string): AgentMessage => ({ role: 'user', content: text, timestamp: 0 });

const partMessage = (text: string): AgentMessage => ({
  role: 'user',
  content: [{ type: 'text', text }],
  timestamp: 0,
});

describe('title from the first input', () => {
  it('collapses whitespace and keeps a short input as it is', () => {
    expect(titleFromInput('  Fix   the   login\nredirect  ')).toBe('Fix the login redirect');
  });

  it('bounds the title and marks the cut', () => {
    const title = titleFromInput('x'.repeat(80));
    expect(title).toBe(`${'x'.repeat(57)}...`);
    expect(Array.from(title ?? '')).toHaveLength(60);
  });

  it('rejects blank input', () => {
    expect(titleFromInput(' \n\t ')).toBeNull();
  });

  it('names what the person wrote, not the references behind it', () => {
    expect(titleTextOf('pialo://session/ses_a 你分析一下这个会话', { text: 'pialo://session/ses_a 你分析一下这个会话' }))
      .toBe('你分析一下这个会话');
    expect(titleTextOf('[pasted-context-1.txt] 这是为什么', {
      text: '[pasted-context-1.txt] 这是为什么',
      textAttachmentNames: ['pasted-context-1.txt'],
    })).toBe('pasted-context-1.txt 这是为什么');
    expect(titleTextOf('[image-1.png] 为什么存在两个滚动条', {
      text: '[image-1.png] 为什么存在两个滚动条',
      imageNames: ['image-1.png'],
    })).toBe('为什么存在两个滚动条');
  });

  it('falls back to the message text when the composer had no display text', () => {
    expect(titleTextOf('  Fix   the login  ')).toBe('Fix the login');
  });
});

describe('generated title parsing', () => {
  it('reads the JSON contract and drops thinking', () => {
    expect(parseGeneratedTitle('<think>draft</think>{"title":"Fix login redirect"}')).toBe('Fix login redirect');
  });

  it('reads JSON in a fenced block', () => {
    expect(parseGeneratedTitle('```json\n{"title":"Fix login redirect"}\n```')).toBe('Fix login redirect');
  });

  it('falls back to the first non-empty line and strips decoration', () => {
    expect(parseGeneratedTitle('\n\n## "Fix login redirect".\nmore text')).toBe('Fix login redirect');
  });

  it('rejects text without a usable character', () => {
    expect(parseGeneratedTitle('---')).toBeNull();
    expect(parseGeneratedTitle('')).toBeNull();
  });

  it('bounds a long title', () => {
    const title = parseGeneratedTitle('y'.repeat(140));
    expect(title).toBe(`${'y'.repeat(97)}...`);
  });
});

describe('first user text', () => {
  it('reads string and text-part content', () => {
    expect(firstUserText([userMessage('first')])).toBe('first');
    expect(firstUserText([{ role: 'user', content: [{ type: 'text', text: 'parts' }], timestamp: 0 }])).toBe('parts');
  });

  it('limits the prompt input to its budget', () => {
    expect(Array.from(normalizeTitleInput('z '.repeat(900)))).toHaveLength(1_200);
  });
});

describe('session title controller', () => {
  it('writes the first input when the session has no name', async () => {
    const { store, state } = fakeStore();
    const { session, name } = fakeSession();
    const titles = createSessionTitleController<TestModel>({
      store,
      generate: async () => 'Generated title',
    });

    await titles.claimFirstInput(session, '  Fix the login redirect  ');

    expect(name()).toBe('Fix the login redirect');
    expect(state('ses_1')).toEqual({ source: 'first_input', attempted: false });
  });

  it('keeps a name the user or a task already set', async () => {
    const { store } = fakeStore();
    const { session, name } = fakeSession({ name: 'Named already' });
    const titles = createSessionTitleController<TestModel>({
      store,
      generate: async () => 'Generated title',
    });

    await titles.claimFirstInput(session, 'Fix the login redirect');

    expect(name()).toBe('Named already');
  });

  it('does not retitle a session that already has messages', async () => {
    const { store } = fakeStore();
    const { session, name } = fakeSession({ messages: [userMessage('Earlier message')] });
    const titles = createSessionTitleController<TestModel>({
      store,
      generate: async () => 'Generated title',
    });

    await titles.claimFirstInput(session, 'Fix the login redirect');

    expect(name()).toBeUndefined();
  });

  it('replaces the first input with a generated title once', async () => {
    const { store, state } = fakeStore();
    const { session, name } = fakeSession({ messages: [userMessage('Fix the login redirect')] });
    let calls = 0;
    const titles = createSessionTitleController<TestModel>({
      store,
      generate: async () => {
        calls += 1;
        return 'Fix login redirect';
      },
    });

    await titles.claimFirstInput(session, 'Fix the login redirect');
    await titles.afterSettled(session, () => true);
    await titles.afterSettled(session, () => true);

    expect(calls).toBe(1);
    expect(name()).toBe('Fix login redirect');
    expect(state('ses_1')).toEqual({ source: 'generated', attempted: true });
  });

  it('never spends the model after a manual rename', async () => {
    const { store, state } = fakeStore({ source: 'manual', attempted: false });
    const { session, name } = fakeSession({ name: 'My name', messages: [userMessage('Fix the login redirect')] });
    let calls = 0;
    const titles = createSessionTitleController<TestModel>({
      store,
      generate: async () => {
        calls += 1;
        return 'Generated title';
      },
    });

    await titles.afterSettled(session, () => true);

    expect(calls).toBe(0);
    expect(name()).toBe('My name');
    expect(state('ses_1').source).toBe('manual');
  });

  it('leaves a short first input alone', async () => {
    const { store } = fakeStore({ source: 'first_input', attempted: false });
    const { session, name } = fakeSession({ name: 'hi', messages: [userMessage('hi')] });
    let calls = 0;
    const titles = createSessionTitleController<TestModel>({
      store,
      generate: async () => {
        calls += 1;
        return 'Generic title';
      },
    });

    await titles.afterSettled(session, () => true);

    expect(calls).toBe(0);
    expect(name()).toBe('hi');
  });

  it('keeps the first input when generation fails', async () => {
    const { store, state } = fakeStore({ source: 'first_input', attempted: false });
    const { session, name } = fakeSession({ name: 'Fix the login redirect', messages: [userMessage('Fix the login redirect')] });
    const titles = createSessionTitleController<TestModel>({
      store,
      generate: async () => {
        throw new Error('provider down');
      },
    });

    await titles.afterSettled(session, () => true);

    expect(name()).toBe('Fix the login redirect');
    expect(state('ses_1')).toEqual({ source: 'first_input', attempted: false });
  });

  it('writes a title for the message text when the display text was a placeholder', async () => {
    const { store, state } = fakeStore();
    const text = 'File: pasted-context-1.txt\n\n启动脚本';
    const messages: AgentMessage[] = [];
    const { session, name } = fakeSession({ messages });
    const titles = createSessionTitleController<TestModel>({
      store,
      generate: async (input) => {
        expect(input).toBe(text);
        return 'macOS 与 Linux 启动脚本';
      },
    });

    await titles.claimFirstInput(session, text, {
      text: '[pasted-context-1.txt]',
      textAttachmentNames: ['pasted-context-1.txt'],
    });
    expect(name()).toBe('pasted-context-1.txt');

    messages.push(partMessage(text));
    await titles.afterSettled(session, () => true);

    expect(name()).toBe('macOS 与 Linux 启动脚本');
    expect(state('ses_1')).toEqual({ source: 'generated', attempted: true });
  });

  it('retries on the next settle when the first attempt answered a different message', async () => {
    const { store } = fakeStore({ source: 'first_input', attempted: false });
    const messages: AgentMessage[] = [];
    const { session, name } = fakeSession({ name: 'Fix the login redirect', messages });
    const inputs: string[] = [];
    const titles = createSessionTitleController<TestModel>({
      store,
      generate: async (input) => {
        inputs.push(input);
        if (inputs.length === 1) messages[0] = userMessage('Change the signup copy');
        return `Title ${inputs.length}`;
      },
    });

    await titles.startFirstTurn(session, 'Fix the login redirect', () => true);
    expect(name()).toBe('Fix the login redirect');

    await titles.afterSettled(session, () => true);

    expect(inputs).toEqual(['Fix the login redirect', 'Change the signup copy']);
    expect(name()).toBe('Title 2');
  });

  it('retries a title that an earlier attempt marked as tried', async () => {
    const { store, state } = fakeStore({ source: 'first_input', attempted: true });
    const { session, name } = fakeSession({
      name: 'Fix the login redirect',
      messages: [userMessage('Fix the login redirect')],
    });
    const titles = createSessionTitleController<TestModel>({
      store,
      generate: async () => 'Fix login redirect',
    });

    await titles.afterSettled(session, () => true);

    expect(name()).toBe('Fix login redirect');
    expect(state('ses_1')).toEqual({ source: 'generated', attempted: true });
  });

  it('starts the generated title while the first turn is still running', async () => {
    const { store, state } = fakeStore({ source: 'first_input', attempted: false });
    const { session, name } = fakeSession({ name: 'Fix the login redirect', messages: [] });
    let calls = 0;
    const titles = createSessionTitleController<TestModel>({
      store,
      generate: async () => {
        calls += 1;
        return 'Fix login redirect';
      },
    });

    await titles.startFirstTurn(session, 'Fix the login redirect bug', () => true);

    expect(calls).toBe(1);
    expect(name()).toBe('Fix login redirect');
    expect(state('ses_1')).toEqual({ source: 'generated', attempted: true });
  });

  it('drops a title when the first message changed before the model answered', async () => {
    const { store } = fakeStore({ source: 'first_input', attempted: false });
    const messages: AgentMessage[] = [];
    const { session, name } = fakeSession({ name: 'Fix the login redirect', messages });
    const titles = createSessionTitleController<TestModel>({
      store,
      generate: async () => {
        messages[0] = userMessage('Change the signup copy');
        return 'Fix login redirect';
      },
    });

    await titles.startFirstTurn(session, 'Fix the login redirect', () => true);

    expect(name()).toBe('Fix the login redirect');
  });

  it('leaves a short first turn alone', async () => {
    const { store } = fakeStore({ source: 'first_input', attempted: false });
    const { session, name } = fakeSession({ name: 'hi', messages: [] });
    let calls = 0;
    const titles = createSessionTitleController<TestModel>({
      store,
      generate: async () => {
        calls += 1;
        return 'Generic title';
      },
    });

    await titles.startFirstTurn(session, 'hi', () => true);

    expect(calls).toBe(0);
    expect(name()).toBe('hi');
  });

  it('does not write a first-turn title after the session left', async () => {
    const { store } = fakeStore({ source: 'first_input', attempted: false });
    const { session, name } = fakeSession({ name: 'Fix the login redirect', messages: [] });
    const titles = createSessionTitleController<TestModel>({
      store,
      generate: async () => 'Generated title',
    });

    await titles.startFirstTurn(session, 'Fix the login redirect', () => false);

    expect(name()).toBe('Fix the login redirect');
  });

  it('does not overwrite a name changed while the model ran', async () => {
    const { store, state } = fakeStore({ source: 'first_input', attempted: false });
    const { session, name } = fakeSession({ name: 'Fix the login redirect', messages: [userMessage('Fix the login redirect')] });
    const titles = createSessionTitleController<TestModel>({
      store,
      generate: async () => {
        session.setSessionName('My manual name');
        return 'Generated title';
      },
    });

    await titles.afterSettled(session, () => true);

    expect(name()).toBe('My manual name');
    expect(state('ses_1').source).toBe('first_input');
  });

  it('drops a title built from an edited first message', async () => {
    const { store } = fakeStore({ source: 'first_input', attempted: false });
    const messages: AgentMessage[] = [userMessage('Fix the login redirect')];
    const { session, name } = fakeSession({ name: 'Fix the login redirect', messages });
    const titles = createSessionTitleController<TestModel>({
      store,
      generate: async () => {
        messages[0] = userMessage('Change the signup copy');
        return 'Fix login redirect';
      },
    });

    await titles.afterSettled(session, () => true);

    expect(name()).toBe('Fix the login redirect');
  });

  it('does not write a generated title after the session left', async () => {
    const { store } = fakeStore({ source: 'first_input', attempted: false });
    const { session, name } = fakeSession({ name: 'Fix the login redirect', messages: [userMessage('Fix the login redirect')] });
    const titles = createSessionTitleController<TestModel>({
      store,
      generate: async () => 'Generated title',
    });

    await titles.afterSettled(session, () => false);

    expect(name()).toBe('Fix the login redirect');
  });

  it('serializes a manual rename with generated writes', async () => {
    const { store, state } = fakeStore({ source: 'first_input', attempted: false });
    const { session, name } = fakeSession({ name: 'Fix the login redirect', messages: [userMessage('Fix the login redirect')] });
    let release: () => void = () => {};
    let started: () => void = () => {};
    const generationStarted = new Promise<void>((resolve) => { started = resolve; });
    const titles = createSessionTitleController<TestModel>({
      store,
      generate: async () => {
        started();
        return new Promise<string>((resolve) => {
          release = () => resolve('Generated title');
        });
      },
    });

    const generation = titles.afterSettled(session, () => true);
    await generationStarted;
    await titles.runManualRename('ses_1', async () => {
      session.setSessionName('Manual title');
    });
    release();
    await generation;

    expect(name()).toBe('Manual title');
    expect(state('ses_1').source).toBe('manual');
  });

  it('resolves an available title model override and falls back safely', () => {
    const override: TestModel = { provider: 'alt', id: 'fast' };
    const runtime = { getAvailableSnapshot: () => [model, override] };

    expect(parseTitleModelIdentifier('alt/fast')).toEqual({ provider: 'alt', id: 'fast' });
    expect(parseTitleModelIdentifier('openrouter/vendor/fast')).toEqual({ provider: 'openrouter', id: 'vendor/fast' });
    expect(parseTitleModelIdentifier('malformed')).toBeNull();
    expect(resolveSessionTitleModel('alt/fast', runtime, model)).toEqual(override);
    expect(resolveSessionTitleModel(undefined, runtime, model)).toEqual(model);
    expect(resolveSessionTitleModel('malformed', runtime, model)).toEqual(model);
    expect(resolveSessionTitleModel('missing/model', runtime, model)).toEqual(model);
  });

  it('uses the resolved model override, falls back when resolution throws, and skips when no model exists', async () => {
    const override: TestModel = { provider: 'alt', id: 'fast' };
    const usedModels: TestModel[] = [];
    const { store } = fakeStore({ source: 'first_input', attempted: false });
    const { session } = fakeSession({
      name: 'Fix the login redirect',
      messages: [userMessage('Fix the login redirect')],
    });
    const titles = createSessionTitleController<TestModel>({
      store,
      resolveModel: async () => override,
      generate: async (_input, selectedModel) => {
        usedModels.push(selectedModel);
        return 'Fix login redirect';
      },
    });
    await titles.afterSettled(session, () => true);
    expect(usedModels).toEqual([override]);

    const fallbackModels: TestModel[] = [];
    const fallbackStore = fakeStore({ source: 'first_input', attempted: false });
    const fallbackTitles = createSessionTitleController<TestModel>({
      store: fallbackStore.store,
      resolveModel: async () => {
        throw new Error('registry unavailable');
      },
      generate: async (_input, selectedModel) => {
        fallbackModels.push(selectedModel);
        return 'Fix login redirect';
      },
    });
    await fallbackTitles.afterSettled(session, () => true);
    expect(fallbackModels).toEqual([model]);

    let skippedCalls = 0;
    const emptyStore = fakeStore({ source: 'first_input', attempted: false });
    const noModelSession: TitleSession<TestModel> = {
      sessionId: 'ses_1',
      model: undefined,
      messages: [userMessage('Fix the login redirect')],
      sessionName: 'Fix the login redirect',
      setSessionName: () => undefined,
    };
    const emptyTitles = createSessionTitleController<TestModel>({
      store: emptyStore.store,
      resolveModel: async () => undefined,
      generate: async () => {
        skippedCalls += 1;
        return 'Fix login redirect';
      },
    });
    await emptyTitles.afterSettled(noModelSession, () => true);
    expect(skippedCalls).toBe(0);
  });
});
