import type { GhosttyTerminalCore } from './core';

export const sendTerminalKeyTap = (
  core: Pick<GhosttyTerminalCore, 'encodeKey'>,
  options: { onData: (data: string) => void },
  keyName: string,
): void => {
  const key = new KeyboardEvent('keydown', { key: keyName, code: keyName });
  const data = core.encodeKey(key, navigator.platform)
    + core.encodeKey(key, navigator.platform, 'release');
  if (data.length > 0) options.onData(data);
};
