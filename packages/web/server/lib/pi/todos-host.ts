import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import type { SessionTodoScope, SessionTodosChangedPush, WsChannel, WsPushData } from '@pialo/contracts';
import { WS_CHANNELS } from '@pialo/contracts';

import { createTodosExtension, type TodosExtensionApi, type TodosExtensionDependencies } from './extensions/todos.js';
import { PiHostError } from './errors.js';
import type { SessionDisk } from './session-disk.js';
import type { SessionLifecycle } from './session-lifecycle.js';
import { createSessionTodoService, type SessionTodoService } from './todos/store.js';
import { createSessionTodosRoutes, type SessionTodosRoutes } from './todos-routes.js';

export const TODOS_EXTENSION_NAME = 'pialo-todos';

export interface TodosHostOptions {
  lifecycle: Pick<SessionLifecycle, 'get' | 'isDeleted' | 'pendingDeletion'>;
  sessionDisk: Pick<SessionDisk, 'directoryOf' | 'normalizeDirectory' | 'readSessionBranch'>;
  publish: (channel: WsChannel, data: WsPushData) => void;
  isToolEnabled?: (() => Promise<boolean>) | undefined;
  isInPlanMode?: ((sessionId: string) => boolean) | undefined;
}

export interface TodosHost {
  todoService: SessionTodoService;
  routes: SessionTodosRoutes;
  extension: (sessionId: string, directory: string) => (pi: TodosExtensionApi) => void;
  forgetSession: (sessionId: string) => Promise<void>;
}

const notFound = (sessionId: string): PiHostError => new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);

export function createTodosHost(options: TodosHostOptions): TodosHost {
  const todoService = createSessionTodoService({
    requireSession: async (scope: SessionTodoScope): Promise<SessionTodoScope> => {
      const normalized = await options.sessionDisk.normalizeDirectory(scope.directory);
      const directory = await options.sessionDisk.directoryOf(scope.sessionId, normalized);
      if (directory === null) throw notFound(scope.sessionId);
      return { sessionId: scope.sessionId, directory };
    },
    assertSessionAvailable: (scope: SessionTodoScope): void => {
      if (options.lifecycle.isDeleted(scope.sessionId) || options.lifecycle.pendingDeletion(scope.sessionId)) throw notFound(scope.sessionId);
    },
    readBranch: async (scope: SessionTodoScope): Promise<readonly SessionEntry[]> => {
      const active = options.lifecycle.get(scope.sessionId);
      if (active) return active.session.sessionManager.getBranch();
      return options.sessionDisk.readSessionBranch(scope.sessionId, scope.directory);
    },
    onChanged: (snapshot: SessionTodosChangedPush) => {
      options.publish(WS_CHANNELS.sessionTodosChanged, snapshot);
    },
  });
  const extensionDependencies = (sessionId: string, directory: string): TodosExtensionDependencies => {
    const dependencies: TodosExtensionDependencies = { scope: { sessionId, directory }, todoService };
    const isToolEnabled = options.isToolEnabled;
    if (isToolEnabled) dependencies.isEnabled = isToolEnabled;
    if (options.isInPlanMode) dependencies.isInPlanMode = () => options.isInPlanMode?.(sessionId) === true;
    return dependencies;
  };
  return {
    todoService,
    routes: createSessionTodosRoutes({ todoService }),
    extension: (sessionId, directory) => createTodosExtension(extensionDependencies(sessionId, directory)),
    forgetSession: (sessionId) => todoService.deleteSession(sessionId),
  };
}
