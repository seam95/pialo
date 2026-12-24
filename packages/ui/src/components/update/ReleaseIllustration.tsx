import type { ReleasePresentationPalette } from '@pialo/contracts';
import React from 'react';
import { resolvePresentationViewBox, type Presentation } from './presentation';

const PAINT_BY_TOKEN = {
  accent: 'var(--primary-base)',
  muted: 'var(--surface-muted-foreground)',
  paper: 'var(--surface-background)',
  tint: 'var(--release-tint, color-mix(in srgb, var(--primary-base) 18%, var(--surface-background)))',
  none: 'none',
} as const satisfies Record<ReleasePresentationPalette, string>;

export function ReleaseIllustration({
  presentation,
  className,
}: {
  presentation: Presentation;
  className?: string;
}) {
  const patternId = React.useId();
  const { width, height } = resolvePresentationViewBox(presentation);
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${width} ${height}`}
      className={className}
      strokeLinejoin="round"
      strokeLinecap="round"
      style={{ maskImage: 'radial-gradient(ellipse, black 42%, transparent 73%)' }}
    >
      <defs>
        <pattern id={patternId} width="28" height="16" patternUnits="userSpaceOnUse">
          <path d="M0 8L14 0L28 8L14 16Z" stroke="currentColor" fill="none" opacity=".14" strokeWidth=".5" />
          <circle cy="8" r=".9" fill="currentColor" opacity=".35" />
        </pattern>
      </defs>
      <rect width={width} height={height} fill={`url(#${patternId})`} />
      {presentation.paths.map((path, index) => (
        <path
          key={index}
          d={path.d}
          stroke={PAINT_BY_TOKEN[path.stroke ?? 'accent']}
          fill={PAINT_BY_TOKEN[path.fill ?? 'none']}
          strokeWidth={path.width ?? 1.4}
          opacity={path.opacity}
          transform={path.transform}
          strokeDasharray={path.dashed ? '3 3' : undefined}
        />
      ))}
    </svg>
  );
}
