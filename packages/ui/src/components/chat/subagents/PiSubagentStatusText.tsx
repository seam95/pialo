import React from 'react';
import type { WireSubagentSummary } from '@pialo/contracts';

import { useI18n } from '@/lib/i18n';
import { useConfigStore } from '@/stores/useConfigStore';

import { subagentModelLabel, subagentStatusLabelKey } from './panel';
import { usePiSubagentDurationLabel } from './subagentDuration';

export const PiSubagentStatusText: React.FC<{ summary: WireSubagentSummary }> = ({ summary }) => {
  const { t } = useI18n();
  const providers = useConfigStore((state) => state.providers);
  const duration = usePiSubagentDurationLabel(summary);
  const statusLabel = t(subagentStatusLabelKey(summary.status));
  const modelLabel = subagentModelLabel(summary, providers);
  const segments = [
    { key: 'status', text: statusLabel, tabular: false },
    ...(duration ? [{ key: 'duration', text: duration, tabular: true }] : []),
    ...(modelLabel ? [{ key: 'model', text: modelLabel, tabular: false }] : []),
  ];
  return (
    <>
      {segments.map((segment, index) => (
        <React.Fragment key={segment.key}>
          {index > 0 ? <span aria-hidden="true"> · </span> : null}
          <span className={segment.tabular ? 'tabular-nums' : undefined}>{segment.text}</span>
        </React.Fragment>
      ))}
    </>
  );
};
