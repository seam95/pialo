export const cancelInterruptedDownloads = (app, session, { schedule = (fn) => setTimeout(fn, 0) } = {}) => {
  const watch = (target) => target.on('will-download', (_event, item) => {
    item.on('updated', (_updated, state) => {
      if (state !== 'interrupted') return;
      schedule(() => {
        if (item.getState() === 'interrupted') item.cancel();
      });
    });
  });
  watch(session.defaultSession);
  app.on('session-created', watch);
};
