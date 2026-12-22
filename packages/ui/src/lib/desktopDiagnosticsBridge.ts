export const RENDERER_DIAGNOSTICS_SETTINGS_CHANGED_EVENT = 'pialo:renderer-diagnostics-settings-changed';

export const notifyRendererDiagnosticsSettingsChanged = (settings: {
  enabled: boolean;
  autoHeapSnapshots: boolean;
}): void => {
  window.dispatchEvent(new CustomEvent(RENDERER_DIAGNOSTICS_SETTINGS_CHANGED_EVENT, { detail: settings }));
};

type RendererDiagnosticsDesktopBridge = {
  revokeRendererDiagnostics?: (payload: { runtimeKey: string; apiBaseUrl?: string; reason: string }) => boolean;
  invoke?: (command: 'desktop_set_window_runtime_key', args: { runtimeKey: string; privateRelay?: boolean }) => Promise<void>;
};

const readDesktopDiagnosticsBridge = (): RendererDiagnosticsDesktopBridge | null => {
  if (!globalThis.window) return null;
  // SAFETY: the preload exposes this optional bridge on the window object before application code runs.
  const runtimeWindow = window as Window & { __PIALO_DESKTOP__?: RendererDiagnosticsDesktopBridge };
  return runtimeWindow.__PIALO_DESKTOP__ ?? null;
};

export const revokeDesktopRendererDiagnostics = (runtimeKey: string, apiBaseUrl = ''): void => {
  try {
    readDesktopDiagnosticsBridge()?.revokeRendererDiagnostics?.({ runtimeKey, apiBaseUrl, reason: 'runtime-switch' });
  } catch {
    return;
  }
};

export const reportDesktopRendererDiagnosticsTarget = (runtimeKey: string, privateRelay = false): void => {
  const bridge = readDesktopDiagnosticsBridge();
  if (!bridge?.invoke || !runtimeKey) return;
  void bridge.invoke('desktop_set_window_runtime_key', privateRelay ? { runtimeKey, privateRelay } : { runtimeKey }).catch(() => undefined);
};
