import { describe, expect, test } from 'bun:test';

import { parseSlashCommand, planLocalSlashCommand, composerCommandNames } from '../slashCommands';

describe('parseSlashCommand', () => {
    test('reads a bare command', () => {
        expect(parseSlashCommand('/explore')).toEqual({ name: 'explore', argument: '' });
    });

    test('reads a command with an argument', () => {
        expect(parseSlashCommand('/summary rate limiting'))
            .toEqual({ name: 'summary', argument: 'rate limiting' });
    });

    test('leading whitespace is tolerated', () => {
        expect(parseSlashCommand('   /debug')).toEqual({ name: 'debug', argument: '' });
    });

    test('the name is lowercased but the argument keeps its casing', () => {
        expect(parseSlashCommand('/Summary Rate Limiting'))
            .toEqual({ name: 'summary', argument: 'Rate Limiting' });
    });

    test('a multi-line argument is preserved', () => {
        expect(parseSlashCommand('/schedule-task line one\nline two'))
            .toEqual({ name: 'schedule-task', argument: 'line one\nline two' });
    });

    test('ordinary prose is not a command', () => {
        expect(parseSlashCommand('explore the code')).toBeNull();
        expect(parseSlashCommand('see src/a.ts')).toBeNull();
        expect(parseSlashCommand('')).toBeNull();
    });

    test('a bare slash is not a command', () => {
        expect(parseSlashCommand('/')).toBeNull();
        expect(parseSlashCommand('/   ')).toBeNull();
    });
});

describe('composerCommandNames', () => {
    test('keeps the Pialo commands beside the catalog ones', () => {
        const names = composerCommandNames([{ name: 'Review' }, { name: 'skill:brainstorming' }]);

        for (const local of ['undo', 'redo', 'timeline', 'handoff-review', 'compact', 'fork', 'clone', 'btw', 'plan']) {
            expect(names.has(local)).toBe(true);
        }
        expect(names.has('review')).toBe(true);
        expect(names.has('skill:brainstorming')).toBe(true);
    });
});

describe('planLocalSlashCommand', () => {
    test('/fork is a session action that keeps its text as the argument', () => {
        expect(planLocalSlashCommand('/fork try the other approach', 'normal', true, true)).toEqual({
            command: { name: 'fork', argument: 'try the other approach' },
            kind: 'action',
            attachedContext: 'retain',
        });
        expect(planLocalSlashCommand('/fork', 'normal', false, false)).toBeNull();
    });

    test('/clone is an alias of /fork and plans the fork action with its text', () => {
        expect(planLocalSlashCommand('/clone try the other approach', 'normal', true, true)).toEqual({
            command: { name: 'fork', argument: 'try the other approach' },
            kind: 'action',
            attachedContext: 'retain',
        });
        expect(planLocalSlashCommand('/clone', 'normal', false, false)).toBeNull();
    });

    test('other action commands keep their own name', () => {
        expect(planLocalSlashCommand('/compact now', 'normal', false, true)).toEqual({
            command: { name: 'compact', argument: 'now' },
            kind: 'action',
            attachedContext: 'none',
        });
    });

    test('an action command retains an attached inline comment', () => {
        expect(planLocalSlashCommand('/compact', 'normal', true, true)).toEqual({
            command: { name: 'compact', argument: '' },
            kind: 'action',
            attachedContext: 'retain',
        });
    });

    test('/btw sends attached context instead of disabling command parsing', () => {
        expect(planLocalSlashCommand('/btw why?', 'normal', true, true)).toEqual({
            command: { name: 'btw', argument: 'why?' },
            kind: 'prompt',
            attachedContext: 'send',
        });
        expect(planLocalSlashCommand('/btw why?', 'normal', true, false)).toBeNull();
    });

    test('session actions stay on the normal send path for a new-session draft', () => {
        for (const command of ['compact', 'undo', 'redo', 'timeline']) {
            expect(planLocalSlashCommand(`/${command}`, 'normal', false, false)).toBeNull();
        }
    });

    test('shell mode and server-owned commands stay outside local planning', () => {
        expect(planLocalSlashCommand('/compact', 'shell', true, true)).toBeNull();
        expect(planLocalSlashCommand('/project-command', 'normal', true, true)).toBeNull();
    });

    test('/plan handles toggle, idempotent on/off, and prompt mode for both drafts and existing sessions', () => {
        expect(planLocalSlashCommand('/plan', 'normal', false, false)).toEqual({
            command: { name: 'plan', argument: '' },
            kind: 'action',
            attachedContext: 'none',
        });
        expect(planLocalSlashCommand('/plan on', 'normal', true, true)).toEqual({
            command: { name: 'plan', argument: 'on' },
            kind: 'action',
            attachedContext: 'retain',
        });
        expect(planLocalSlashCommand('/plan off', 'normal', false, true)).toEqual({
            command: { name: 'plan', argument: 'off' },
            kind: 'action',
            attachedContext: 'none',
        });
        expect(planLocalSlashCommand('/plan design login flow', 'normal', true, false)).toEqual({
            command: { name: 'plan', argument: 'design login flow' },
            kind: 'prompt',
            attachedContext: 'send',
        });
        expect(planLocalSlashCommand('/plan design login flow', 'normal', false, true)).toEqual({
            command: { name: 'plan', argument: 'design login flow' },
            kind: 'prompt',
            attachedContext: 'none',
        });
        expect(planLocalSlashCommand('/plan', 'shell', false, true)).toBeNull();
    });

    test('the retired prompt commands stay outside local planning', () => {
        for (const command of [
            'summary',
            'workspace-review',
            'plan-feature',
            'schedule-task',
            'catch-up',
            'debug',
            'weigh',
            'explore',
            'craft-goal',
        ]) {
            expect(planLocalSlashCommand(`/${command}`, 'normal', true, true)).toBeNull();
        }
    });
});
