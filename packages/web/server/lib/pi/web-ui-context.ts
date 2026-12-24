import { randomUUID } from 'node:crypto';

import type {
  AgentSession,
  ExtensionUIContext,
  ExtensionUIDialogOptions,
  ExtensionWidgetOptions,
  Theme,
} from '@earendil-works/pi-coding-agent';
import type {
  ExtUiDialogAnchor,
  ExtUiDialogRequest,
  ExtUiRequest,
  ExtUiResponse,
  WireJson,
} from '@pialo/contracts';

import { isRecord, isString } from '../shared/object-guards.js';
import { plainTextTheme } from './plain-text-theme.js';

const ANSI_PATTERN = new RegExp(String.raw`\u001B(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007]*(?:\u0007|\u001B\\))`, 'g');
const TOOL_INPUT_LIMIT = 64 * 1024;

type PendingResolution = (value: string | boolean | null, reason?: string) => void;

type DialogBody =
  | { kind: 'select'; title: string; message?: string; options: string[]; anchor?: ExtUiDialogAnchor; purpose?: 'approval' | 'prompt' }
  | { kind: 'confirm'; title: string; message: string; anchor?: ExtUiDialogAnchor; purpose?: 'approval' | 'prompt' }
  | { kind: 'input'; title: string; placeholder?: string; anchor?: ExtUiDialogAnchor; purpose?: 'approval' | 'prompt' }
  | { kind: 'editor'; title: string; prefill?: string; anchor?: ExtUiDialogAnchor; purpose?: 'approval' | 'prompt' };

type DialogDraft = DialogBody & { sessionId: string };

type PushDraft =
  | { kind: 'notify'; message: string; level: 'info' | 'warning' | 'error' }
  | { kind: 'setStatus'; key: string; text: string | null }
  | { kind: 'setWidget'; key: string; content: string[] | null; placement?: 'aboveEditor' | 'belowEditor' }
  | { kind: 'setTitle'; title: string }
  | { kind: 'setEditorText' | 'pasteToEditor'; text: string };

interface PendingDialog {
  request: ExtUiDialogRequest;
  rawOptions?: string[];
  displayedOptions?: string[];
  resolve: PendingResolution;
  timer: ReturnType<typeof setTimeout> | null;
  detach: () => void;
}

export interface ExtUiNotifyInterceptor {
  (sessionId: string, message: string, level: 'info' | 'warning' | 'error'): boolean;
}

export interface WebUiRuntimeOptions {
  publish: (request: ExtUiRequest) => void;
  notifyState: (sessionId: string) => void;
  notify?: ExtUiNotifyInterceptor;
  hasUI?: boolean;
  hasConnectedClient?: () => boolean;
}

export interface WebUiSessionInput {
  sessionId: string;
  session: AgentSession;
  projectToolInput: (value: WireJson) => WireJson;
}

export interface ToolCallSelectionResult {
  choice: string | undefined;
  reason?: string;
}

export interface ToolCallDialog {
  selectForToolCall: (
    anchor: ExtUiDialogAnchor,
    title: string,
    options: string[],
    opts?: ExtensionUIDialogOptions,
  ) => Promise<string | undefined>;
  selectForToolCallWithReason: (
    anchor: ExtUiDialogAnchor,
    title: string,
    options: string[],
    opts?: ExtensionUIDialogOptions,
  ) => Promise<ToolCallSelectionResult>;
}

export interface SelectWithMessage {
  (title: string, message: string, options: string[], opts?: ExtensionUIDialogOptions): Promise<string | undefined>;
}

export interface WebUiSessionContext {
  uiContext: ExtensionUIContext;
  toolCallDialog: ToolCallDialog;
  selectWithMessage: SelectWithMessage;
  pending: () => ExtUiDialogRequest | null;
  cancelAll: () => void;
}

export interface WebUiRuntime {
  attachSession: (input: WebUiSessionInput) => WebUiSessionContext;
  reply: (response: ExtUiResponse) => { ok: true };
  cancelSession: (sessionId: string) => void;
  pendingFor: (sessionId: string) => ExtUiDialogRequest | null;
  pendingCount: () => number;
}

export function stripAnsi(value: string): string {
  return value.replace(ANSI_PATTERN, '');
}

function rawOptionOf(
  dialog: PendingDialog,
  displayed: string | boolean | null,
): string | undefined {
  if (!isString(displayed)) return undefined;
  const index = dialog.displayedOptions?.indexOf(displayed) ?? -1;
  if (index < 0) return undefined;
  return dialog.rawOptions?.[index];
}

function soleRunningToolCall(session: AgentSession): ExtUiDialogAnchor | null {
  const pendingCalls = session.agent.state.pendingToolCalls;
  if (pendingCalls.size !== 1) return null;
  const toolCallId = [...pendingCalls][0];
  if (toolCallId === undefined) return null;
  const messages = session.messages;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    // SAFETY: AgentMessage variants are JSON objects; the view reads only the assistant fields it guards below.
    const view = message as { role?: string; content?: WireJson[] };
    if (view.role !== 'assistant' || !Array.isArray(view.content)) continue;
    for (const block of view.content) {
      if (!isRecord(block) || block.type !== 'toolCall' || block.id !== toolCallId) continue;
      const anchor: ExtUiDialogAnchor = { toolCallId };
      if (isRecord(block.arguments)) {
        // SAFETY: tool call arguments are a JSON object; the value is projected before it crosses the wire.
        anchor.toolInput = block.arguments as Record<string, WireJson>;
      }
      return anchor;
    }
  }
  return { toolCallId };
}

function projectAnchor(
  anchor: ExtUiDialogAnchor,
  projectToolInput: (value: WireJson) => WireJson,
): ExtUiDialogAnchor {
  const projected: ExtUiDialogAnchor = {};
  if (anchor.toolCallId !== undefined) projected.toolCallId = anchor.toolCallId;
  if (anchor.toolInput !== undefined) {
    const serialized = JSON.stringify(anchor.toolInput);
    if (serialized.length <= TOOL_INPUT_LIMIT) {
      // SAFETY: the image projection keeps the JSON object shape of the tool input.
      projected.toolInput = projectToolInput(anchor.toolInput) as Record<string, WireJson>;
    }
  }
  return projected;
}

export function createWebUiRuntime(options: WebUiRuntimeOptions): WebUiRuntime {
  const hasUI = options.hasUI !== false;
  const hasConnectedClient = options.hasConnectedClient ?? (() => true);
  const pending = new Map<string, PendingDialog>();
  const sessionPending = new Map<string, Set<string>>();

  const track = (sessionId: string, id: string) => {
    const set = sessionPending.get(sessionId) ?? new Set<string>();
    set.add(id);
    sessionPending.set(sessionId, set);
  };

  const untrack = (sessionId: string, id: string) => {
    const set = sessionPending.get(sessionId);
    if (!set) return;
    set.delete(id);
    if (set.size === 0) sessionPending.delete(sessionId);
  };

  const dismiss = (dialog: PendingDialog, value: string | boolean | null, announce: boolean, reason?: string) => {
    if (dialog.timer !== null) clearTimeout(dialog.timer);
    dialog.detach();
    pending.delete(dialog.request.id);
    untrack(dialog.request.sessionId, dialog.request.id);
    if (announce) {
      options.publish({ id: dialog.request.id, sessionId: dialog.request.sessionId, kind: 'dismiss' });
    }
    options.notifyState(dialog.request.sessionId);
    dialog.resolve(value, reason);
  };

  const bridgeDialog = <Result = string | boolean | undefined>(
    request: DialogDraft,
    resolveValue: (value: string | boolean | null, dialog: PendingDialog, reason?: string) => Result,
    opts?: ExtensionUIDialogOptions,
  ): Promise<Result> => new Promise((resolve) => {
    const id = randomUUID();
    let settled = false;
    const dialog: PendingDialog = {
      // SAFETY: adding the generated id completes the dialog contract without changing its variant.
      request: { ...request, id } as ExtUiDialogRequest,
      resolve: (value, reason) => {
        if (settled) return;
        settled = true;
        resolve(resolveValue(value, dialog, reason));
      },
      timer: null,
      detach: () => {},
    };
    if (request.kind === 'select') {
      const rawOptions = request.options.filter((option): option is string => isString(option));
      dialog.rawOptions = rawOptions;
      dialog.displayedOptions = rawOptions.map(stripAnsi);
      // SAFETY: the request stays the same select variant; only display text is stripped.
      dialog.request = {
        ...dialog.request,
        title: stripAnsi(request.title),
        options: dialog.displayedOptions,
      } as ExtUiDialogRequest;
      if (request.message !== undefined) {
        // SAFETY: the select variant gains its optional display message from the same draft.
        dialog.request = { ...dialog.request, message: stripAnsi(request.message) } as ExtUiDialogRequest;
      }
    } else if (request.kind === 'confirm') {
      // SAFETY: the request stays the same confirm variant; only display text is stripped.
      dialog.request = {
        ...dialog.request,
        title: stripAnsi(request.title),
        message: stripAnsi(request.message),
      } as ExtUiDialogRequest;
    } else {
      // SAFETY: the request stays the same input or editor variant; only its title is stripped.
      dialog.request = { ...dialog.request, title: stripAnsi(request.title) } as ExtUiDialogRequest;
    }
    pending.set(id, dialog);
    track(request.sessionId, id);
    if (opts?.timeout !== undefined) {
      dialog.timer = setTimeout(() => {
        if (pending.get(id) === dialog) dismiss(dialog, null, true);
      }, opts.timeout);
      dialog.timer.unref?.();
    }
    if (opts?.signal) {
      const onAbort = () => {
        if (pending.get(id) === dialog) dismiss(dialog, null, true);
      };
      if (opts.signal.aborted) {
        onAbort();
        return;
      }
      opts.signal.addEventListener('abort', onAbort, { once: true });
      dialog.detach = () => opts.signal?.removeEventListener('abort', onAbort);
    }
    options.publish(dialog.request);
    options.notifyState(request.sessionId);
  });

  const notify = (
    sessionId: string,
    message: string,
    type: 'info' | 'warning' | 'error',
  ): void => {
    if (options.notify?.(sessionId, message, type) === true) return;
    options.publish({
      id: randomUUID(),
      sessionId,
      kind: 'notify',
      message: stripAnsi(message),
      level: type,
    });
  };

  const pendingFor = (sessionId: string): ExtUiDialogRequest | null => {
    for (const id of sessionPending.get(sessionId) ?? []) {
      const dialog = pending.get(id);
      if (dialog) return dialog.request;
    }
    return null;
  };

  const cancelSession = (sessionId: string): void => {
    for (const id of [...(sessionPending.get(sessionId) ?? [])]) {
      const dialog = pending.get(id);
      if (dialog) dismiss(dialog, null, true);
    }
  };

  const attachSession = (input: WebUiSessionInput): WebUiSessionContext => {
    const { sessionId, projectToolInput } = input;
    let toolsExpanded = false;
    const send = (request: PushDraft): void => {
      // SAFETY: adding the generated id and session completes the one-way request contract.
      options.publish({ ...request, id: randomUUID(), sessionId } as ExtUiRequest);
    };
    const dialog = <Result = string | boolean | undefined>(
      request: DialogBody,
      resolveValue: (value: string | boolean | null, dialog: PendingDialog, reason?: string) => Result,
      opts?: ExtensionUIDialogOptions,
    ) => {
      // SAFETY: adding the session id completes the dialog draft contract without changing its variant.
      return bridgeDialog<Result>({ ...request, sessionId } as DialogDraft, resolveValue, opts);
    };

    const selectForToolCallWithReason = async (
      anchor: ExtUiDialogAnchor,
      title: string,
      choices: string[],
      opts?: ExtensionUIDialogOptions,
    ): Promise<ToolCallSelectionResult> => dialog<ToolCallSelectionResult>(
      {
        kind: 'select',
        title,
        options: choices,
        anchor: projectAnchor(anchor, projectToolInput),
        purpose: 'approval',
      },
      (value, current, reason) => {
        const picked = rawOptionOf(current, value) ?? (isString(value) ? value : undefined);
        const result: ToolCallSelectionResult = { choice: isString(picked) ? picked : undefined };
        if (reason !== undefined) result.reason = reason;
        return result;
      },
      opts,
    );

    const selectForToolCall = async (
      anchor: ExtUiDialogAnchor,
      title: string,
      choices: string[],
      opts?: ExtensionUIDialogOptions,
    ): Promise<string | undefined> => (await selectForToolCallWithReason(anchor, title, choices, opts)).choice;

    const anchored = (anchor: ExtUiDialogAnchor): ExtUiDialogAnchor =>
      projectAnchor(anchor, projectToolInput);

    const selectWithMessage: SelectWithMessage = async (title, message, choices, opts) => {
      if (!hasUI) return undefined;
      const valid = choices.filter((option): option is string => isString(option));
      if (valid.length === 0) return undefined;
      const anchor = soleRunningToolCall(input.session);
      const body: DialogBody = { kind: 'select', title, message, options: valid };
      if (anchor !== null) body.anchor = anchored(anchor);
      const answer = await dialog(
        body,
        (value, current) => rawOptionOf(current, value) ?? (isString(value) ? value : undefined),
        opts,
      );
      return isString(answer) ? answer : undefined;
    };

    const uiContext: ExtensionUIContext = {
      select: (title, choices, opts) => {
        if (!hasUI) return Promise.resolve(undefined);
        const anchor = soleRunningToolCall(input.session);
        const body: DialogBody = { kind: 'select', title, options: [...choices] };
        if (anchor !== null) body.anchor = anchored(anchor);
        const valid = choices.filter((option): option is string => isString(option));
        if (valid.length === 0) return Promise.resolve(undefined);
        return dialog(
          body,
          (value, current) => rawOptionOf(current, value) ?? (isString(value) ? value : undefined),
          opts,
        ).then((answer) => (isString(answer) ? answer : undefined));
      },
      confirm: async (title, message, opts) => {
        if (!hasUI || !hasConnectedClient()) return false;
        return (await dialog({ kind: 'confirm', title, message }, (value) => value === true, opts)) === true;
      },
      input: async (title, placeholder, opts) => {
        const body: DialogBody = { kind: 'input', title };
        if (placeholder !== undefined) body.placeholder = placeholder;
        const answer = await dialog(body, (value) => (isString(value) ? value : undefined), opts);
        return isString(answer) ? answer : undefined;
      },
      editor: async (title, prefill) => {
        const body: DialogBody = { kind: 'editor', title };
        if (prefill !== undefined) body.prefill = prefill;
        const answer = await dialog(body, (value) => (isString(value) ? value : undefined));
        return isString(answer) ? answer : undefined;
      },
      notify: (message, type) => notify(sessionId, message, type ?? 'info'),
      onTerminalInput: () => () => {},
      setStatus: (key, text) => send({ kind: 'setStatus', key, text: text === undefined ? null : stripAnsi(text) }),
      setWorkingMessage: () => {},
      setWorkingVisible: () => {},
      setWorkingIndicator: () => {},
      setHiddenThinkingLabel: () => {},
      // SAFETY: the string-array overload is the only widget form this Web host renders.
      setWidget: ((key: string, content: string[] | undefined, widgetOptions?: ExtensionWidgetOptions) => {
        send({
          kind: 'setWidget',
          key,
          content: content === undefined ? null : content.map(stripAnsi),
          placement: widgetOptions?.placement === 'belowEditor' ? 'belowEditor' : 'aboveEditor',
        });
      }) as ExtensionUIContext['setWidget'],
      setFooter: () => {},
      setHeader: () => {},
      setTitle: (title) => send({ kind: 'setTitle', title: stripAnsi(title) }),
      // SAFETY: custom terminal components have no Web renderer and never produce a value.
      custom: () => Promise.resolve(undefined as never),
      pasteToEditor: (text) => send({ kind: 'pasteToEditor', text: stripAnsi(text) }),
      setEditorText: (text) => send({ kind: 'setEditorText', text: stripAnsi(text) }),
      getEditorText: () => '',
      addAutocompleteProvider: () => {},
      setEditorComponent: () => {},
      getEditorComponent: () => undefined,
      // SAFETY: the plain text theme implements the Theme surface the extension reads.
      theme: plainTextTheme as Theme,
      getAllThemes: () => [{ name: 'plain', path: undefined }],
      // SAFETY: only the registered plain theme is returned, and it implements Theme.
      getTheme: (name) => (name === 'plain' ? plainTextTheme as Theme : undefined),
      setTheme: () => ({ success: true }),
      getToolsExpanded: () => toolsExpanded,
      setToolsExpanded: (expanded) => {
        toolsExpanded = expanded;
      },
    };

    return {
      uiContext,
      toolCallDialog: { selectForToolCall, selectForToolCallWithReason },
      selectWithMessage,
      pending: () => pendingFor(sessionId),
      cancelAll: () => cancelSession(sessionId),
    };
  };

  const reply = (response: ExtUiResponse) => {
    const dialog = pending.get(response.id);
    if (!dialog) return { ok: true } as const;
    const reason = isString(response.reason) && response.reason.trim().length > 0 ? response.reason.trim() : undefined;
    dismiss(dialog, response.value, true, reason);
    return { ok: true } as const;
  };

  return {
    attachSession,
    reply,
    cancelSession,
    pendingFor,
    pendingCount: () => pending.size,
  };
}

export { soleRunningToolCall };
export type SelectForToolCall = ToolCallDialog['selectForToolCall'];
