import fs from 'fs';
import path from 'node:path';
import { pathToFileURL } from 'url';
import { spawn } from 'child_process';
import { EXIT_CODE, TunnelCliError } from './cli-errors.js';
import { buildLocalUrl, resolveServeHost, assertSafeBrowserPort, resolveServeUiPassword, assertAuthenticatedNetworkExposure } from './cli-network.js';
import { fetchSystemInfoFromPort } from './cli-http.js';
import { isPortAvailable, resolveAvailablePort } from './cli-ports.js';
import { ensureLogsDir, getLogFilePath } from './cli-paths.js';
import { rotateLogFile } from './cli-log-files.js';
import { discoverPialoInstanceOnPort, isDesktopRuntimeForPort } from './cli-lifecycle.js';
import { getPidFilePath, getInstanceFilePath, writePidFile, writeInstanceOptions, removePidFile, removeInstanceFile, isProcessRunning, terminateProcessTree } from './cli-process.js';
import { isNetworkExposedBindHost } from '../../server/lib/security/bind-host.js';
import { assignInjectedEnv, injectedEnvKeys, withoutInjectedEnv } from '../../server/lib/injected-env.js';
import {
  intro as clackIntro,
  outro as clackOutro,
  isJsonMode,
  isQuietMode,
  shouldRenderHumanOutput,
  createSpinner,
  printJson,
  logStatus,
} from '../cli-output.js';
import type { CliOptions } from './cli-args.js';
import type { CliNotice } from './cli-process.js';
import { captureLaunchEnv, withRestoredLaunchEnv, type LaunchEnv } from './cli-launch-env.js';
import { isString } from '../../server/lib/shared/object-guards.js';

export interface ServeOptions extends Partial<Omit<CliOptions, 'port' | 'host' | 'uiPassword' | 'apiOnly'>> {
  port?: unknown;
  host?: unknown;
  uiPassword?: unknown;
  apiOnly?: boolean | undefined;
  suppressUnsafePortWarning?: boolean;
  suppressUiPasswordWarning?: boolean;
  suppressStartupSummary?: boolean;
  suppressQuietOutput?: boolean;
  launchEnv?: LaunchEnv | undefined;
}

interface GeneratedPasswordResult {
  password?: string | undefined;
}

export interface ServeDependencies {
  serverPath: string;
  getServerRuntimeBinary: () => string;
  setForegroundServerActive: (active: boolean) => void;
  setForegroundShutdown: (handler: ((signal?: string) => Promise<void>) | null) => void;
}

function hasReadyMessageFields(value: unknown): value is { type?: unknown; port?: unknown } {
  return Boolean(value);
}

function isReadyMessage(value: unknown): value is { type: 'pialo:ready'; port: number; unauthenticatedLan?: boolean } {
  return hasReadyMessageFields(value) && value.type === 'pialo:ready' && typeof value.port === 'number';
}

function isNoticeObject(value: unknown): value is { message?: unknown } {
  return Boolean(value) && typeof value === 'object';
}

function isCliNotice(value: unknown): value is { message: string } {
  return isNoticeObject(value) && typeof value.message === 'string';
}

function isServePort(value: unknown): value is number {
  return Number.isFinite(value);
}

const DAEMON_READY_TIMEOUT_MS = 30000;

function createServeCommand({
  serverPath,
  getServerRuntimeBinary,
  setForegroundServerActive,
  setForegroundShutdown,
}: ServeDependencies) {
async function serveCommand(options: ServeOptions) {
  return withRestoredLaunchEnv(process.env, options.launchEnv, async () => {
    const showOutput = shouldRenderHumanOutput(options);
    const jsonMessages: { level: string; code: string | undefined; message: string }[] = [];
    const emitNotice = (notice: CliNotice) => {
      if (!isCliNotice(notice)) return;
      const level = notice.level === 'error' ? 'error' : (notice.level === 'warning' ? 'warning' : 'info');

      if (isJsonMode(options)) {
        jsonMessages.push({
          level,
          code: notice.code,
          message: notice.message,
        });
        return;
      }

      if (showOutput) {
        logStatus(level, notice.message);
        return;
      }

      if (!isQuietMode(options)) {
        const prefix = level === 'warning' ? 'Warning' : level === 'error' ? 'Error' : 'Info';
        const line = `${prefix}: ${notice.message}`;
        if (level === 'error') {
          console.error(line);
        } else {
          console.warn(line);
        }
      }
    };
    const explicitPort = options.explicitPort === true;
    const effectiveHost = resolveServeHost(isString(options.host) ? options.host : undefined);
    const targetPort = await resolveAvailablePort(isServePort(options.port) ? options.port : undefined, explicitPort, emitNotice);

    if (targetPort !== 0 && !options.suppressUnsafePortWarning) {
      assertSafeBrowserPort(targetPort, { context: 'Pialo serve' });
    }

    if (targetPort !== 0) {
      const existingInstance = await discoverPialoInstanceOnPort(targetPort, { host: effectiveHost });
      if (existingInstance?.runtime === 'desktop') {
        throw new Error(
          `Port ${targetPort} is used by Pialo Desktop app. Choose another port or stop the desktop app.`
        );
      }
      if (existingInstance) {
        const pidSuffix = Number.isFinite(existingInstance.pid) ? ` (PID: ${existingInstance.pid})` : '';
        if (existingInstance.source === 'probe') {
          throw new Error(`Pialo is already running on port ${targetPort}. Use \`pialo status\` or \`pialo stop --port ${targetPort}\`.`);
        }
        throw new Error(`Pialo is already running on port ${targetPort}${pidSuffix}`);
      }

      if (explicitPort && !(await isPortAvailable(targetPort, effectiveHost))) {
        const systemInfo = await fetchSystemInfoFromPort(targetPort, globalThis.fetch, effectiveHost);
        if (isDesktopRuntimeForPort(systemInfo, targetPort)) {
          throw new Error(
            `Port ${targetPort} is used by Pialo Desktop app. Choose another port or stop the desktop app.`
          );
        }
        const systemInfoRuntimeMatchesPort = systemInfo?.runtime !== 'desktop' || isDesktopRuntimeForPort(systemInfo, targetPort);
        if (systemInfo?.runtime && systemInfoRuntimeMatchesPort) {
          throw new Error(`Pialo is already running on port ${targetPort}. Use \`pialo status\` or \`pialo stop --port ${targetPort}\`.`);
        }
        throw new Error(`Port ${targetPort} is already in use by another process.`);
      }
    }

    const runtimeBin = getServerRuntimeBinary();

    ensureLogsDir();
    const initialLogPort = targetPort === 0 ? 'auto' : String(targetPort);
    const initialLogPath = getLogFilePath(initialLogPort);
    rotateLogFile(initialLogPath);
    const logFd = fs.openSync(initialLogPath, 'a');

    const configuredPasswordFile = process.env.PIALO_UI_PASSWORD_FILE;
    const uiPasswordFile = configuredPasswordFile?.trim() ? path.resolve(configuredPasswordFile) : configuredPasswordFile;
    const hasUiPasswordFile = uiPasswordFile !== undefined;
    const resolvedUiPassword = resolveServeUiPassword(hasUiPasswordFile ? {} : options);
    const effectiveUiPassword = resolvedUiPassword.password;
    const autoGeneratedUiPassword = resolvedUiPassword.generated === true;
    if (!hasUiPasswordFile) {
      assertAuthenticatedNetworkExposure({
        host: effectiveHost,
        uiPassword: effectiveUiPassword,
      });
    }
    let emittedUiPasswordWarning = false;
    if (!effectiveUiPassword && !hasUiPasswordFile && !options.suppressUiPasswordWarning) {
      emittedUiPasswordWarning = true;
      const bindHost = effectiveHost;
      const networkExposed = isNetworkExposedBindHost(bindHost);
      const warningLine = 'PIALO_UI_PASSWORD is not set';
      const warningDetail = networkExposed
        ? `server is bound to ${bindHost} and reachable on your network with no UI auth. `
          + 'Set --ui-password or PIALO_UI_PASSWORD before exposing it over LAN.'
        : 'browser UI is unsecured. Use --ui-password or PIALO_UI_PASSWORD.';
      if (showOutput) {
        logStatus('warning', warningLine, warningDetail);
      } else if (isJsonMode(options)) {
        emitNotice({
          level: 'warning',
          code: 'UI_PASSWORD_MISSING',
          message: `${warningLine}; ${warningDetail}`,
        });
      } else if (!isQuietMode(options)) {
        console.warn(`Warning: ${warningLine}; ${warningDetail}`);
      }
    }
    if (options.foreground) {
      if (isJsonMode(options)) {
        throw new TunnelCliError(
          '--json is not supported with --foreground. Use --json with background (daemon) mode instead.',
          EXIT_CODE.USAGE_ERROR
        );
      }

      for (const key of injectedEnvKeys(process.env)) delete process.env[key];
      assignInjectedEnv(process.env, {
        PIALO_UI_PASSWORD: effectiveUiPassword || undefined,
        PIALO_HOST: effectiveHost,
        PIALO_RUNTIME: 'web',
      });

      const suppressServerOutput = isQuietMode(options);
      const realStdoutWrite = process.stdout.write.bind(process.stdout);
      if (suppressServerOutput) {
        const logStream = fs.createWriteStream(null, { fd: logFd });
        process.stdout.write = (chunk, encoding?: BufferEncoding | ((error?: Error | null) => void), callback?: (error?: Error | null) => void) => {
          return logStream.write(chunk, encoding, callback);
        };
        process.stderr.write = (chunk, encoding?: BufferEncoding | ((error?: Error | null) => void), callback?: (error?: Error | null) => void) => {
          return logStream.write(chunk, encoding, callback);
        };
      } else {
        try {
          fs.closeSync(logFd);
        } catch {
          void 0;
        }
      }

      if (!isQuietMode(options)) {
        console.log(`Starting Pialo on port ${targetPort === 0 ? 'auto' : targetPort} (foreground)`);
      }

      const { startWebUiServer } = await import(pathToFileURL(serverPath).href);
      const controller = await startWebUiServer({
        port: targetPort,
        host: effectiveHost,
        uiPassword: effectiveUiPassword,
        uiPasswordFile,
        apiOnly: options.apiOnly === true,
        attachSignals: false,
        exitOnShutdown: false,
      });

      const resolvedPort = controller.getPort();

      const fgPidFilePath = await getPidFilePath(resolvedPort);
      const fgInstanceFilePath = await getInstanceFilePath(resolvedPort);
      writePidFile(fgPidFilePath, process.pid, emitNotice);
      writeInstanceOptions(fgInstanceFilePath, {
        port: resolvedPort,
        host: effectiveHost,
        launchMode: 'foreground',
        uiPassword: effectiveUiPassword,
        hasUiPassword: hasUiPasswordFile,
        apiOnly: options.apiOnly === true,
      }, emitNotice);

      if (isQuietMode(options)) {
        if (!options.suppressQuietOutput) {
          realStdoutWrite(
            autoGeneratedUiPassword
              ? `${resolvedPort} pass:${effectiveUiPassword}\n`
              : `${resolvedPort}\n`
          );
        }
      } else if (autoGeneratedUiPassword && showOutput && !options.suppressStartupSummary) {
        console.log(`Generated UI password: ${effectiveUiPassword}`);
        console.log('Save this password — it is not shown again.');
      }

      const cleanupFiles = () => {
        removePidFile(fgPidFilePath);
        removeInstanceFile(fgInstanceFilePath);
      };

      process.on('exit', cleanupFiles);

      let shutdownInProgress = false;
      const shutdownForegroundServer = async (signal = 'SIGTERM') => {
        if (shutdownInProgress) return;
        shutdownInProgress = true;
        try {
          await controller.stop({ exitProcess: false });
        } catch {
          void 0;
        }
        cleanupFiles();
        setForegroundServerActive(false);
        setForegroundShutdown(null);
        const exitCode = signal === 'SIGINT' ? 130 : signal === 'SIGQUIT' ? 131 : 143;
        process.exit(exitCode);
      };

      setForegroundShutdown(shutdownForegroundServer);
      setForegroundServerActive(true);

      process.on('SIGINT', () => { void shutdownForegroundServer('SIGINT'); });
      process.on('SIGTERM', () => { void shutdownForegroundServer('SIGTERM'); });
      process.on('SIGQUIT', () => { void shutdownForegroundServer('SIGQUIT'); });

      await new Promise(() => {});
    }

    const serverArgs = [serverPath, '--port', String(targetPort)];
    serverArgs.push('--host', effectiveHost);
    if (options.apiOnly === true) {
      serverArgs.push('--api-only');
    }

    const serveSpin = showOutput ? createSpinner(options) : null;
    const childBaseEnv = withoutInjectedEnv(process.env);
    delete childBaseEnv.PIALO_UI_PASSWORD_FILE;
    if (uiPasswordFile !== undefined) childBaseEnv.PIALO_UI_PASSWORD_FILE = uiPasswordFile;

    const child = spawn(runtimeBin, serverArgs, {
      detached: true,
      windowsHide: true,
      stdio: ['ignore', logFd, logFd, 'ipc'],
      env: assignInjectedEnv({ ...childBaseEnv }, {
        PIALO_PORT: String(targetPort),
        PIALO_RUNTIME: 'web',
        PIALO_HOST: effectiveHost,
        PIALO_UI_PASSWORD: effectiveUiPassword || undefined,
        PIALO_API_ONLY: options.apiOnly === true ? 'true' : undefined,
      }),
    });

    child.unref();
    serveSpin?.start(`Starting Pialo on port ${targetPort === 0 ? 'auto' : targetPort}...`);

    let resolvedPort: number;
    let unauthenticatedLan = false;
    try {
      resolvedPort = await new Promise<number>((resolve, reject) => {
        let settled = false;
        const timeout = setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(new Error(`Pialo daemon did not report ready within ${DAEMON_READY_TIMEOUT_MS / 1000}s`));
        }, DAEMON_READY_TIMEOUT_MS);

        child.on('message', (msg) => {
          if (settled) return;
          if (isReadyMessage(msg)) {
            settled = true;
            unauthenticatedLan = msg.unauthenticatedLan === true;
            clearTimeout(timeout);
            resolve(msg.port);
          }
        });

        child.on('error', (error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          reject(error);
        });

        child.on('exit', (code, signal) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          const logHint = hasUiPasswordFile ? `; see ${initialLogPath} for the startup error.` : '';
          reject(new Error(`Pialo daemon exited before reporting ready${signal ? ` (${signal})` : ` (code ${code ?? 'unknown'})`}${logHint}`));
        });
      });
    } catch (error) {
      await terminateProcessTree(child.pid, { gracefulTimeoutMs: 1500, forceTimeoutMs: 1500 });
      throw error;
    }

    try {
      if (child.connected) {
        child.disconnect();
      }
    } catch {
      void 0;
    }

    try {
      fs.closeSync(logFd);
    } catch {
      void 0;
    }

    const resolvedLogPath = getLogFilePath(resolvedPort);
    if (initialLogPath !== resolvedLogPath && !fs.existsSync(resolvedLogPath)) {
      try {
        fs.renameSync(initialLogPath, resolvedLogPath);
      } catch {
        void 0;
      }
    }

    if (!isProcessRunning(child.pid)) {
      serveSpin?.error('Failed to start Pialo');
      throw new Error('Failed to start server in daemon mode');
    }

    if (unauthenticatedLan && !emittedUiPasswordWarning && !options.suppressUiPasswordWarning) {
      emitNotice({
        level: 'warning',
        code: 'UI_PASSWORD_MISSING',
        message: `PIALO_UI_PASSWORD is not set; server is bound to ${effectiveHost} and reachable on your network with no UI auth.`,
      });
    }

    const pidFilePath = await getPidFilePath(resolvedPort);
    const instanceFilePath = await getInstanceFilePath(resolvedPort);
    writePidFile(pidFilePath, child.pid, emitNotice);
    writeInstanceOptions(instanceFilePath, {
      port: resolvedPort,
      host: effectiveHost,
      launchMode: 'daemon',
      uiPassword: effectiveUiPassword,
      hasUiPassword: hasUiPasswordFile,
      apiOnly: options.apiOnly === true,
      launchEnv: captureLaunchEnv(childBaseEnv),
    }, emitNotice);

    const serveResult = {
      port: resolvedPort,
      pid: child.pid,
      url: buildLocalUrl(resolvedPort, '/'),
      logs: `pialo logs -p ${resolvedPort}`,
      launchMode: 'daemon',
    };

    if (isJsonMode(options)) {
      const output = {
        ...serveResult,
        messages: jsonMessages,
      };
      const passwordResult: GeneratedPasswordResult = {};
      if (autoGeneratedUiPassword) passwordResult.password = effectiveUiPassword;
      printJson({ ...output, ...passwordResult });
      return resolvedPort;
    }

    if (isQuietMode(options)) {
      if (options.suppressQuietOutput) {
        return resolvedPort;
      }
      process.stdout.write(
        autoGeneratedUiPassword
          ? `${resolvedPort} pass:${effectiveUiPassword}\n`
          : `${resolvedPort}\n`
      );
      return resolvedPort;
    }

    serveSpin?.clear();

    if (!options.suppressStartupSummary && showOutput) {
      clackIntro('Pialo Started');
      logStatus('success', `port ${serveResult.port} (PID: ${serveResult.pid})`);
      if (autoGeneratedUiPassword) {
        logStatus('success', 'UI password', effectiveUiPassword);
        logStatus('warning', 'save this password', 'it is not shown again');
      }
      logStatus('info', `visit: ${serveResult.url}`);
      logStatus('info', `logs: ${serveResult.logs}`);
      clackOutro('daemon running');
    }

    return resolvedPort;
  });
}

  return serveCommand;
}

export { createServeCommand };
