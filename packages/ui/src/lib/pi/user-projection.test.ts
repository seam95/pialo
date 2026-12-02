import { describe, expect, test } from 'bun:test';

import { BTW_BOUNDARY_INSTRUCTION, BTW_PROMOTION_NOTICE } from '@/lib/btwInstruction';
import { decodeDataUrlText, resolveAttachmentOpenTarget } from '@/lib/messages/attachmentPreview';
import { buildSkillMentionInstruction } from '@/lib/skillMentionInstruction';

import type { WireUserMessage } from '@pialo/contracts';
import { userRecord } from './user-projection';

const message = (content: string, inputDisplay?: WireUserMessage['inputDisplay']): WireUserMessage => {
  const result: WireUserMessage = { role: 'user', timestamp: 1, content };
  if (inputDisplay) result.inputDisplay = inputDisplay;
  return result;
};

const textOf = (record: ReturnType<typeof userRecord>): string => (
  record.parts[0]?.type === 'text' ? record.parts[0].text : ''
);

describe('userRecord', () => {
  test('shows only what the user typed in a btw prompt stored before display text', () => {
    expect(textOf(userRecord(message(`${BTW_BOUNDARY_INSTRUCTION}\n\nwtf is kafka`), 'session', 'm')))
      .toBe('wtf is kafka');
  });

  test('removes the promotion notice from a promoted btw history', () => {
    expect(textOf(userRecord(message(`${BTW_PROMOTION_NOTICE}\n\ncarry on`), 'session', 'm')))
      .toBe('carry on');
  });

  test('keeps an ordinary prompt unchanged', () => {
    expect(textOf(userRecord(message('wtf is kafka'), 'session', 'm'))).toBe('wtf is kafka');
  });

  test('prefers the display text the host saved for the prompt', () => {
    expect(textOf(userRecord(
      message(`${BTW_BOUNDARY_INSTRUCTION}\n\nwtf is kafka`, { text: 'wtf is kafka' }),
      'session',
      'm',
    ))).toBe('wtf is kafka');
  });

  test('shows a sent text attachment as a file part with its name and restores its content for preview', () => {
    const pasted = '第一段内容\n\n第二段内容';
    const record = userRecord(
      message(`File: pasted-context-1.txt\n\n${pasted}\n\n[pasted-context-1.txt] 这是为什么`, {
        text: '[pasted-context-1.txt] 这是为什么',
        textAttachmentNames: ['pasted-context-1.txt'],
      }),
      'session',
      'm',
    );

    expect(textOf(record)).toBe('[pasted-context-1.txt] 这是为什么');
    const fileParts = record.parts.filter((part) => part.type === 'file');
    expect(fileParts.map((part) => ({ filename: part.filename, mime: part.mime }))).toEqual([
      { filename: 'pasted-context-1.txt', mime: 'text/plain' },
    ]);
    const target = resolveAttachmentOpenTarget(fileParts[0], fileParts);
    expect(target?.kind).toBe('popup');
    if (target?.kind === 'popup') {
      expect(target.popup.title).toBe('pasted-context-1.txt');
      expect(target.popup.content).toBe(pasted);
    }
  });

  test('restores multiple text attachments without leaking surrounding context or skill instructions', () => {
    const skillNote = buildSkillMentionInstruction(['review']) ?? '';
    const content = [
      'Prior context block\n\nFile: first.txt\n\nquoted false header',
      'File: first.txt\n\nalpha\n\nbeta',
      'File: second.txt\n\ngamma',
      skillNote,
      '[first.txt] [second.txt] $review',
    ].join('\n\n');
    const record = userRecord(
      message(content, {
        text: '[first.txt] [second.txt] $review',
        textAttachmentNames: ['first.txt', 'second.txt'],
      }),
      'session',
      'm',
    );

    const fileParts = record.parts.filter((part) => part.type === 'file');
    expect(fileParts.map((part) => ({
      filename: part.filename,
      text: decodeDataUrlText(part.url),
    }))).toEqual([
      { filename: 'first.txt', text: 'alpha\n\nbeta' },
      { filename: 'second.txt', text: 'gamma' },
    ]);
  });

  test('restores text attachment content when preceded by a /skill command and leaves missing payloads empty', () => {
    const withSkill = userRecord(
      message('/skill:review File: notes.txt\n\nhello world\n\n[notes.txt]', {
        text: '/skill:review [notes.txt]',
        textAttachmentNames: ['notes.txt'],
      }),
      'session',
      'm1',
    );
    const skillFiles = withSkill.parts.filter((part) => part.type === 'file');
    expect(decodeDataUrlText(skillFiles[0]?.url ?? '')).toBe('hello world');

    const missing = userRecord(
      message('[ghost.txt]', {
        text: '[ghost.txt]',
        textAttachmentNames: ['ghost.txt'],
      }),
      'session',
      'm2',
    );
    const missingFiles = missing.parts.filter((part) => part.type === 'file');
    expect(missingFiles[0]?.url).toBe('');
  });
});
