import { cva } from "class-variance-authority"

import { cn } from "@/lib/utils"
import { CONTROL_SIZE_CLASSES } from "./control-sizes"

const TINT_PRIMARY = [
  "tr-raised-button",
  "bg-[color-mix(in_srgb,var(--primary-base)_10%,var(--background))]",
  "text-[var(--primary-text)]",
  "border border-[color-mix(in_srgb,var(--primary-base)_12%,transparent)]",
  "hover:bg-[color-mix(in_srgb,var(--primary-base)_16%,var(--background))]",
  "active:bg-[color-mix(in_srgb,var(--primary-base)_22%,var(--background))]",
  "dark:bg-[color-mix(in_srgb,var(--primary-base)_16%,transparent)]",
  "dark:border-[color-mix(in_srgb,var(--primary-base)_20%,transparent)]",
  "dark:hover:bg-[color-mix(in_srgb,var(--primary-base)_22%,transparent)]",
  "dark:active:bg-[color-mix(in_srgb,var(--primary-base)_30%,transparent)]",
].join(" ")

const TINT_DESTRUCTIVE = [
  "tr-raised-button",
  "bg-[color-mix(in_srgb,var(--status-error)_7%,var(--background))]",
  "text-[var(--error-text)]",
  "border border-[color-mix(in_srgb,var(--status-error)_9%,transparent)]",
  "hover:bg-[color-mix(in_srgb,var(--status-error)_11%,var(--background))]",
  "active:bg-[color-mix(in_srgb,var(--status-error)_16%,var(--background))]",
  "dark:bg-[color-mix(in_srgb,var(--status-error)_9%,transparent)]",
  "dark:border-[color-mix(in_srgb,var(--status-error)_14%,transparent)]",
  "dark:hover:bg-[color-mix(in_srgb,var(--status-error)_14%,transparent)]",
  "dark:active:bg-[color-mix(in_srgb,var(--status-error)_20%,transparent)]",
].join(" ")

const TINT_INFO = [
  "tr-raised-button",
  "bg-[color-mix(in_srgb,var(--status-info)_4%,var(--background))]",
  "text-[var(--info-text)]",
  "border border-[color-mix(in_srgb,var(--status-info)_8%,transparent)]",
  "hover:bg-[color-mix(in_srgb,var(--status-info)_7%,var(--background))]",
  "active:bg-[color-mix(in_srgb,var(--status-info)_10%,var(--background))]",
  "dark:bg-[color-mix(in_srgb,var(--status-info)_7%,transparent)]",
  "dark:border-[color-mix(in_srgb,var(--status-info)_12%,transparent)]",
  "dark:hover:bg-[color-mix(in_srgb,var(--status-info)_10%,transparent)]",
  "dark:active:bg-[color-mix(in_srgb,var(--status-info)_14%,transparent)]",
].join(" ")

export const buttonVariants = cva(
  [
    "group relative inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md typography-ui-label font-medium shrink-0 select-none",
    "transition-[background-color,border-color,color,opacity] duration-150 ease-out",
    "aria-invalid:border-destructive",
    "disabled:pointer-events-none disabled:opacity-50",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  ],
  {
    variants: {
      variant: {
        default: TINT_PRIMARY,
        destructive: TINT_DESTRUCTIVE,
        info: TINT_INFO,
        neutral:
          "tr-raised bg-secondary text-secondary-foreground hover:[background-image:linear-gradient(var(--interactive-hover),var(--interactive-hover))] active:[background-image:linear-gradient(var(--interactive-active),var(--interactive-active))]",
        outline:
          "tr-surface-elevated tr-raised bg-[var(--surface-background)] dark:bg-surface-elevated text-foreground hover:[background-image:linear-gradient(var(--interactive-hover),var(--interactive-hover))] active:[background-image:linear-gradient(var(--interactive-active),var(--interactive-active))]",
        chip: cn(
          "bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)] text-foreground hover:bg-interactive-hover hover:text-foreground",
          "aria-pressed:bg-interactive-selection aria-pressed:text-interactive-selection-foreground",
          "aria-pressed:hover:bg-interactive-selection aria-pressed:hover:text-interactive-selection-foreground",
        ),
        secondary:
          "bg-secondary text-secondary-foreground hover:[background-image:linear-gradient(var(--interactive-hover),var(--interactive-hover))] active:[background-image:linear-gradient(var(--interactive-active),var(--interactive-active))]",
        ghost:
          "text-foreground hover:bg-interactive-hover hover:text-foreground",
        link: "text-[var(--primary-text)] underline-offset-4 hover:underline",
      },
      size: {
        default: `${CONTROL_SIZE_CLASSES.standardHeight} px-3 has-[>svg]:px-2.5`,
        sm: `${CONTROL_SIZE_CLASSES.compactHeight} gap-1.5 px-2.5 has-[>svg]:px-2`,
        xs: `${CONTROL_SIZE_CLASSES.buttonXsHeight} gap-1 px-2 typography-micro has-[>svg]:px-1.5 rounded-sm`,
        lg: `${CONTROL_SIZE_CLASSES.buttonLgHeight} px-4 has-[>svg]:px-3.5 rounded-lg`,
        icon: CONTROL_SIZE_CLASSES.icon,
        "icon-sm": CONTROL_SIZE_CLASSES.iconSm,
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)
