import React from 'react';

import { ClockPausedContext } from '@/hooks/clockPausedContext';
import { cn } from '@/lib/utils';
import { GLYPH_PATHS as P } from './progressGlyphArt';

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

const RunningSpinnerArt: React.FC<{ spinning: boolean }> = ({ spinning }) => (
  <>
    <path d={P.circle} strokeOpacity={0.25} />
    <path className={spinning ? 'tr-glyph-turn' : undefined} d={P.spinnerArc} />
  </>
);

const ART = {
  workflow: () => (
    <>
      <path d={P.flowChart} opacity="0.68" />
      {P.nodes.map((node, index) => (
        <path
          key={node}
          className="tr-glyph-node"
          fill="currentColor"
          stroke="none"
          style={{ animationDelay: `${(index - 2) * 1200}ms` }}
          d={node}
        />
      ))}
    </>
  ),
  subagent: () => (
    <>
      <path d={P.robotBody} />
      <path className="tr-glyph-eyes" d={P.robotEyes} />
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
      <path d={P.shellPrompt} />
      <path className="tr-glyph-blink" d={P.shellCursor} />
    </>
  ),
  image: () => (
    <>
      <path d={P.imageFrame} />
      <path className="tr-glyph-blink" d={P.imageSun} />
    </>
  ),
  pullRequest: () => (
    <>
      <path d={P.pullRequestBase} />
      <path d={P.pullRequestNode} opacity="0.68" />
      <path className="tr-glyph-blink" fill="currentColor" stroke="none" d={P.pullRequestTip} />
    </>
  ),
  extensionWait: () => (
    <>
      <path d={P.timerBody} />
      <path className="tr-glyph-hand" d={P.timerHand} />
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
        <path className="tr-glyph-fade" fill="currentColor" stroke="none" d={P.shieldFill} />
      </g>
    </>
  ),
} satisfies Record<Activity, () => React.ReactNode>;

const GlyphFrame: React.FC<{ state: Activity | 'running'; spinning?: boolean; className?: string; children: React.ReactNode }> = ({
  state,
  spinning = true,
  className,
  children,
}) => {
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
      data-progress-glyph={state}
      data-paused={paused && spinning ? '' : undefined}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
};

export const ProgressGlyph: React.FC<{ state: Activity; className?: string }> = ({ state, className }) => (
  <GlyphFrame state={state} className={className}>
    {ART[state]()}
  </GlyphFrame>
);

export const RunningSpinnerGlyph: React.FC<{ spinning?: boolean; className?: string }> = ({ spinning = true, className }) => (
  <GlyphFrame state="running" spinning={spinning} className={className}>
    <RunningSpinnerArt spinning={spinning} />
  </GlyphFrame>
);
