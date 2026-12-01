import type { InlineExtension } from '@earendil-works/pi-coding-agent';

import type { WsChannel, WsPushData } from '@pialo/contracts';

import { createRenderHost, type RenderHost } from './render-host.js';
import { RENDER_EXTENSION_NAME, createRenderExtension } from './extensions/render.js';
import type { ToolResponseRegistry } from './tool-responses.js';

export interface RenderWiringOptions {
  dataDir: string;
  isRenderToolEnabled?: (() => Promise<boolean>) | undefined;
  toolResponses: ToolResponseRegistry;
  publish: (channel: WsChannel, data: WsPushData) => void;
  prompt: (sessionId: string, text: string, directory: string) => Promise<void>;
  log: { warn: (message: string, error?: Error) => void };
}

export interface RenderWiring {
  host: RenderHost;
  extension: InlineExtension;
  onSessionSettled: (sessionId: string) => void;
  onSessionDeleted: (sessionId: string) => Promise<void>;
  relocateSessionDirectory: (sessionId: string, directory: string) => Promise<void>;
}

export function createRenderWiring(options: RenderWiringOptions): RenderWiring {
  const host = createRenderHost({
    dataDir: options.dataDir,
    publish: options.publish,
    deliverPrompt: async (sessionId, text, directory) => {
      await options.prompt(sessionId, text, directory);
    },
  });
  const retryLater = () => {
    void host.retryPendingDeliveries().catch((error) => {
      options.log.warn('Later page answers could not be delivered', error instanceof Error ? error : new Error(String(error)));
    });
  };
  queueMicrotask(retryLater);
  return {
    host,
    extension: {
      name: RENDER_EXTENSION_NAME,
      hidden: true,
      factory: createRenderExtension({
        isEnabled: options.isRenderToolEnabled ?? (async () => true),
        renderHost: host,
        toolResponses: options.toolResponses,
      }),
    },
    onSessionSettled: (sessionId) => {
      void host.retryPendingDeliveries(sessionId).catch((error) => {
        options.log.warn('Later page answers could not be delivered', error instanceof Error ? error : new Error(String(error)));
      });
    },
    onSessionDeleted: (sessionId) => host.removeSession(sessionId),
    relocateSessionDirectory: (sessionId, directory) => host.relocateSessionDirectory(sessionId, directory),
  };
}
