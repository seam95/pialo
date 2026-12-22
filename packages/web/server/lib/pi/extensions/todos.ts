import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type {
  BeforeAgentStartEventResult,
  ContextEvent,
  ContextEventResult,
  SessionEntry,
  SessionStartEvent,
  SessionTreeEvent,
  TurnEndEvent,
  TurnEndEventResult,
} from '@earendil-works/pi-coding-agent';
import type { SessionTodoItem, SessionTodoScope } from '@pialo/contracts';

import {
  buildTodoCarryoverText,
  buildTodoReminderText,
  countTurnsSinceTodoActivity,
  deriveTodosFromBranch,
  TODO_CARRYOVER_CUSTOM_TYPE,
  TODO_REMINDER_CUSTOM_TYPE,
  TODO_REMINDER_TURNS_BETWEEN,
  TODO_REMINDER_TURNS_SINCE_WRITE,
  TODO_WRITE_TOOL_NAME,
  todosNeedCompactionCarryover,
} from '../todos/branch.js';
import type { SessionTodoService } from '../todos/store.js';
import { registerSessionTodoTools, SESSION_TODO_TOOLS, type TodoToolApi } from '../todos/tools.js';
import { applyToolSettingGate, type ToolGateContext, type ToolLoadoutApi } from './tool-setting-gate.js';

const TODOS_TOOLS_ENTRY = 'pialo-todos-tools';

export interface TodosStartEvent {
  systemPromptOptions: {
    selectedTools: string[];
    skills?: Array<{ name: string }>;
    sections: Record<string, string>;
  };
}

export interface TodosExtensionApi extends ToolLoadoutApi {
  registerTool(tool: Parameters<TodoToolApi['registerTool']>[0]): void;
  on(event: 'before_agent_start', handler: (event: TodosStartEvent, ctx: ToolGateContext) => Promise<BeforeAgentStartEventResult | undefined>): void;
  on(event: 'turn_end', handler: (event: TurnEndEvent, ctx: ToolGateContext) => Promise<TurnEndEventResult | undefined>): void;
  on(event: 'context', handler: (event: ContextEvent, ctx: ToolGateContext) => Promise<ContextEventResult | undefined>): void;
  on(event: 'session_tree', handler: (event: SessionTreeEvent, ctx: ToolGateContext) => Promise<void>): void;
  on(event: 'session_start', handler: (event: SessionStartEvent, ctx: ToolGateContext) => Promise<void>): void;
}

export interface TodosExtensionDependencies {
  scope: SessionTodoScope;
  todoService: SessionTodoService;
  isEnabled?: () => Promise<boolean>;
  isInPlanMode?: () => boolean;
  log?: { warn: (message: string, error?: Error) => void };
}

const reminderFor = (branch: readonly SessionEntry[]): BeforeAgentStartEventResult | undefined => {
  const counts = countTurnsSinceTodoActivity(branch);
  if (counts.turnsSinceLastTodoWrite < TODO_REMINDER_TURNS_SINCE_WRITE) return undefined;
  if (counts.turnsSinceLastReminder < TODO_REMINDER_TURNS_BETWEEN) return undefined;
  return {
    message: {
      customType: TODO_REMINDER_CUSTOM_TYPE,
      display: false,
      content: buildTodoReminderText(deriveTodosFromBranch(branch)),
    },
  };
};

// SAFETY: Pi's custom message is part of AgentMessage, and every field here matches the custom message shape.
const carryoverMessage = (todos: readonly SessionTodoItem[]): AgentMessage => ({
  role: 'custom',
  customType: TODO_CARRYOVER_CUSTOM_TYPE,
  content: buildTodoCarryoverText(todos),
  display: false,
  timestamp: Date.now(),
}) as AgentMessage;

const withCarryover = (messages: readonly AgentMessage[], todos: readonly SessionTodoItem[]): ContextEventResult | undefined => {
  let compactionIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === 'compactionSummary') {
      compactionIndex = index;
      break;
    }
  }
  if (compactionIndex === -1) return undefined;
  const following = messages.slice(compactionIndex + 1);
  if (following.some((message) => message.role === 'custom' && message.customType === TODO_CARRYOVER_CUSTOM_TYPE)) return undefined;
  return { messages: [...messages.slice(0, compactionIndex + 1), carryoverMessage(todos), ...following] };
};

export const createTodosExtension = (dependencies: TodosExtensionDependencies) =>
  (pi: TodosExtensionApi): void => {
    const enabled = () => dependencies.isEnabled?.() ?? Promise.resolve(true);
    const toolActive = () => pi.getActiveTools().includes(TODO_WRITE_TOOL_NAME);

    registerSessionTodoTools(pi, { scope: dependencies.scope, todoService: dependencies.todoService, isEnabled: enabled });

    pi.on('before_agent_start', async (event, ctx) => {
      delete event.systemPromptOptions.sections['pialo-todos'];
      const on = await enabled();
      try {
        const gate: Parameters<typeof applyToolSettingGate>[3] = {
          enabled: Promise.resolve(on),
          toolNames: SESSION_TODO_TOOLS,
          entryType: TODOS_TOOLS_ENTRY,
        };
        if (dependencies.isInPlanMode) gate.skipRestore = dependencies.isInPlanMode;
        await applyToolSettingGate(pi, event, ctx, gate);
      } catch (error) {
        dependencies.log?.warn('Session todo tool gate failed', error instanceof Error ? error : new Error(String(error)));
        return undefined;
      }
      if (dependencies.isInPlanMode?.() === true) return undefined;
      if (!on || !event.systemPromptOptions.selectedTools.includes(TODO_WRITE_TOOL_NAME)) return undefined;
      return reminderFor(ctx.sessionManager.getBranch());
    });

    pi.on('turn_end', async (event, ctx) => {
      const branch = ctx.sessionManager.getBranch();
      const wroteTodos = event.toolResults.some((result) => (
        result.toolName === TODO_WRITE_TOOL_NAME
        || (result.nestedCalls?.calls ?? []).some((call) => call.name === TODO_WRITE_TOOL_NAME)
      ));
      if (wroteTodos) {
        try {
          await dependencies.todoService.syncFromBranch(dependencies.scope, branch);
        } catch (error) {
          dependencies.log?.warn('Session todo sync failed', error instanceof Error ? error : new Error(String(error)));
        }
      }
      if (event.outcome !== 'completed' || event.toolResults.length === 0) return undefined;
      if (dependencies.isInPlanMode?.() === true) return undefined;
      if (!(await enabled()) || !toolActive()) return undefined;
      const reminder = reminderFor(branch);
      if (!reminder?.message) return undefined;
      return { entries: [{ type: 'custom_message', ...reminder.message }] };
    });

    pi.on('context', async (event, ctx) => {
      if (dependencies.isInPlanMode?.() === true) return undefined;
      if (!(await enabled()) || !toolActive()) return undefined;
      const todos = todosNeedCompactionCarryover(ctx.sessionManager.getBranch());
      return todos === null ? undefined : withCarryover(event.messages, todos);
    });

    pi.on('session_tree', async (_event, ctx) => {
      await dependencies.todoService.syncFromBranch(dependencies.scope, ctx.sessionManager.getBranch());
    });

    pi.on('session_start', async (_event, ctx) => {
      try {
        await dependencies.todoService.syncFromBranch(dependencies.scope, ctx.sessionManager.getBranch());
      } catch (error) {
        dependencies.log?.warn('Session todo sync failed', error instanceof Error ? error : new Error(String(error)));
      }
    });
  };
