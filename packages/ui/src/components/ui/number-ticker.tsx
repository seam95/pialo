import React from 'react';

import { useNumberTicker } from '@/hooks/useNumberTicker';
import { cn } from '@/lib/utils';

type Props = {
  value: string;
  className?: string;
};

export const NumberTicker: React.FC<Props> = ({ value, className }) => {
  const { settled, rolling, parts } = useNumberTicker(value);

  if (settled) {
    return <span dir="ltr" className={cn('tr-number-ticker', className)}>{value}</span>;
  }

  return (
    <span dir="ltr" className={cn('tr-number-ticker', className)}>
      <span className="sr-only">{value}</span>
      <span aria-hidden="true" className="inline-flex items-baseline whitespace-pre">
        {parts.map((part) => {
          if (part.kind === 'static') {
            return <span key={part.key} className="whitespace-pre">{part.text}</span>;
          }
          const offset = part.direction === 'up'
            ? (rolling ? '-1.2em' : '0em')
            : (rolling ? '0em' : '-1.2em');
          const first = part.direction === 'up' ? part.from : part.to;
          const second = part.direction === 'up' ? part.to : part.from;
          return (
            <span key={part.key} className="tr-number-ticker__slot">
              <span
                className={cn('tr-number-ticker__reel', rolling && 'tr-number-ticker__reel--rolling')}
                style={{ transform: `translate3d(0, ${offset}, 0)` }}
              >
                <span className="tr-number-ticker__digit">{first}</span>
                <span className="tr-number-ticker__digit">{second}</span>
              </span>
            </span>
          );
        })}
      </span>
    </span>
  );
};
