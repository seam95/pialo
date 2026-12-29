const circlePath = (cx: number, cy: number, r: number) => (
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`
);

const roundRectPath = (x: number, y: number, w: number, h: number, rx: number) => (
  `M${x + rx} ${y}h${w - 2 * rx}a${rx} ${rx} 0 0 1 ${rx} ${rx}v${h - 2 * rx}a${rx} ${rx} 0 0 1 ${-rx} ${rx}h${-(w - 2 * rx)}a${rx} ${rx} 0 0 1 ${-rx} ${-rx}v${-(h - 2 * rx)}a${rx} ${rx} 0 0 1 ${rx} ${-rx}Z`
);

export const GLYPH_PATHS = {
  circle: circlePath(12, 12, 10),
  spinnerArc: 'M12 2a10 10 0 0 1 10 10',
  flowChart: `${roundRectPath(3, 3, 8, 8, 2)}M7 11v4a2 2 0 0 0 2 2h4${roundRectPath(13, 13, 8, 8, 2)}`,
  nodes: [
    roundRectPath(4.5, 4.5, 5, 5, 1),
    roundRectPath(14.5, 14.5, 5, 5, 1),
  ],
  robotBody: `M12 8V4H8${roundRectPath(4, 8, 16, 12, 2)}M2 14h2M20 14h2`,
  robotEyes: 'M9 -1v2M15 -1v2',
  teamPrimary: `${circlePath(9, 7, 4)}M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2`,
  teamSecondary: 'M16 3.128a4 4 0 0 1 0 7.744M22 21v-2a4 4 0 0 0-3-3.87',
  shellPrompt: 'm4 17 6-6-6-6',
  shellCursor: 'M12 19h8',
  imageFrame: `${roundRectPath(3, 3, 18, 18, 2)}m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21`,
  imageSun: circlePath(9, 9, 2),
  pullRequestBase: `${circlePath(6, 6, 3)}M13 6h3a2 2 0 0 1 2 2v7M6 9v12`,
  pullRequestNode: circlePath(18, 18, 3),
  pullRequestTip: circlePath(18, 18, 2.5),
  timerBody: `M10 2h4${circlePath(12, 14, 8)}`,
  timerHand: 'M12 14v-4.5',
  pulse: 'M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2',
  questionMark: 'M9 9.5a3 2.5 0 016 0c0 2-2 2-3 3.5M12 17h.01',
  shield: 'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z',
  shieldFill: 'M18 12.8c0 3.7-2.6 5.7-6 6.9-3.4-1.2-6-3.2-6-6.9V7.3c1.8-.2 3.9-1.1 5.5-2.3a.8.8 0 0 1 1 0c1.6 1.2 3.7 2.1 5.5 2.3z',
};
