import { describe, expect, test } from 'bun:test';
import type { ExtUiDialogRequest } from '@pialo/contracts';

import { buildConversationRequestSpeechText, buildLeadQuestionSpeechText } from './useConversationRequests';

const t = (key: string, params?: Record<string, string>) => (
    params?.tool ? `${key}:${params.tool}` : key
);

describe('buildConversationRequestSpeechText', () => {
    test('never leaks command arguments, file paths, or toolInput in approval speech', () => {
        const approvalDialog: ExtUiDialogRequest = {
            id: 'dlg_1',
            sessionId: 'ses_1',
            kind: 'confirm',
            purpose: 'approval',
            title: 'Run rm -rf /secret/path',
            message: 'Command: cat /etc/passwd',
            anchor: {
                toolCallId: 'tc_1',
                toolInput: { command: 'rm -rf /secret/path', token: 'sk-123' },
            },
        };
        const text = buildConversationRequestSpeechText(
            {
                permissions: [{ action: 'bash' }],
                dialogs: [approvalDialog],
                forms: [],
                questions: [],
            },
            t,
        );
        expect(text).toContain('chat.permissionCard.title');
        expect(text).toContain('chat.permissionCard.summary.shell');
        expect(text).not.toContain('rm -rf');
        expect(text).not.toContain('/secret/path');
        expect(text).not.toContain('/etc/passwd');
        expect(text).not.toContain('sk-123');
    });

    test('strips fenced code and urls from non-approval dialogs', () => {
        const dialog: ExtUiDialogRequest = {
            id: 'dlg_2',
            sessionId: 'ses_1',
            kind: 'select',
            purpose: 'prompt',
            title: 'Pick target https://internal.example/secret ```bash\necho hi\n```',
            options: ['Staging', 'Production'],
        };
        const text = buildConversationRequestSpeechText(
            { permissions: [], dialogs: [dialog], forms: [], questions: [] },
            t,
        );
        expect(text).toBe('Pick target\nStaging\nProduction');
    });

    test('reads lead decision question and options without code blocks or urls', () => {
        const text = buildLeadQuestionSpeechText({
            question: 'Deploy now? https://internal.example/run ```sh\necho secret\n```',
            options: ['Yes', 'Wait'],
        });
        expect(text).toBe('Deploy now?\nYes\nWait');
    });
});
