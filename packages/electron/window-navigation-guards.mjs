export const createWindowNavigationGuards = ({
  webContents,
  isAllowedNavigationUrl,
  openExternal,
  resolveHost,
  openHostWindow,
  routeFromUrl,
  emitSessionRoute,
}) => {
  const openExternally = (url) => {
    void Promise.resolve(openExternal(url)).catch(() => {});
  };

  const onWindowOpen = ({ url }) => {
    const host = resolveHost(url);
    if (host) {
      void Promise.resolve(openHostWindow(host, routeFromUrl(url))).catch(() => {});
      return { action: 'deny' };
    }
    if (isAllowedNavigationUrl(url, { includeHosts: false })) {
      const route = routeFromUrl(url);
      if (route) emitSessionRoute(route);
      return { action: 'deny' };
    }
    openExternally(url);
    return { action: 'deny' };
  };

  const onNavigate = (event, url) => {
    if (isAllowedNavigationUrl(url)) return;
    event.preventDefault();
    openExternally(url);
  };

  webContents.setWindowOpenHandler(onWindowOpen);
  webContents.on('will-navigate', onNavigate);
  webContents.on('will-redirect', onNavigate);

  return () => {
    webContents.off('will-navigate', onNavigate);
    webContents.off('will-redirect', onNavigate);
  };
};
