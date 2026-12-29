import * as React from "react"
import { Popover as BasePopover } from "@base-ui/react/popover"

import { cn } from "@/lib/utils"
import { useHeightMorphRef } from "@/lib/motion/useSizeMorph"
import { dropdownMenuPopupClass } from "./dropdown-menu.styles"
import { GlassRedrawGuard } from "./glass-redraw-guard"
import { OverlayContainerContext } from "./overlay-container"

type AsChildProps = { asChild?: boolean }
type AsChildRenderProps = {
  render?: React.ReactElement
  children?: React.ReactNode
}

function renderFromAsChild(asChild: boolean | undefined, children: React.ReactNode) {
  if (asChild && React.isValidElement(children)) {
    return { render: children } satisfies AsChildRenderProps
  }
  return { children }
}

function Popover({ ...props }: React.ComponentProps<typeof BasePopover.Root>) {
  return <BasePopover.Root {...props} />
}

function PopoverTrigger({
  asChild,
  children,
  render,
  ...props
}: React.ComponentProps<typeof BasePopover.Trigger> & AsChildProps) {
  const rendered = render !== undefined ? { render, children } : renderFromAsChild(asChild, children)
  return <BasePopover.Trigger data-slot="popover-trigger" {...props} {...rendered} />
}

function PopoverPortal({
  container,
  ...props
}: React.ComponentProps<typeof BasePopover.Portal>) {
  const overlayContainer = React.useContext(OverlayContainerContext)
  return <BasePopover.Portal container={container ?? overlayContainer ?? undefined} {...props} />
}

function PopoverTitle({ className, ...props }: React.ComponentProps<typeof BasePopover.Title>) {
  return (
    <BasePopover.Title
      data-slot="popover-title"
      className={cn("typography-ui-label font-semibold text-foreground", className)}
      {...props}
    />
  )
}

function PopoverDescription({ className, ...props }: React.ComponentProps<typeof BasePopover.Description>) {
  return (
    <BasePopover.Description
      data-slot="popover-description"
      className={cn("typography-meta text-muted-foreground", className)}
      {...props}
    />
  )
}

type PopoverPositionerProps = React.ComponentProps<typeof BasePopover.Positioner>

type PopoverContentProps = Omit<React.ComponentProps<typeof BasePopover.Popup>, "className" | "style" | "children"> & {
  side?: PopoverPositionerProps["side"]
  align?: PopoverPositionerProps["align"]
  sideOffset?: PopoverPositionerProps["sideOffset"]
  alignOffset?: PopoverPositionerProps["alignOffset"]
  anchor?: PopoverPositionerProps["anchor"]
  collisionBoundary?: PopoverPositionerProps["collisionBoundary"]
  collisionAvoidance?: PopoverPositionerProps["collisionAvoidance"]
  collisionPadding?: PopoverPositionerProps["collisionPadding"]
  container?: React.ComponentProps<typeof BasePopover.Portal>["container"]
  positionerClassName?: string
  className?: string
  style?: React.CSSProperties
  children?: React.ReactNode
}

function PopoverContent({
  side,
  align,
  sideOffset = 4,
  alignOffset,
  anchor,
  collisionBoundary,
  collisionAvoidance,
  collisionPadding,
  container,
  positionerClassName,
  className,
  style,
  children,
  ref,
  ...props
}: PopoverContentProps) {
  const morphHeight = useHeightMorphRef()
  const setPopupRef = React.useCallback((node: HTMLDivElement | null) => {
    morphHeight(node)
    const cleanup = ref instanceof Function ? ref(node) : undefined
    if (ref && !(ref instanceof Function)) ref.current = node
    return () => {
      morphHeight(null)
      if (cleanup instanceof Function) cleanup()
      else if (ref instanceof Function) ref(null)
      else if (ref) ref.current = null
    }
  }, [morphHeight, ref])

  return (
    <PopoverPortal container={container}>
      <BasePopover.Positioner
        side={side}
        align={align}
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        anchor={anchor}
        collisionBoundary={collisionBoundary}
        collisionAvoidance={collisionAvoidance}
        collisionPadding={collisionPadding}
        className={cn("app-region-no-drag z-popover", positionerClassName)}
      >
        <BasePopover.Popup
          ref={setPopupRef}
          data-slot="popover-content"
          style={{
            color: "var(--surface-elevated-foreground)",
            ...style,
          }}
          className={cn(dropdownMenuPopupClass, className)}
          {...props}
        >
          {children}
          <GlassRedrawGuard />
        </BasePopover.Popup>
      </BasePopover.Positioner>
    </PopoverPortal>
  )
}

export {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverPortal,
  PopoverTitle,
  PopoverTrigger,
}
