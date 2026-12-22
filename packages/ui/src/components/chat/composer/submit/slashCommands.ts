export interface ParsedSlashCommand {
    name: string;
    argument: string;
}

export type LocalSlashCommandPlan = {
    command: ParsedSlashCommand;
    kind: 'action' | 'prompt';
    attachedContext: 'none' | 'retain' | 'send';
};

const LOCAL_ACTION_COMMANDS = new Set([
    'undo',
    'redo',
    'timeline',
    'handoff-review',
    'compact',
    'fork',
    'clone',
]);

const LOCAL_COMMAND_NAMES: ReadonlySet<string> = new Set([...LOCAL_ACTION_COMMANDS, 'btw', 'plan']);

export const composerCommandNames = (commands: readonly { name: string }[]): Set<string> => {
    const names = new Set(LOCAL_COMMAND_NAMES);
    for (const command of commands) names.add(command.name.toLowerCase());
    return names;
};

const canonicalActionName = (name: string): string => (name === 'clone' ? 'fork' : name);

export function parseSlashCommand(text: string): ParsedSlashCommand | null {
    const trimmed = text.trimStart();
    if (!trimmed.startsWith('/')) return null;

    const withoutSlash = trimmed.slice(1);
    const name = withoutSlash.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
    if (!name) return null;

    return {
        name,
        argument: withoutSlash.slice(name.length).trim(),
    };
}

export function planLocalSlashCommand(
    text: string,
    inputMode: 'normal' | 'shell' | undefined,
    hasAttachedContext: boolean,
    hasSession: boolean,
): LocalSlashCommandPlan | null {
    if (inputMode !== 'normal') return null;
    const command = parseSlashCommand(text);
    if (!command) return null;

    if (command.name === 'plan') {
        const arg = command.argument.trim().toLowerCase();
        if (arg === '' || arg === 'on' || arg === 'off') {
            return {
                command: { name: 'plan', argument: arg },
                kind: 'action',
                attachedContext: hasAttachedContext ? 'retain' : 'none',
            };
        }
        return {
            command,
            kind: 'prompt',
            attachedContext: hasAttachedContext ? 'send' : 'none',
        };
    }

    if (LOCAL_ACTION_COMMANDS.has(command.name)) {
        if (!hasSession) return null;

        return {
            command: { ...command, name: canonicalActionName(command.name) },
            kind: 'action',
            attachedContext: hasAttachedContext ? 'retain' : 'none',
        };
    }

    if (command.name === 'btw') {
        if (!hasSession) return null;

        return {
            command,
            kind: 'prompt',
            attachedContext: hasAttachedContext ? 'send' : 'none',
        };
    }

    return null;
}
