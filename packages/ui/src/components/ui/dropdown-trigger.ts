import { cva } from 'class-variance-authority';

import { CONTROL_SIZE_CLASSES } from './control-sizes';

export const dropdownTriggerVariants = cva(
  [
    'tr-surface-elevated tr-raised flex items-center justify-between gap-1.5 rounded-md bg-[var(--surface-elevated)] text-foreground',
    'aria-invalid:[--tr-raised-edge:var(--status-error)]',
    'typography-ui-label whitespace-nowrap text-start',
    'transition-[background-color,box-shadow] duration-120 ease-out',
    'hover:bg-interactive-hover data-[popup-open]:bg-interactive-active',
    'disabled:cursor-not-allowed disabled:opacity-50',
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='text-'])]:text-muted-foreground",
  ].join(' '),
  {
    variants: {
      size: {
        default: `${CONTROL_SIZE_CLASSES.compactHeight} ${CONTROL_SIZE_CLASSES.compactMinHeight} px-2.5 [&_svg:not([class*='size-'])]:size-4`,
        mobile: `${CONTROL_SIZE_CLASSES.standardHeight} ${CONTROL_SIZE_CLASSES.standardMinHeight} px-3 [&_svg:not([class*='size-'])]:size-4`,
        touch: `${CONTROL_SIZE_CLASSES.touchHeight} ${CONTROL_SIZE_CLASSES.touchMinHeight} px-3 [&_svg:not([class*='size-'])]:size-4`,
      },
    },
    defaultVariants: {
      size: 'default',
    },
  },
);
