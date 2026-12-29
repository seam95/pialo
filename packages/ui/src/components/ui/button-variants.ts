import { cva } from "class-variance-authority"

import { cn } from "@/lib/utils"
import { CONTROL_SIZE_CLASSES } from "./control-sizes"

const SOLID_PRIMARY = [
  "tr-raised-button",
  "bg-foreground text-background",
  "border border-transparent",
  "hover:bg-foreground/90",
  "active:bg-foreground/82",
].join(" ")

const SOLID_DESTRUCTIVE = [
  "tr-raised-button",
  "bg-destructive text-destructive-foreground",
  "border border-transparent",
  "hover:bg-destructive/90",
  "active:bg-destructive/82",
].join(" ")

const TINT_INFO = [
  "tr-raised-button",
  "bg-[color-mix(in_srgb,var(--status-info)_8%,var(--surface-elevated))]",
  "text-[var(--info-text)]",
  "border border-[color-mix(in_srgb,var(--status-info)_22%,transparent)]",
  "hover:bg-[color-mix(in_srgb,var(--status-info)_13%,var(--surface-elevated))]",
  "active:bg-[color-mix(in_srgb,var(--status-info)_18%,var(--surface-elevated))]",
].join(" ")

export const buttonVariants = cva(
  [
    "group relative inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md typography-ui-label font-medium shrink-0 select-none",
    "transition-[background-color,border-color,color,opacity,transform] duration-120 ease-out",
    "aria-invalid:border-destructive",
    "disabled:pointer-events-none disabled:opacity-50",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  ],
  {
    variants: {
      variant: {
        default: SOLID_PRIMARY,
        destructive: SOLID_DESTRUCTIVE,
        info: TINT_INFO,
        neutral:
          "tr-raised bg-secondary text-secondary-foreground hover:bg-interactive-hover active:bg-interactive-active",
        outline:
          "tr-surface-elevated tr-raised bg-[var(--surface-elevated)] text-foreground hover:bg-interactive-hover active:bg-interactive-active",
        chip: cn(
          "border border-edge-muted bg-transparent text-muted-foreground hover:border-edge-strong hover:bg-interactive-hover hover:text-foreground",
          "aria-pressed:border-edge-strong aria-pressed:bg-interactive-selection aria-pressed:text-interactive-selection-foreground",
          "aria-pressed:hover:bg-interactive-selection aria-pressed:hover:text-interactive-selection-foreground",
        ),
        secondary:
          "border border-edge-muted bg-secondary text-secondary-foreground hover:bg-interactive-hover active:bg-interactive-active",
        ghost:
          "text-muted-foreground hover:bg-interactive-hover hover:text-foreground active:bg-interactive-active",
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
