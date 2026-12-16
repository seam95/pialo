import { describe, expect, test } from 'vitest';

import { promptMessageParams, readPromptDisplayEntry } from './prompt-display.js';

describe('prompt display', () => {
    test('keeps paths aligned with attachment labels in a saved prompt', () => {
        const display = {
            text: '[notes.txt] [方案-2.pdf]',
            textAttachmentNames: ['notes.txt', '方案-2.pdf'],
            textAttachmentPaths: [null, '/other/方案.pdf'],
        };
        const { inputDisplay } = promptMessageParams.parse({ sessionId: 's', text: 'review', inputDisplay: display });
        expect(readPromptDisplayEntry({
            type: 'custom', id: 'display', parentId: null, timestamp: new Date(1).toISOString(),
            customType: 'pialo:prompt-display', data: { timestamp: 1, display: inputDisplay },
        }, 1)).toEqual(display);
    });

    test('keeps the names of text attachments carried with a prompt', () => {
        const parsed = promptMessageParams.parse({
            sessionId: 'session-1',
            text: 'File: pasted-context-1.txt\n\nhello\n\n[pasted-context-1.txt]',
            inputDisplay: { text: '[pasted-context-1.txt]', textAttachmentNames: ['pasted-context-1.txt'] },
        });

        expect(parsed.inputDisplay).toEqual({
            text: '[pasted-context-1.txt]',
            textAttachmentNames: ['pasted-context-1.txt'],
        });
    });
});
