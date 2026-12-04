import { useConfigStore } from '@/stores/useConfigStore';
import { useUIStore } from '@/stores/useUIStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useDirectoryStore } from '@/stores/useDirectoryStore';
import { getRuntimeKey, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { getRuntimeUrlResolver } from '@/lib/runtime-url';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { canUseElectronDesktopIPC, isDesktopLocalOriginActive } from '@/lib/desktop';
import { z } from 'zod';
import { clearDiagnosticEvents, diagnosticIdentity, recordDiagnosticEvent, type DiagnosticEvent, recordRendererConsole, rendererErrorDetail, rendererRejectionDetail } from './timeline';
import { startRendererDiagnosticsHeartbeat } from './rendererWatchdog';

type Status = { initialized: boolean; connected: boolean; stream: string; session: boolean; directory: boolean };
export type DiagnosticHealthSample = {
  at: number;
  http: number;
  status: string;
  piHostReady: boolean;
  runtime: string;
  pialoVersion: string;
  piProtocolVersion: number | null;
};
export const diagnosticVersionSchema = z.object({
  status: z.literal('ok'),
  runtime: z.enum(['web', 'desktop', 'unknown']).catch('unknown'),
  pialoVersion: z.string().regex(/^\d{1,8}\.\d{1,8}\.\d{1,8}(?:[-+][0-9A-Za-z.-]{1,40})?$/),
  piProtocolVersion: z.number().int().positive().optional(),
});
const healthSchema = diagnosticVersionSchema.extend({
  piHostReady: z.boolean(),
});

export function isLocalDiagnosticRuntime(): boolean {
  if (canUseElectronDesktopIPC()) return isDesktopLocalOriginActive();
  try {
    const endpoint = new URL(getRuntimeUrlResolver().api('/api/version'), window.location.href);
    const local = new URL(window.__PIALO_LOCAL_ORIGIN__ || window.location.origin);
    return endpoint.origin === local.origin && ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
  } catch {
    return false;
  }
}

const status = (): Status => ({
  initialized: useConfigStore.getState().isInitialized,
  connected: useConfigStore.getState().isConnected,
  stream: useUIStore.getState().eventStreamStatus,
  session: Boolean(useSessionUIStore.getState().currentSessionId),
  directory: Boolean(useDirectoryStore.getState().currentDirectory),
});

export function startDiagnosticCapture({ captureConsole = !import.meta.env.DEV }: { captureConsole?: boolean } = {}): () => void {
  const stopRendererDiagnostics = startRendererDiagnosticsHeartbeat();
  let previous = status();
  let scope = getRuntimeKey();
  let local = isLocalDiagnosticRuntime();
  const snapshot = () => {
    previous = status();
    if (!local) return;
    const at = Date.now();
    recordDiagnosticEvent({ at, source: 'ui', action: 'state snapshot', detail: JSON.stringify(previous) });
    const sessionId = useSessionUIStore.getState().currentSessionId;
    if (sessionId) recordDiagnosticEvent({ at, source: 'ui', action: 'session selection snapshot', detail: diagnosticIdentity('session', sessionId) });
    const directory = useDirectoryStore.getState().currentDirectory;
    if (directory) recordDiagnosticEvent({ at, source: 'ui', action: 'directory selection snapshot', detail: diagnosticIdentity('directory', directory) });
    void sampleServerHealth();
  };
  snapshot();
  const update = (field: keyof Status, value: boolean | string) => {
    if (!local) return;
    if (previous[field] === value) return;
    previous = { ...previous, [field]: value };
    recordDiagnosticEvent({ at: Date.now(), source: 'ui', action: `${field} changed`, detail: String(value) });
  };
  const selectionChanged = (kind: 'session' | 'directory', from: string | null, to: string | null) => {
    if (!local) return;
    previous = { ...previous, [kind]: Boolean(to) };
    recordDiagnosticEvent({
      at: Date.now(), source: 'ui', action: `${kind} changed`,
      detail: `from=${from ? diagnosticIdentity(kind, from) : 'none'} to=${to ? diagnosticIdentity(kind, to) : 'none'}`,
    });
  };
  const unsubscribers = [
    useConfigStore.subscribe((next, prev) => {
      if (next.isInitialized !== prev.isInitialized) update('initialized', next.isInitialized);
      if (next.isConnected !== prev.isConnected) update('connected', next.isConnected);
    }),
    useUIStore.subscribe((next, prev) => {
      if (next.eventStreamStatus !== prev.eventStreamStatus) update('stream', next.eventStreamStatus);
    }),
    useSessionUIStore.subscribe((next, prev) => {
      if (next.currentSessionId !== prev.currentSessionId) selectionChanged('session', prev.currentSessionId, next.currentSessionId);
    }),
    useDirectoryStore.subscribe((next, prev) => {
      if (next.currentDirectory !== prev.currentDirectory) selectionChanged('directory', prev.currentDirectory, next.currentDirectory);
    }),
  ];
  const stopRuntime = subscribeRuntimeEndpointChanged(() => {
    if (getRuntimeKey() === scope) return;
    scope = getRuntimeKey();
    clearDiagnosticEvents();
    local = isLocalDiagnosticRuntime();
    snapshot();
  });
  const consoleMethods = (captureConsole ? (['debug', 'info', 'log', 'warn', 'error'] as const) : []).map((level) => {
    const original = console[level];
    const wrapped: typeof original = (...args) => {
      if (local) {
        const first = z.string().safeParse(args[0]);
        const error = level === 'warn' || level === 'error' ? args.find((arg) => arg instanceof Error) : undefined;
        recordRendererConsole(level, first.success ? first.data : '', error);
      }
      original.apply(console, args);
    };
    console[level] = wrapped;
    return () => { if (console[level] === wrapped) console[level] = original; };
  });
  const onError = (event: Event) => {
    if (!local) return;
    recordDiagnosticEvent({
      at: Date.now(), source: 'renderer', action: event instanceof ErrorEvent ? 'uncaught exception' : 'resource error',
      detail: event instanceof ErrorEvent ? rendererErrorDetail(event, window.location.href) : undefined,
    });
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    if (!local) return;
    recordDiagnosticEvent({ at: Date.now(), source: 'renderer', action: 'unhandled rejection', detail: rendererRejectionDetail(event.reason instanceof Error ? event.reason : null) });
  };
  const onPolicyViolation = () => { if (local) recordDiagnosticEvent({ at: Date.now(), source: 'renderer', action: 'content security policy violation' }); };
  window.addEventListener('error', onError, true);
  window.addEventListener('unhandledrejection', onRejection);
  document.addEventListener('securitypolicyviolation', onPolicyViolation);
  return () => {
    stopRendererDiagnostics();
    unsubscribers.forEach((unsubscribe) => unsubscribe());
    stopRuntime();
    consoleMethods.forEach((restore) => restore());
    window.removeEventListener('error', onError, true);
    window.removeEventListener('unhandledrejection', onRejection);
    document.removeEventListener('securitypolicyviolation', onPolicyViolation);
  };
}

export async function sampleServerHealth(): Promise<DiagnosticHealthSample | null> {
  if (!isLocalDiagnosticRuntime()) return null;
  return readServerHealth(recordDiagnosticEvent);
}

export async function readServerHealth(
  emit: (event: DiagnosticEvent) => void,
): Promise<DiagnosticHealthSample | null> {
  const scope = getRuntimeKey();
  const url = getRuntimeUrlResolver().health();
  if (!url) return null;
  const startedAt = Date.now();
  try {
    const response = await runtimeFetch(url, { signal: AbortSignal.timeout(5_000) });
    if (getRuntimeKey() !== scope) return null;
    if (!response.ok) {
      emit({ at: Date.now(), source: 'server', action: 'health probe', detail: `http=${response.status} timeMs=${Date.now() - startedAt}` });
      return null;
    }
    const raw = await response.json();
    const parsed = healthSchema.safeParse(raw);
    if (getRuntimeKey() !== scope) return null;
    if (!parsed.success) {
      emit({ at: Date.now(), source: 'server', action: 'health response invalid' });
      return null;
    }
    const health = parsed.data;
    const sample: DiagnosticHealthSample = {
      at: Date.now(),
      http: response.status,
      status: health.status,
      piHostReady: health.piHostReady,
      runtime: health.runtime,
      pialoVersion: health.pialoVersion,
      piProtocolVersion: health.piProtocolVersion ?? null,
    };
    emit({
      at: sample.at, source: 'server', action: 'health probe',
      detail: `http=${sample.http} timeMs=${sample.at - startedAt} status=${sample.status} runtime=${sample.runtime} piHostReady=${sample.piHostReady} version=${sample.pialoVersion}`,
    });
    return sample;
  } catch {
    if (getRuntimeKey() === scope) emit({ at: Date.now(), source: 'server', action: 'health probe failed' });
    return null;
  }
}
