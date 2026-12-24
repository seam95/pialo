import { describe, expect, test } from 'bun:test';
import { WS_METHODS, type WsParams } from '@pialo/contracts';

import { sendPiCommand, sendPiMessage } from './client-send';
import type { PiWsClient } from './ws-client';
import { userRecord } from './user-projection';
import { resolveAttachmentOpenTarget } from '@/lib/messages/attachmentPreview';

type PromptParams = WsParams<typeof WS_METHODS.sessionPrompt>;

const recordingClient = () => {
  const requests: Array<{ method: string; params: PromptParams }> = [];
  // SAFETY: the send helpers use only `request`; the proxy records the RPCs they send.
  const client = new Proxy({} as PiWsClient, {
    get: (_target, property) => property === 'request'
      ? async (method: string, params: PromptParams) => {
          requests.push({ method, params });
          return {};
        }
      : undefined,
  });
  return { client, requests };
};

test('a command uses its selected model and effort for the outgoing prompt', async () => {
  const { client, requests } = recordingClient();
  await sendPiCommand(client, 1, () => 1, {
    id: 'session-1', command: 'review', model: { providerID: 'fixture', id: 'a', variant: 'high' },
  });
  expect(requests).toEqual([
    { method: WS_METHODS.sessionSetModel, params: { sessionId: 'session-1', provider: 'fixture', id: 'a' } },
    { method: WS_METHODS.sessionSetThinkingLevel, params: { sessionId: 'session-1', level: 'high' } },
    { method: WS_METHODS.sessionPrompt, params: { sessionId: 'session-1', text: '/review' } },
  ]);
});

test('shows only the display text while the model receives the assembled prompt', async () => {
  const { client, requests } = recordingClient();
  await sendPiMessage(client, 1, () => 1, {
    id: 'session-1', providerID: 'fixture', text: 'wtf is kafka',
    context: [{ text: 'BTW BOUNDARY' }], displayText: 'wtf is kafka',
  });
  expect(requests[0]?.params.text).toBe('BTW BOUNDARY\n\nwtf is kafka');
  expect(requests[0]?.params.inputDisplay).toEqual({ text: 'wtf is kafka' });
});

test('keeps extracted document text in the edited prompt', async () => {
  const { client, requests } = recordingClient();
  await sendPiMessage(client, 1, () => 1, {
    id: 'session-1', providerID: 'fixture', text: 'Review @report.pdf again',
    context: [{ text: 'File: report.txt\n\nExtracted report contents' }], expectedLeafId: 'entry',
  });
  expect(requests[0]?.params.text).toContain('Extracted report contents');
  expect(requests[0]?.params.text).toContain('Review @report.pdf again');
  expect(requests[0]?.params.expectedLeafId).toBe('entry');
});

test('sends the expected branch even when it is the empty root', async () => {
  const { client, requests } = recordingClient();
  await sendPiMessage(client, 1, () => 1, {
    id: 'session-1', providerID: 'fixture', text: 'Edited', expectedLeafId: null,
  });
  expect(requests).toEqual([
    { method: WS_METHODS.sessionPrompt, params: { sessionId: 'session-1', text: 'Edited', expectedLeafId: null } },
  ]);
});

test('distinguishes sending a steering message from adding one to the queue', async () => {
  const { client, requests } = recordingClient();
  const input = { id: 'session-1', providerID: 'fixture', text: 'Follow up', delivery: 'steer' as const };
  await sendPiMessage(client, 1, () => 1, { ...input, delivery: 'sendQueued' });
  await sendPiMessage(client, 1, () => 1, input);
  expect(requests).toEqual([
    { method: WS_METHODS.sessionSteer, params: { sessionId: 'session-1', text: 'Follow up', submitted: true } },
    { method: WS_METHODS.sessionSteer, params: { sessionId: 'session-1', text: 'Follow up' } },
  ]);
});

describe('sendPiMessage with a leading skill command', () => {
  test('keeps the command first and puts the session reference and request after it', async () => {
    const { client, requests } = recordingClient();

    await sendPiMessage(client, 1, () => 1, {
      id: 'session-1',
      providerID: 'provider-1',
      text: '/skill:review 检查接口',
      context: [{ text: 'session reference' }],
      skills: { names: ['review'], instructionFor: () => 'skill instruction' },
    });

    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe(WS_METHODS.sessionPrompt);
    const text = String(requests[0]?.params.text);
    expect(text.startsWith('/skill:review ')).toBe(true);
    expect(text).toContain('session reference');
    expect(text).toContain('检查接口');
    expect(text.indexOf('session reference')).toBeGreaterThan(text.indexOf('/skill:review'));
    expect(text.indexOf('检查接口')).toBeGreaterThan(text.indexOf('session reference'));
  });

  test('sends the entered command, file mentions and names of accepted images with the model input', async () => {
    const { client, requests } = recordingClient();
    const text = '/skill:review @scripts/a.sh [shot.png]';
    const fileMentions = [{ name: 'scripts/a.sh', path: '/repo/scripts/a.sh' }];
    await sendPiMessage(client, 1, () => 1, {
      id: 'session-1', providerID: 'fixture', text,
      files: [
        { type: 'file', mime: 'text/plain', url: 'file:///repo/scripts/a.sh', fileMentions },
        { type: 'file', mime: 'image/png', filename: 'shot.png', url: 'data:image/png;base64,AQID' },
      ],
    });
    expect(requests[0]?.params).toMatchObject({ text, inputDisplay: { text, fileMentions, imageNames: ['shot.png'] } });
  });

  test('keeps the model instructions out of the display of a session reference', async () => {
    const { client, requests } = recordingClient();
    const text = 'pialo://session/child';
    const context = {
      text: 'The user referenced another Pialo session, "Child" (child).',
      metadata: { pialoContext: { kind: 'session', sessionId: 'child', title: 'Child' } },
    };

    await sendPiMessage(client, 1, () => 1, {
      id: 'session-1',
      providerID: 'provider-1',
      text,
      context: [{ text: 'Internal instruction' }, context],
    });

    expect(requests[0]?.params.text).toBe(`Internal instruction\n\n${context.text}\n\n${text}`);
    expect(requests[0]?.params.inputDisplay).toEqual({ text, contextParts: [{ metadata: context.metadata }] });
  });

  for (const separator of ['\n', '\t', '\u00a0']) {
    test(`does not treat ${JSON.stringify(separator)} as a command separator`, async () => {
      const { client, requests } = recordingClient();

      await sendPiMessage(client, 1, () => 1, {
        id: 'session-1',
        providerID: 'provider-1',
        text: `/skill:review${separator}检查接口`,
        context: [{ text: 'session reference' }],
      });

      const text = String(requests[0]?.params.text);
      expect(text.startsWith('session reference')).toBe(true);
      expect(text).toContain(`/skill:review${separator}检查接口`);
    });
  }

  test('sends a pasted text attachment to the model and keeps only its name in the display', async () => {
    const { client, requests } = recordingClient();
    const content = 'line 1\nline 2';
    const dataUrl = `data:text/plain;base64,${Buffer.from(content).toString('base64')}`;
    const text = '[pasted-context-1.txt]';

    await sendPiMessage(client, 1, () => 1, {
      id: 'session-1',
      providerID: 'fixture',
      text,
      files: [{ type: 'file', mime: 'text/plain', filename: 'pasted-context-1.txt', url: dataUrl }],
    });

    expect(requests[0]?.params.text).toBe(`File: pasted-context-1.txt\n\n${content}\n\n${text}`);
    expect(requests[0]?.params.inputDisplay).toEqual({ text, textAttachmentNames: ['pasted-context-1.txt'] });
  });

  test('opens a renamed PDF from disk after sending it alongside a pasted text attachment', async () => {
    const { client, requests } = recordingClient();
    const text = '查看 [notes.txt] [方案 A-2.pdf]';
    const path = '/project/other/方案 A.pdf';
    const url = (content: string) => 'data:text/plain;base64,' + Buffer.from(content).toString('base64');
    await sendPiMessage(client, 1, () => 1, {
      id: 'session-1', providerID: 'fixture', text,
      files: [
        { type: 'file', mime: 'text/plain', filename: 'notes.txt', url: url('notes') },
        { type: 'file', mime: 'text/plain', filename: '方案 A-2.pdf', url: url('File on disk: ' + path), referencePath: path },
      ],
    });
    const { text: content, inputDisplay } = requests[0].params;
    expect(content).toContain(path);
    expect(inputDisplay?.text).toBe(text);
    const { parts } = userRecord({ role: 'user', timestamp: 1, content, inputDisplay }, 'session-1', 'message');
    const files = parts.filter((part) => part.type === 'file');
    expect(files.map((file) => file.filename)).toEqual(['notes.txt', '方案 A-2.pdf']);
    expect(resolveAttachmentOpenTarget(files[0], files)).toMatchObject({ kind: 'popup', popup: { content: 'notes' } });
    expect(resolveAttachmentOpenTarget(files[1], files)).toEqual({ kind: 'file', path });
  });

  test('does not send an empty file block for a file mention the host reads itself', async () => {
    const { client, requests } = recordingClient();
    const text = 'explain @README.md';
    const fileMentions = [{ name: 'README.md', path: '/repo/README.md' }];

    await sendPiMessage(client, 1, () => 1, {
      id: 'session-1',
      providerID: 'fixture',
      text,
      files: [{
        type: 'file', mime: 'text/plain', filename: 'README.md', url: 'file:///repo/README.md',
        file: new File([], 'README.md', { type: 'text/plain' }), fileMentions,
      }],
    });

    expect(requests[0]?.params.text).toBe(text);
    expect(requests[0]?.params.inputDisplay).toEqual({ fileMentions });
  });

  test('keeps the label of a restored text attachment without duplicating its content', async () => {
    const { client, requests } = recordingClient();
    const text = '[pasted-context-1.txt]';

    await sendPiMessage(client, 1, () => 1, {
      id: 'session-1',
      providerID: 'fixture',
      text,
      context: [{ text: 'File: pasted-context-1.txt\n\nline 1' }],
      files: [{
        type: 'file', mime: 'text/plain', filename: 'pasted-context-1.txt', url: '',
        file: new File([], 'pasted-context-1.txt', { type: 'text/plain' }),
      }],
    });

    expect(requests[0]?.params.text).toBe(`File: pasted-context-1.txt\n\nline 1\n\n${text}`);
    expect(requests[0]?.params.inputDisplay).toEqual({ text, textAttachmentNames: ['pasted-context-1.txt'] });
  });

  test('delivers a companion saved-copy note to the model without duplicating the visible attachment', async () => {
    const { client, requests } = recordingClient();
    const noteText = 'File saved on disk: [notes.txt](/tmp/pialo/notes.txt)\nThe same file is attached to this message.\n';
    const text = 'Check [notes.txt]';
    await sendPiMessage(client, 1, () => 1, {
      id: 'session-1',
      providerID: 'fixture',
      text,
      files: [
        { type: 'file', mime: 'text/plain', filename: 'notes.txt', url: `data:text/plain;base64,${Buffer.from('hello').toString('base64')}` },
        { type: 'file', mime: 'text/plain', filename: 'notes.txt', url: `data:text/plain;x-pialo=path-note;base64,${Buffer.from(noteText).toString('base64')}` },
      ],
    });
    const sent = requests[0]?.params;
    expect(sent?.text).toBe(`${noteText.trimEnd()}\n\nFile: notes.txt\n\nhello\n\n${text}`);
    expect(sent?.inputDisplay).toEqual({ text, textAttachmentNames: ['notes.txt'] });
    const { parts } = userRecord({ role: 'user', timestamp: 1, content: sent?.text ?? '', inputDisplay: sent?.inputDisplay }, 'session-1', 'message');
    const files = parts.filter((part) => part.type === 'file');
    expect(files).toHaveLength(1);
    expect(files[0]?.filename).toBe('notes.txt');
    expect(resolveAttachmentOpenTarget(files[0], files)).toMatchObject({ kind: 'popup', popup: { content: 'hello' } });
  });
});
