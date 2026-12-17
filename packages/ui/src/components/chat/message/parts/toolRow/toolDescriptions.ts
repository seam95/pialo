import { getToolMetadata } from '@/lib/toolHelpers';
import type { ToolInput, ToolPart as ToolPartType, ToolState as ToolStateUnion } from '@/lib/pi/model';
import { useI18n, type I18nKey } from '@/lib/i18n';
import {
    isTodoWriteTool,
    isPialoTool,
    normalizeToolName,
    readToolLineRange,
    subagentAgent,
    subagentName,
    toolDescription,
    type ToolDescription,
} from '@/lib/pi/tools';
import { getRelativePath } from './toolPaths';

export const getToolDescriptionPath = (part: ToolPartType, state: ToolStateUnion, currentDirectory: string): string | null => {
    const metadata = 'metadata' in state ? state.metadata : undefined;
    const described = toolDescription(part.tool, state.input, metadata);
    if (described?.kind !== 'path') {
        return null;
    }
    return getRelativePath(described.value, currentDirectory);
};

export const getReadLineRange = (part: ToolPartType, state: ToolStateUnion): string | null => {
    if (normalizeToolName(part.tool) !== 'read') return null;
    return readToolLineRange(state.input);
};

type DescriptionTranslate = ReturnType<typeof useI18n>['t'];

const SUBAGENT_STATUS_KEYS = new Map<string, I18nKey>([
    ['queued', 'chat.toolPart.subagentStatus.queued'],
    ['running', 'chat.toolPart.subagentStatus.running'],
    ['completed', 'chat.toolPart.subagentStatus.completed'],
    ['failed', 'chat.toolPart.subagentStatus.failed'],
    ['stopped', 'chat.toolPart.subagentStatus.stopped'],
]);

const TOOL_DISPLAY_NAME_KEYS = new Map<string, I18nKey>([
    ['read', 'chat.toolPart.name.read'],
    ['write', 'chat.toolPart.name.write'],
    ['edit', 'chat.toolPart.name.edit'],
    ['patch', 'chat.toolPart.name.patch'],
    ['shell', 'chat.toolPart.name.shell'],
    ['bash', 'chat.toolPart.name.shell'],
    ['background_command', 'chat.toolPart.background.name'],
    ['execute', 'chat.toolPart.name.execute'],
    ['codemode', 'chat.toolPart.name.execute'],
    ['grep', 'chat.toolPart.name.grep'],
    ['glob', 'chat.toolPart.name.glob'],
    ['find', 'chat.toolPart.name.glob'],
    ['ls', 'chat.toolPart.name.ls'],
    ['subagent', 'chat.toolPart.name.subagent'],
    ['agent', 'chat.toolPart.name.subagent'],
    ['subagent_result', 'chat.toolPart.name.subagentResult'],
    ['get_subagent_result', 'chat.toolPart.name.subagentResult'],
    ['subagent_send', 'chat.toolPart.name.subagentSend'],
    ['subagent_list', 'chat.toolPart.name.subagentList'],
    ['subagent_stop', 'chat.toolPart.name.subagentStop'],
    ['webfetch', 'chat.toolPart.name.webfetch'],
    ['websearch', 'chat.toolPart.name.websearch'],
    ['codesearch', 'chat.toolPart.name.codesearch'],
    ['skill', 'chat.toolPart.name.skill'],
    ['question', 'chat.toolPart.name.question'],
    ['ask_user_question', 'chat.toolPart.name.question'],
    ['enter_worktree', 'chat.toolPart.name.enterWorktree'],
    ['integrate_worktree', 'chat.toolPart.name.integrateWorktree'],
]);

const describeTool = (described: ToolDescription | null, currentDirectory: string, t: DescriptionTranslate, namespace?: string): string => {
    if (!described) return '';
    switch (described.kind) {
        case 'path':
            return getRelativePath(described.value, currentDirectory);
        case 'text':
            return described.value;
        case 'questions':
            return t('chat.toolPart.questionsAsked', { count: described.count });
        case 'files':
            return t('chat.toolPart.filesCount', { count: described.count });
        case 'subagentResult': {
            const statusKey = described.status ? SUBAGENT_STATUS_KEYS.get(described.status) : undefined;
            const statusText = statusKey ? t(statusKey) : described.status;
            return [described.target, statusText].filter(Boolean).join(' · ');
        }
        case 'tools': {
            const counts = new Map<string, number>();
            const add = (label: string, count: number) => counts.set(label, (counts.get(label) ?? 0) + count);
            for (const { name, count, actions } of described.calls) {
                if (isPialoTool(name) && namespace && actions.length > 0) actions.forEach(({ action, count: times }) => add(action, times));
                else if (isPialoTool(name)) add(getToolMetadata(name).displayName, count);
                else add(namespace && name.toLowerCase().startsWith(`${namespace}.`) ? name.slice(namespace.length + 1) : name, count);
            }
            const named = [...counts]
                .map(([name, count]) => (count > 1 ? `${name} \u00d7${count}` : name))
                .join(', ');
            return described.overflow > 0
                ? `${named}, ${t('chat.toolPart.moreToolCalls', { count: described.overflow })}`
                : named;
        }
    }
};

const SYNTHETIC_SUBAGENT_AGENT = 'subagent';

export const subagentRowTitle = (input: ToolInput | undefined, liveRole: string | undefined): string | undefined => {
    const agent = subagentAgent(input);
    if (agent && agent !== SYNTHETIC_SUBAGENT_AGENT) return agent;
    const name = subagentName(input);
    return name ?? (liveRole?.trim() || undefined);
};

export const toolDisplayName = (toolName: string, t: DescriptionTranslate): string => {
    if (isTodoWriteTool(toolName)) return t('chat.workStatus.section.tasks');
    const normalized = normalizeToolName(toolName);
    const key = TOOL_DISPLAY_NAME_KEYS.get(normalized);
    return key ? t(key) : getToolMetadata(toolName).displayName;
};

export const getToolDescription = (part: ToolPartType, state: ToolStateUnion, currentDirectory: string, t: DescriptionTranslate, namespace?: string): string => {
    const metadata = 'metadata' in state ? state.metadata : undefined;
    return describeTool(toolDescription(part.tool, state.input, metadata), currentDirectory, t, namespace);
};
