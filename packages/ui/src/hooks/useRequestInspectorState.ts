import React from 'react';
import type { SessionContextRequestSnapshot } from '@pialo/contracts';

import {
  resolveRequestTargetFocus,
  type RequestInspectTarget,
  type RequestItemFilter,
  type RequestItemSort,
} from '@/components/layout/context-inspector/contextInspectorModel';

export interface RequestInspectorStateOptions {
  snapshot: SessionContextRequestSnapshot | null;
  pendingFocus: RequestInspectTarget | null;
  stepId: string | null;
  onFocusConsumed: () => void;
}

export interface RequestInspectorState {
  filter: RequestItemFilter;
  setFilter: (filter: RequestItemFilter) => void;
  diffOnly: boolean;
  toggleDiffOnly: () => void;
  sort: RequestItemSort;
  toggleSort: () => void;
  selectedId: string | null;
  selectItem: (id: string) => void;
  expandedId: string | null;
  toggleExpanded: (id: string) => void;
}

export function useRequestInspectorState(options: RequestInspectorStateOptions): RequestInspectorState {
  const [filter, setFilter] = React.useState<RequestItemFilter>('all');
  const [diffOnly, setDiffOnly] = React.useState(false);
  const [sort, setSort] = React.useState<RequestItemSort>('order');
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [expandedId, setExpandedId] = React.useState<string | null>(null);

  const pendingRef = React.useRef(options.pendingFocus);
  const onFocusConsumedRef = React.useRef(options.onFocusConsumed);

  React.useEffect(() => {
    pendingRef.current = options.pendingFocus;
  }, [options.pendingFocus]);

  React.useEffect(() => {
    onFocusConsumedRef.current = options.onFocusConsumed;
  }, [options.onFocusConsumed]);

  React.useEffect(() => {
    setSelectedId(null);
    setExpandedId(null);
  }, [options.stepId]);

  React.useEffect(() => {
    const target = pendingRef.current;
    if (options.snapshot === null || target === null) return;
    pendingRef.current = null;
    if (target.category !== undefined) setFilter(target.category);
    const id = resolveRequestTargetFocus(options.snapshot, target);
    if (id !== null) {
      setSelectedId(id);
      setExpandedId(id);
    }
    onFocusConsumedRef.current();
  }, [options.snapshot]);

  return {
    filter,
    setFilter,
    diffOnly,
    toggleDiffOnly: () => setDiffOnly((value) => !value),
    sort,
    toggleSort: () => setSort((value) => (value === 'order' ? 'size' : 'order')),
    selectedId,
    selectItem: setSelectedId,
    expandedId,
    toggleExpanded: (id: string) => setExpandedId((current) => (current === id ? null : id)),
  };
}
