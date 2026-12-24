export const KEEP_RUNNING_SETTING = 'desktopKeepServerRunning';

export const backgroundServerBlockedReason = ({ serviceEnabled, env = process.env }) => {
  if (!serviceEnabled) return 'unsupported';
  if (env.APPIMAGE) return 'appimage';
  return null;
};

export const createBackgroundServer = ({
  isServiceEnabled,
  readSettingsRoot,
  mutateSettingsRoot,
  env = process.env,
}) => {
  const blockedReason = () => backgroundServerBlockedReason({ serviceEnabled: isServiceEnabled(), env });
  const keepsRunning = () => blockedReason() === null && readSettingsRoot()[KEEP_RUNNING_SETTING] === true;
  return {
    blockedReason,
    keepsRunning,
    setKeepsRunning: (enabled) => mutateSettingsRoot((root) => {
      root[KEEP_RUNNING_SETTING] = enabled === true;
    }),
  };
};

export const createServerServiceCommands = ({
  background,
  getHandle,
  quitAndStopServer,
  onKeepRunningChanged = () => {},
}) => async (command, args) => {
  switch (command) {
    case 'desktop_server_service_status': {
      const handle = getHandle();
      const status = handle?.getServiceStatus ? await handle.getServiceStatus().catch(() => null) : null;
      return {
        supported: background.blockedReason() !== 'unsupported',
        keepRunning: background.keepsRunning(),
        blockedReason: background.blockedReason(),
        running: Boolean(status),
        startedAt: status?.startedAt ?? null,
      };
    }
    case 'desktop_server_set_keep_running':
      await background.setKeepsRunning(args?.enabled === true);
      onKeepRunningChanged();
      return { keepRunning: background.keepsRunning() };
    case 'desktop_server_restart': {
      const handle = getHandle();
      return handle?.restart ? handle.restart() : false;
    }
    case 'desktop_server_quit_and_stop':
      quitAndStopServer();
      return true;
    default:
      throw new Error(`Unknown server command: ${command}`);
  }
};
