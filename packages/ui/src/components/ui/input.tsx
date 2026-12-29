import * as React from "react"

import { cn } from "@/lib/utils"
import { CONTROL_SIZE_CLASSES } from "./control-sizes"

type InputProps = React.ComponentProps<"input"> & {
  inputSize?: "default" | "compact"
}

function Input({ className, type, inputSize = "default", ...props }: InputProps) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "tr-surface-elevated",
        "text-foreground file:text-foreground placeholder:text-muted-foreground selection:bg-interactive-selection selection:text-interactive-selection-foreground bg-[var(--surface-elevated)] appearance-none flex w-full min-w-0 rounded-md px-2.5 py-1 typography-markdown outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:typography-ui-label file:font-medium md:typography-ui-label",
        "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        inputSize === "compact" ? CONTROL_SIZE_CLASSES.compactHeight : CONTROL_SIZE_CLASSES.standardHeight,
        "tr-raised tr-field",
        className
      )}
      spellCheck={false}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      {...props}
    />
  )
}

export { Input }
