import React from 'react';

import { ContextRing } from '@/components/chat/work-status/WorkStatusPrimitives';
import { useSubagentCostRollup } from '@/components/chat/work-status/useSubagentCostRollup';
import { useI18n } from '@/lib/i18n';
import { formatMoney } from '@/lib/money';
import { useCurrentContextReading } from './useCurrentContextReading';

export { ContextRing };

const formatTokens = (tokens: number): string => {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`;
  return String(tokens);
};

export const ContextRailTooltipDetails: React.FC = () => {
  const { t } = useI18n();
  const { sessionId, fill, limit } = useCurrentContextReading();
  const { totalCost } = useSubagentCostRollup(sessionId);
  if (!sessionId || !fill) return null;

  const lines = [
    fill.state === 'measured'
      ? t('contextUsage.tooltip.usedTokens', { tokens: formatTokens(fill.totalTokens) })
      : t('contextUsage.compacted.description'),
    t('contextUsage.tooltip.contextLimit', { tokens: formatTokens(limit) }),
    ...(totalCost !== null && totalCost > 0 ? [t('contextUsage.tooltip.cost', { cost: formatMoney(totalCost) })] : []),
  ];

  return (
    <div className="mt-1 flex flex-col gap-0.5 border-t border-edge pt-1 tabular-nums">
      {lines.map((line) => (
        <span key={line} className="typography-micro text-muted-foreground">{line}</span>
      ))}
    </div>
  );
};
