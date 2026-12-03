import React from 'react';

type Args = {
  release: () => void;
  visible: boolean;
  pinnedSessionIds: ReadonlySet<string>;
};

export const useReleaseHeldOrder = ({ release, visible, pinnedSessionIds }: Args): void => {
  React.useEffect(() => {
    if (visible) return;
    release();
  }, [release, visible]);

  React.useEffect(() => {
    const run = () => release();
    const runWhenHidden = () => {
      if (document.visibilityState === 'hidden') run();
    };
    window.addEventListener('blur', run);
    document.addEventListener('visibilitychange', runWhenHidden);
    return () => {
      window.removeEventListener('blur', run);
      document.removeEventListener('visibilitychange', runWhenHidden);
      run();
    };
  }, [release]);

  React.useEffect(() => {
    release();
  }, [pinnedSessionIds, release]);
};
