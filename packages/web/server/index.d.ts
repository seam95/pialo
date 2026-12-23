import type { Express } from "express";
import type { Server } from "http";

export type UpdateIdleReason =
  | 'running-session'
  | 'background-work'
  | 'pending-input'
  | 'scheduled-task'
  | 'relay-client'
  | 'relay-unreachable'
  | 'active-tunnel';

export interface UpdateIdleStatus {
  state: 'idle' | 'busy';
  reasons: UpdateIdleReason[];
}

export interface WebUiServerController {
  expressApp: Express;
  httpServer: Server;
  getPort: () => number | null;
  getTunnelUrl: () => string | null;
  getQuitRiskStatus: () => {
    tunnel: { active: boolean };
    scheduledTasks: {
      hasEnabledScheduledTasks: boolean;
      hasRunningScheduledTasks: boolean;
      enabledScheduledTasksCount: number;
      runningScheduledTasksCount: number;
    };
  };
  getUpdateIdleStatus: () => Promise<UpdateIdleStatus>;
  subscribeLocalWork: (listener: (working: boolean) => void) => () => void;
  stop: (options?: { exitProcess?: boolean }) => Promise<void>;
}

export interface DesktopUpdateInfo {
  available: boolean;
  currentVersion?: string;
  version?: string | null;
  body?: string | null;
  date?: string | null;
  releaseUrl?: string | undefined;
  installBlocked?: 'desktop-host' | 'manual-install';
}

export interface DesktopUpdater {
  check: () => Promise<DesktopUpdateInfo>;
  install: () => Promise<DesktopUpdateInfo>;
  restart: () => Promise<void> | void;
}

export interface StartWebUiServerOptions {
  port?: number;
  host?: string;
  attachSignals?: boolean;
  exitOnShutdown?: boolean;
  uiPassword?: string | null;
  apiOnly?: boolean;
  onTunnelReady?: (url: string) => void;
  onDesktopNotification?: (payload: { title?: string; body?: string; kind?: string; sessionId?: string }) => void;
  getIsWindowFocused?: () => boolean;
  getDesktopRuntimeConfig?: () => { apiBaseUrl: string; requestHeaders: Record<string, string> };
  desktopUpdater?: DesktopUpdater;
  trashFile?: (filePath: string) => Promise<void>;
}

export declare function startWebUiServer(
  options?: StartWebUiServerOptions
): Promise<WebUiServerController>;

export declare function gracefulShutdown(options?: { exitProcess?: boolean }): Promise<void>;
export declare function restartPiHost(): Promise<void>;
export declare function parseArgs(argv?: string[]): {
  port: number;
  host?: string;
  uiPassword: string | null;
  tryCfTunnel: boolean;
  tunnelProvider?: string;
  tunnelMode?: string;
  tunnelConfigPath?: string | null;
  tunnelToken?: string;
  tunnelHostname?: string;
};
