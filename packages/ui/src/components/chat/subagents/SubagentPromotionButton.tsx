import React from 'react';

import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';

import type { SubagentPromotionController } from './subagentPromotion';

export const SubagentPromotionButton: React.FC<{ promotion: SubagentPromotionController }> = ({ promotion }) => {
  const { t } = useI18n();
  if (promotion.promotedSessionId) {
    return (
      <Button size="xs" variant="outline" className="shrink-0" onClick={() => promotion.openSession()}>
        {t('subagents.record.openConverted')}
      </Button>
    );
  }
  if (!promotion.convertible) return null;
  return (
    <Button size="xs" variant="outline" className="shrink-0" onClick={promotion.convert}>
      {t('subagents.record.convert')}
    </Button>
  );
};

export const PromotionFailure: React.FC<{ failure: string | null }> = ({ failure }) => (
  failure ? <p className="typography-micro text-[var(--status-error)]" dir="auto">{failure}</p> : null
);
