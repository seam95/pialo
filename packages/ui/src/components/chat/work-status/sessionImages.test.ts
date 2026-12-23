import { describe, expect, test } from 'bun:test';

import type { AssistantMessage, FilePart, Message, TextPart, ToolPart, UserMessage } from '@/lib/pi/model';
import { collectSessionImages, isSameSessionImageList } from './sessionImages';

const SESSION_ID = 'ses_images';
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const PI_URL_A = `/api/pi/images/session-a/${HASH_A}`;
const PI_URL_B = `/api/pi/images/session-a/${HASH_B}`;
const DATA_PNG = 'data:image/png;base64,iVBORw0KGgo=';
const DATA_WEBP = 'data:image/webp;base64,UklGRh4AAABXRUJQ';

const userMessage = (id: string): UserMessage => ({
  id,
  sessionID: SESSION_ID,
  role: 'user',
  time: { created: 1 },
});

const assistantMessage = (id: string): AssistantMessage => ({
  id,
  sessionID: SESSION_ID,
  role: 'assistant',
  time: { created: 2, completed: 3 },
  agent: 'default',
  providerID: 'test',
  modelID: 'test-model',
});

const filePart = (messageID: string, id: string, mime: string, url: string, filename?: string): FilePart => ({
  id,
  sessionID: SESSION_ID,
  messageID,
  type: 'file',
  mime,
  url,
  filename,
});

const textPart = (messageID: string, id: string, text: string): TextPart => ({
  id,
  sessionID: SESSION_ID,
  messageID,
  type: 'text',
  text,
});

const toolPartWithAttachments = (messageID: string, id: string, attachments: FilePart[]): ToolPart => ({
  id,
  sessionID: SESSION_ID,
  messageID,
  type: 'tool',
  callID: `call_${id}`,
  tool: 'image_gen',
  state: {
    status: 'completed',
    input: {},
    output: 'ok',
    time: { start: 1, end: 2 },
    attachments,
  },
});

describe('collectSessionImages', () => {
  test('extracts file, tool attachment, inline data, and local markdown images in newest-first order', () => {
    const messages: Message[] = [
      userMessage('m1'),
      assistantMessage('m2'),
      assistantMessage('m3'),
    ];
    const partsByMessageId = {
      m1: [
        filePart('m1', 'p1', 'image/png', PI_URL_A, 'prompt.png'),
        filePart('m1', 'p2', 'application/pdf', 'data:application/pdf;base64,AAAA', 'doc.pdf'),
      ],
      m2: [
        toolPartWithAttachments('m2', 't1', [
          filePart('m2', 'a1', 'image/webp', DATA_WEBP, 'generated.webp'),
          filePart('m2', 'a2', 'text/plain', 'data:text/plain;base64,SGk=', 'note.txt'),
        ]),
      ],
      m3: [
        textPart(
          'm3',
          'x1',
          `Look ![diagram](${DATA_PNG}) and ![chart](./out/chart.png "title") and ![win](<C:\\shots\\ui.png>)`,
        ),
      ],
    };

    const items = collectSessionImages(messages, partsByMessageId, '/repo');
    expect(items.map((item) => ({
      messageId: item.messageId,
      url: item.url,
      filename: item.filename,
      sourceKind: item.sourceKind,
      localSource: item.localSource,
    }))).toEqual([
      {
        messageId: 'm3',
        url: 'local:C:\\shots\\ui.png',
        filename: 'win',
        sourceKind: 'local-markdown',
        localSource: 'C:\\shots\\ui.png',
      },
      {
        messageId: 'm3',
        url: 'local:./out/chart.png',
        filename: 'chart',
        sourceKind: 'local-markdown',
        localSource: './out/chart.png',
      },
      {
        messageId: 'm3',
        url: DATA_PNG,
        filename: 'diagram',
        sourceKind: 'inline',
        localSource: undefined,
      },
      {
        messageId: 'm2',
        url: DATA_WEBP,
        filename: 'generated.webp',
        sourceKind: 'inline',
        localSource: undefined,
      },
      {
        messageId: 'm1',
        url: PI_URL_A,
        filename: 'prompt.png',
        sourceKind: 'pi',
        localSource: undefined,
      },
    ]);
  });

  test('ignores fenced code, inline code, remote URLs, and disallowed schemes', () => {
    const messages: Message[] = [assistantMessage('m1')];
    const partsByMessageId = {
      m1: [
        textPart(
          'm1',
          'x1',
          [
            '```md',
            `![fenced](${DATA_PNG})`,
            '```',
            '~~~md',
            '![tilde](./hidden.png)',
            '~~~',
            'Inline `![code](./inline.png)` ignored.',
            '![remote](https://example.com/a.png)',
            '![proto](//example.com/b.png)',
            '![file](file:///etc/passwd)',
            '![js](javascript:alert(1))',
            '![incomplete](streamdown:incomplete-image)',
            '![valid](./visible.png)',
          ].join('\n'),
        ),
      ],
    };

    const items = collectSessionImages(messages, partsByMessageId, '/repo');
    expect(items.map((item) => item.localSource)).toEqual(['./visible.png']);

    const withoutDir = collectSessionImages(messages, partsByMessageId, null);
    expect(withoutDir).toEqual([]);
  });

  test('deduplicates by URL while keeping the newest message reference', () => {
    const messages: Message[] = [
      userMessage('m1'),
      assistantMessage('m2'),
    ];
    const partsByMessageId = {
      m1: [filePart('m1', 'p1', 'image/png', PI_URL_A, 'old.png')],
      m2: [
        filePart('m2', 'p2', 'image/png', PI_URL_B, 'other.png'),
        filePart('m2', 'p3', 'image/png', PI_URL_A, 'new.png'),
      ],
    };

    const items = collectSessionImages(messages, partsByMessageId, '/repo');
    expect(items.map((item) => ({ messageId: item.messageId, url: item.url, filename: item.filename }))).toEqual([
      { messageId: 'm2', url: PI_URL_A, filename: 'new.png' },
      { messageId: 'm2', url: PI_URL_B, filename: 'other.png' },
    ]);
  });

  test('compares image lists structurally with isSameSessionImageList', () => {
    const a = [{ id: 'm1:a', url: PI_URL_A, messageId: 'm1', filename: 'a.png', mimeType: 'image/png', sourceKind: 'pi' as const }];
    const b = [{ id: 'm1:a', url: PI_URL_A, messageId: 'm1', filename: 'a.png', mimeType: 'image/png', sourceKind: 'pi' as const }];
    const c = [{ id: 'm2:a', url: PI_URL_A, messageId: 'm2', filename: 'a.png', mimeType: 'image/png', sourceKind: 'pi' as const }];
    expect(isSameSessionImageList(a, b)).toBe(true);
    expect(isSameSessionImageList(a, c)).toBe(false);
    expect(isSameSessionImageList(a, [])).toBe(false);
  });
});
