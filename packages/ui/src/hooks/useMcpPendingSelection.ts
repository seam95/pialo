import React from 'react';
import type { McpScope, McpStatusSnapshot } from '@pialo/contracts';

import { useMcpPendingSelectionStore } from '@/components/sections/mcp/mcpPendingSelection';
import { normalizePath } from '@/lib/pathNormalization';

export function useMcpPendingSelection(
  directory: string | null,
  status: McpStatusSnapshot | null,
  loading: boolean,
  onSelect: (scope: McpScope, name: string) => void,
): void {
  const pendingTarget = useMcpPendingSelectionStore((state) => state.pending);
  const clearPendingTarget = useMcpPendingSelectionStore((state) => state.clear);
  const onSelectRef = React.useRef(onSelect);
  onSelectRef.current = onSelect;

  React.useEffect(() => {
    if (!pendingTarget) return;
    if (status === null) {
      if (!loading) clearPendingTarget();
      return;
    }
    const normalizedDirectory = normalizePath(directory) ?? directory;
    const normalizedStatusDirectory = normalizePath(status.directory) ?? status.directory;
    if (normalizedDirectory !== normalizedStatusDirectory) return;
    const matchesScope = directory === null
      ? pendingTarget.scope === 'user'
      : pendingTarget.scope === 'project'
        && (normalizePath(pendingTarget.directory) ?? pendingTarget.directory) === normalizedDirectory;
    if (!matchesScope) {
      clearPendingTarget();
      return;
    }
    const match = status.servers.find(
      (entry) => entry.scope === pendingTarget.scope && entry.name === pendingTarget.name,
    );
    if (match) {
      onSelectRef.current(match.scope, match.name);
    }
    clearPendingTarget();
  }, [clearPendingTarget, directory, loading, pendingTarget, status]);
}
