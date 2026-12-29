import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { PIALO_CHEVRON_PATH, PIALO_D_PATH, PIALO_MARK_TRANSFORM } from './pialoMark';

interface PialoLogoProps {
  className?: string;
  width?: number;
  height?: number;
  isAnimated?: boolean;
}

export const PialoLogo: React.FC<PialoLogoProps> = ({
  className = '',
  width = 70,
  height = 70,
  isAnimated = false,
}) => {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const animated = isAnimated && !reducedMotion;

  return (
    <motion.svg
      width={width}
      height={height}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={t('pialoLogo.aria.logo')}
      className={cn('shrink-0 select-none text-foreground', className)}
      animate={animated ? { opacity: [1, 0.72, 1] } : undefined}
      transition={animated ? { duration: 2.4, repeat: Infinity, ease: 'easeInOut' } : undefined}
    >
      <g transform={PIALO_MARK_TRANSFORM}>
        <path d={PIALO_D_PATH} fill="currentColor" />
        <path d={PIALO_CHEVRON_PATH} fill="var(--primary-base, var(--primary, #1b6669))" />
      </g>
    </motion.svg>
  );
};
