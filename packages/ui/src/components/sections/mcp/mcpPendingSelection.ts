import { create } from 'zustand';
import type { McpScope } from '@pialo/contracts';

export interface McpPendingTarget {
  scope: McpScope;
  name: string;
  directory: string | null;
}

export const useMcpPendingSelectionStore = create<{
  pending: McpPendingTarget | null;
  request: (target: McpPendingTarget) => void;
  clear: () => void;
}>((set) => ({
  pending: null,
  request: (target) => set({ pending: target }),
  clear: () => set({ pending: null }),
}));
