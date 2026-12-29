import React from 'react';

import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import { afterDelay } from '@/lib/timing/afterDelay';
import { scheduleNextFrame } from '@/lib/timing/nextFrame';

export type TickerPart =
  | { kind: 'static'; key: string; text: string }
  | {
      kind: 'digit';
      key: string;
      from: string;
      to: string;
      direction: 'up' | 'down';
    };

export type NumberTickerState = {
  rolling: boolean;
  settled: boolean;
  parts: readonly TickerPart[];
};

const ROLL_SETTLE_MS = 320;
const NUMBER_RUN = /\d+(?:\.\d+)?/g;

type NumberRunMatch = {
  raw: string;
  integer: string;
  fraction: string;
  numeric: number;
};

type ParsedTickerRuns = {
  runs: NumberRunMatch[];
  chunks: Array<{ type: 'text'; value: string } | { type: 'run'; index: number }>;
};

const parseRuns = (text: string): ParsedTickerRuns => {
  const runs: NumberRunMatch[] = [];
  const chunks: Array<{ type: 'text'; value: string } | { type: 'run'; index: number }> = [];
  let lastIndex = 0;
  for (const match of text.matchAll(NUMBER_RUN)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      chunks.push({ type: 'text', value: text.slice(lastIndex, start) });
    }
    const raw = match[0];
    const [integer = '', fraction = ''] = raw.split('.');
    const runIndex = runs.length;
    runs.push({ raw, integer, fraction, numeric: Number.parseFloat(raw) });
    chunks.push({ type: 'run', index: runIndex });
    lastIndex = start + raw.length;
  }
  if (lastIndex < text.length) {
    chunks.push({ type: 'text', value: text.slice(lastIndex) });
  }
  return { runs, chunks };
};

export const buildTickerParts = (fromText: string, toText: string): TickerPart[] => {
  const previous = parseRuns(fromText);
  const next = parseRuns(toText);
  const parts: TickerPart[] = [];

  for (let chunkIndex = 0; chunkIndex < next.chunks.length; chunkIndex += 1) {
    const chunk = next.chunks[chunkIndex]!;
    if (chunk.type === 'text') {
      parts.push({ kind: 'static', key: `t:${chunkIndex}:${chunk.value}`, text: chunk.value });
      continue;
    }

    const nextRun = next.runs[chunk.index]!;
    const prevRun = previous.runs[chunk.index];
    const direction: 'up' | 'down' = prevRun !== undefined && nextRun.numeric < prevRun.numeric ? 'down' : 'up';

    const nextIntLen = nextRun.integer.length;
    const prevIntLen = prevRun?.integer.length ?? 0;
    for (let position = 0; position < nextIntLen; position += 1) {
      const fromRight = nextIntLen - 1 - position;
      const toDigit = nextRun.integer[position]!;
      const prevPos = prevIntLen - 1 - fromRight;
      const fromDigit = prevRun && prevPos >= 0 ? prevRun.integer[prevPos]! : toDigit;
      if (fromDigit !== toDigit) {
        parts.push({
          kind: 'digit',
          key: `r:${chunk.index}:i:${fromRight}`,
          from: fromDigit,
          to: toDigit,
          direction,
        });
      } else {
        parts.push({
          kind: 'static',
          key: `r:${chunk.index}:i:${fromRight}`,
          text: toDigit,
        });
      }
    }

    if (nextRun.raw.includes('.')) {
      parts.push({ kind: 'static', key: `r:${chunk.index}:dot`, text: '.' });
      for (let position = 0; position < nextRun.fraction.length; position += 1) {
        const toDigit = nextRun.fraction[position]!;
        const fromDigit = prevRun && position < prevRun.fraction.length ? prevRun.fraction[position]! : toDigit;
        if (fromDigit !== toDigit) {
          parts.push({
            kind: 'digit',
            key: `r:${chunk.index}:f:${position}`,
            from: fromDigit,
            to: toDigit,
            direction,
          });
        } else {
          parts.push({
            kind: 'static',
            key: `r:${chunk.index}:f:${position}`,
            text: toDigit,
          });
        }
      }
    }
  }

  return parts;
};

export function useNumberTicker(value: string): NumberTickerState {
  const reducedMotion = usePrefersReducedMotion();
  const previousRef = React.useRef(value);
  const [transition, setTransition] = React.useState<{
    parts: readonly TickerPart[];
    rolling: boolean;
  } | null>(null);

  React.useLayoutEffect(() => {
    const previous = previousRef.current;
    previousRef.current = value;

    if (reducedMotion || previous === value) {
      setTransition(null);
      return;
    }

    const parts = buildTickerParts(previous, value);
    if (!parts.some((part) => part.kind === 'digit')) {
      setTransition(null);
      return;
    }

    setTransition({ parts, rolling: false });

    let cancelSettle: (() => void) | null = null;
    const cancelFrame = scheduleNextFrame(() => {
      setTransition({ parts, rolling: true });
      cancelSettle = afterDelay(ROLL_SETTLE_MS, () => {
        setTransition(null);
      });
    });

    return () => {
      cancelFrame();
      cancelSettle?.();
    };
  }, [reducedMotion, value]);

  if (!transition) {
    return { rolling: false, settled: true, parts: [] };
  }

  return {
    rolling: transition.rolling,
    settled: false,
    parts: transition.parts,
  };
}
