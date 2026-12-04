import { canUseElectronDesktopIPC, invokeDesktop, isDesktopLocalOriginActive } from '@/lib/desktop';
import {
  getRendererDiagnosticsSettings,
  rendererDiagnosticsSettingsSchema,
  type RendererDiagnosticsSettings,
} from '@/lib/desktopRendererDiagnostics';
import { RENDERER_DIAGNOSTICS_SETTINGS_CHANGED_EVENT } from '@/lib/desktopDiagnosticsBridge';
import { subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { createRepeatingTimer } from '@/lib/timing/repeatingTimer';
import { RENDERER_DIAGNOSTICS_ENABLED } from './feature';

export type RendererHeartbeatPayload = {
  visible: boolean;
  viewType: 'app';
  usedJSHeapSize?: number;
  jsHeapSizeLimit?: number;
};

type HeartbeatHeap = {
  usedJSHeapSize: number;
  jsHeapSizeLimit: number;
};

type HeartbeatTimers = {
  setIntervalFn?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearIntervalFn?: (timer: ReturnType<typeof setInterval>) => void;
  intervalMs?: number;
};

export const createRendererHeartbeat = ({
  send,
  readHeap,
  isVisible,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  intervalMs = 2000,
}: {
  send: (payload: RendererHeartbeatPayload) => Promise<void>;
  readHeap: () => HeartbeatHeap | null;
  isVisible: () => boolean;
} & HeartbeatTimers) => {
  let generation = 0;
  let repeater: ReturnType<typeof createRepeatingTimer> | null = null;

  const payload = (): RendererHeartbeatPayload => {
    const heap = readHeap();
    const next: RendererHeartbeatPayload = { visible: isVisible(), viewType: 'app' };
    if (heap) {
      next.usedJSHeapSize = heap.usedJSHeapSize;
      next.jsHeapSizeLimit = heap.jsHeapSizeLimit;
    }
    return next;
  };

  const beat = () => {
    const current = generation;
    void send(payload()).catch(() => {
      if (current === generation) stop();
    });
  };

  const start = () => {
    if (repeater?.isRunning()) return;
    generation += 1;
    beat();
    repeater ??= createRepeatingTimer({ onTick: beat, intervalMs, setIntervalFn, clearIntervalFn });
    repeater.start();
  };

  const stop = () => {
    generation += 1;
    repeater?.stop();
  };

  const beatNow = () => {
    if (repeater?.isRunning()) beat();
  };

  return { beatNow, start, stop };
};

const readHeapUsage = (): HeartbeatHeap | null => {
  const used = performance.memory?.usedJSHeapSize;
  const limit = performance.memory?.jsHeapSizeLimit;
  if (!Number.isFinite(used) || !Number.isFinite(limit)) return null;
  return { usedJSHeapSize: Math.trunc(Number(used)), jsHeapSizeLimit: Math.trunc(Number(limit)) };
};

let activeCleanup: (() => void) | null = null;

export const startRendererDiagnosticsHeartbeat = (): (() => void) => {
  if (!RENDERER_DIAGNOSTICS_ENABLED) return () => {};
  if (activeCleanup) return activeCleanup;
  let heartbeat: ReturnType<typeof createRendererHeartbeat> | null = null;
  let stopped = false;

  const apply = (settings: RendererDiagnosticsSettings | null) => {
    if (stopped) return;
    const enabled = settings?.enabled === true
      && canUseElectronDesktopIPC()
      && isDesktopLocalOriginActive();
    if (!enabled) {
      heartbeat?.stop();
      return;
    }
    heartbeat ??= createRendererHeartbeat({
      send: async (payload) => {
        await invokeDesktop<void>('desktop_report_renderer_heartbeat', payload);
      },
      readHeap: readHeapUsage,
      isVisible: () => document.visibilityState === 'visible',
    });
    heartbeat.start();
  };

  const refresh = () => {
    void getRendererDiagnosticsSettings()
      .then(apply)
      .catch(() => apply(null));
  };

  const onSettingsChanged = (event: Event) => {
    const parsed = event instanceof CustomEvent
      ? rendererDiagnosticsSettingsSchema.safeParse(event.detail)
      : null;
    apply(parsed?.success ? parsed.data : null);
  };

  const onVisibilityChanged = () => {
    if (document.visibilityState === 'visible') heartbeat?.beatNow();
  };

  const unsubscribeRuntime = subscribeRuntimeEndpointChanged(refresh);
  window.addEventListener(RENDERER_DIAGNOSTICS_SETTINGS_CHANGED_EVENT, onSettingsChanged);
  document.addEventListener('visibilitychange', onVisibilityChanged);
  refresh();

  const cleanup = () => {
    stopped = true;
    heartbeat?.stop();
    heartbeat = null;
    window.removeEventListener(RENDERER_DIAGNOSTICS_SETTINGS_CHANGED_EVENT, onSettingsChanged);
    document.removeEventListener('visibilitychange', onVisibilityChanged);
    unsubscribeRuntime();
    activeCleanup = null;
  };
  activeCleanup = cleanup;
  return cleanup;
};
