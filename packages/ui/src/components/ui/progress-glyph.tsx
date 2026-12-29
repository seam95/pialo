import React from 'react';

import { ClockPausedContext } from '@/hooks/clockPausedContext';
import { cn } from '@/lib/utils';
import { GLYPH_CUTS, GLYPH_PATHS as P } from './progressGlyphArt';

export type Activity =
  | 'workflow'
  | 'subagent'
  | 'subsession'
  | 'shell'
  | 'image'
  | 'pullRequest'
  | 'extensionWait'
  | 'projectAction'
  | 'question'
  | 'permission';

const ART = {
  workflow: () => (
    <>
      <path d={P.flowChart} opacity="0.68" />
      {P.nodes.map((node, index) => (
        <path
          key={node}
          className="tr-glyph-node"
          style={{ animationDelay: `${(index - 4) * 600}ms` }}
          d={node}
        />
      ))}
    </>
  ),
  subagent: () => (
    <>
      <path d={GLYPH_CUTS.subagent[1]} />
      <path className="tr-glyph-eyes" d={P.eyes} />
    </>
  ),
  subsession: () => (
    <>
      <path d={P.teamPrimary} />
      <path className="tr-glyph-blink" d={P.teamSecondary} />
    </>
  ),
  shell: () => (
    <>
      <path d={GLYPH_CUTS.shell[1]} />
      <path className="tr-glyph-blink" d={P.cursor} />
    </>
  ),
  image: () => (
    <>
      <path d={GLYPH_CUTS.image[1]} />
      <path className="tr-glyph-blink" d={P.sun} />
    </>
  ),
  pullRequest: () => (
    <>
      <path d={P.pullRequest} />
      <path className="tr-glyph-blink" d={P.branchTip} />
    </>
  ),
  extensionWait: () => (
    <>
      <path d={GLYPH_CUTS.extensionWait[1]} />
      <path className="tr-glyph-hand" d={P.hand} />
    </>
  ),
  projectAction: () => (
    <g className="tr-glyph-beat">
      <path d={P.pulse} />
    </g>
  ),
  question: () => (
    <>
      <path d={P.circle} />
      <path className="tr-glyph-sway" d={P.questionMark} />
    </>
  ),
  permission: () => (
    <>
      <path d={P.shield} />
      <g className="tr-glyph-fill">
        <path className="tr-glyph-fade" d={P.shieldFill} />
      </g>
    </>
  ),
} satisfies Record<Activity, () => React.ReactNode>;

export const ProgressGlyph: React.FC<{ state: Activity; className?: string }> = ({ state, className }) => {
  const paused = React.useContext(ClockPausedContext);
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={cn('size-3 shrink-0', className)}
      data-progress-glyph={state}
      data-paused={paused ? '' : undefined}
      aria-hidden="true"
    >
      {ART[state]()}
    </svg>
  );
};

export const RunningSpinnerGlyph: React.FC<{ spinning?: boolean; className?: string }> = ({ spinning = true, className }) => {
  const paused = React.useContext(ClockPausedContext);
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn('size-3 shrink-0', className)}
      data-progress-glyph="running"
      data-paused={paused && spinning ? '' : undefined}
      aria-hidden="true"
    >
      <path d={P.spinnerTrack} strokeOpacity={0.25} />
      <path className={spinning ? 'tr-glyph-turn' : undefined} d={P.spinnerArc} />
    </svg>
  );
};
