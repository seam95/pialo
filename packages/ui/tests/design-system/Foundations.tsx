import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';

const COLORS = [
  { name: 'surface-background', role: 'canvas' },
  { name: 'surface-muted', role: 'sidebar and secondary area' },
  { name: 'surface-elevated', role: 'fields, cards and popovers' },
  { name: 'surface-foreground', role: 'primary text' },
  { name: 'surface-muted-foreground', role: 'secondary text' },
  { name: 'interactive-border', role: 'resting border' },
  { name: 'interactive-hover', role: 'interactive hover' },
  { name: 'interactive-selection', role: 'selected state' },
  { name: 'interactive-focus-ring', role: 'focus indicator' },
  { name: 'primary', role: 'brand and explicit highlights' },
  { name: 'primary-foreground', role: 'text on primary' },
  { name: 'status-success', role: 'success' },
  { name: 'status-warning', role: 'needs attention' },
  { name: 'status-error', role: 'error' },
  { name: 'status-info', role: 'running and information' },
  { name: 'syntax-background', role: 'code surface' },
];

const TYPOGRAPHY = [
  { id: 'ui-header', className: 'typography-ui-header', sample: 'Interface header' },
  { id: 'ui-section', className: 'typography-ui-section', sample: 'Section heading' },
  { id: 'ui-label', className: 'typography-ui-label', sample: 'Control label' },
  { id: 'meta', className: 'typography-meta', sample: 'Supporting metadata' },
  { id: 'micro', className: 'typography-micro', sample: 'Compact caption' },
  { id: 'settings-page-title', className: 'typography-settings-page-title', sample: 'Page title' },
  { id: 'markdown', className: 'typography-markdown', sample: 'Message body and prose' },
  { id: 'code', className: 'typography-code', sample: 'const radius = 8;' },
];

const RADII = [
  { id: 'sm', className: 'rounded-sm' },
  { id: 'md', className: 'rounded-md' },
  { id: 'lg', className: 'rounded-lg' },
  { id: 'xl', className: 'rounded-xl' },
  { id: 'full', className: 'rounded-full' },
  { id: 'window', className: 'tr-window-corners' },
];

const SPACING = [
  { id: 'p-1', className: 'p-1' },
  { id: 'p-2', className: 'p-2' },
  { id: 'p-3', className: 'p-3' },
  { id: 'p-4', className: 'p-4' },
  { id: 'p-6', className: 'p-6' },
  { id: 'p-8', className: 'p-8' },
];

const SHADOWS = [
  { id: 'sm', className: 'shadow-sm' },
  { id: 'md', className: 'shadow-md' },
  { id: 'lg', className: 'shadow-lg' },
];

const LAYERS = [
  { id: 'base', className: 'z-base' },
  { id: 'raised', className: 'z-raised' },
  { id: 'overlay', className: 'z-overlay' },
  { id: 'modal', className: 'z-modal' },
  { id: 'dropdown', className: 'z-dropdown' },
  { id: 'popover', className: 'z-popover' },
  { id: 'tooltip', className: 'z-tooltip' },
  { id: 'toast', className: 'z-toast' },
];

const SectionHeading: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h3 className="typography-settings-section-title text-foreground">{children}</h3>
);

export const Foundations: React.FC = () => (
  <section data-example="foundations" className="space-y-8">
    <h2 className="typography-settings-page-title text-foreground">Foundations</h2>

    <div data-foundations-section="colors" className="space-y-3">
      <SectionHeading>Colors</SectionHeading>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {COLORS.map((color) => (
          <div key={color.name} data-foundation-color={color.name} className="flex items-center gap-3">
            <span
              data-foundation-swatch
              className="size-8 shrink-0 rounded-sm border border-edge-muted"
              style={{ backgroundColor: `var(--${color.name})` }}
            />
            <span className="min-w-0">
              <code className="block truncate font-mono typography-micro text-foreground">{`--${color.name}`}</code>
              <span className="block text-muted-foreground typography-micro">{color.role}</span>
            </span>
          </div>
        ))}
      </div>
    </div>

    <div data-foundations-section="typography" className="space-y-3">
      <SectionHeading>Typography</SectionHeading>
      <div className="space-y-2">
        {TYPOGRAPHY.map((sample) => (
          <div key={sample.id} data-foundation-typography={sample.id} className={sample.className}>
            {sample.sample}
          </div>
        ))}
      </div>
    </div>

    <div data-foundations-section="radius" className="space-y-3">
      <SectionHeading>Radius</SectionHeading>
      <div className="flex flex-wrap items-end gap-4">
        {RADII.map((radius) => (
          <div key={radius.id} className="flex flex-col items-center gap-1">
            <span
              data-foundation-radius={radius.id}
              className={`size-12 border border-edge-strong bg-surface-muted ${radius.className}`}
            />
            <code className="font-mono typography-micro text-muted-foreground">{radius.className}</code>
          </div>
        ))}
      </div>
    </div>

    <div data-foundations-section="spacing" className="space-y-3">
      <SectionHeading>Spacing</SectionHeading>
      <div className="flex flex-wrap items-end gap-4">
        {SPACING.map((space) => (
          <div key={space.id} className="flex flex-col items-center gap-1">
            <div
              data-foundation-spacing={space.id}
              className={`border border-edge-muted bg-surface-muted ${space.className}`}
            >
              <span className="block size-2 bg-foreground" />
            </div>
            <code className="font-mono typography-micro text-muted-foreground">{space.className}</code>
          </div>
        ))}
      </div>
    </div>

    <div data-foundations-section="shadows" className="space-y-3">
      <SectionHeading>Shadows</SectionHeading>
      <div className="flex flex-wrap gap-6">
        {SHADOWS.map((shadow) => (
          <div key={shadow.id} className="flex flex-col items-center gap-2">
            <span
              data-foundation-shadow={shadow.id}
              className={`size-16 rounded-lg bg-surface-elevated ${shadow.className}`}
            />
            <code className="font-mono typography-micro text-muted-foreground">{shadow.className}</code>
          </div>
        ))}
      </div>
    </div>

    <div data-foundations-section="icons" className="space-y-3">
      <SectionHeading>Icons</SectionHeading>
      <div className="flex items-center gap-4 text-foreground">
        <span data-foundation-icon="check"><Icon name="check" className="size-4" /></span>
        <span data-foundation-icon="search"><Icon name="search" className="size-4" /></span>
        <span data-foundation-icon="more"><Icon name="more" className="size-4" /></span>
      </div>
    </div>

    <div data-foundations-section="focus" className="space-y-3">
      <SectionHeading>Focus</SectionHeading>
      <div className="flex items-center gap-2">
        <Button id="foundations-focus-anchor" size="sm" variant="outline">Before</Button>
        <Button id="foundations-focus-target" size="sm">Focus target</Button>
      </div>
    </div>

    <div data-foundations-section="layers" className="space-y-3">
      <SectionHeading>Layers</SectionHeading>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {LAYERS.map((layer) => (
          <div
            key={layer.id}
            data-foundation-layer={layer.id}
            className={`relative rounded-sm border border-edge-muted bg-surface-muted px-2 py-1 font-mono typography-micro text-muted-foreground ${layer.className}`}
          >
            {layer.id}
          </div>
        ))}
      </div>
    </div>

    <div data-foundations-section="motion" className="space-y-3">
      <SectionHeading>Motion</SectionHeading>
      <div
        data-foundation-motion="popup"
        className="tr-popup-motion inline-flex rounded-md border border-edge-muted bg-surface-elevated px-3 py-1.5 typography-meta text-foreground"
      >
        Popup spring sample
      </div>
    </div>
  </section>
);
