import React from 'react';

import { scheduleNextFrame } from '@/lib/timing/nextFrame';

export const useShownAfterFrame = (open: boolean): boolean => {
  const [shown, setShown] = React.useState(false);
  React.useEffect(() => {
    if (!open) {
      setShown(false);
      return undefined;
    }
    return scheduleNextFrame(() => setShown(true));
  }, [open]);
  return shown;
};
