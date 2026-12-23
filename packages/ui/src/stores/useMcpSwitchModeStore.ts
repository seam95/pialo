import { create } from 'zustand';
import { updateDesktopSettings } from '@/lib/persistence';

interface McpSwitchModeState {
  runtimeOnly: boolean;
  setRuntimeOnly: (runtimeOnly: boolean) => void;
}

export const useMcpSwitchModeStore = create<McpSwitchModeState>()((set) => ({
  runtimeOnly: false,
  setRuntimeOnly: (runtimeOnly) => {
    set({ runtimeOnly });
    void updateDesktopSettings({ mcpSwitchRuntimeOnly: runtimeOnly });
  },
}));

export const readMcpSwitchRuntimeOnly = (): boolean => useMcpSwitchModeStore.getState().runtimeOnly;

export const writeMcpSwitchRuntimeOnly = (value: boolean): void => {
  useMcpSwitchModeStore.setState({ runtimeOnly: value });
};
