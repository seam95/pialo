import React from 'react';
import { subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import {
  SettingsDataCacheContext,
  createSettingsDataCache,
  type SettingsDataCache,
} from '@/lib/settings/settingsDataCache';

interface SettingsDataCacheProviderProps {
  inherit?: boolean;
  children: React.ReactNode;
}

export const SettingsDataCacheProvider: React.FC<SettingsDataCacheProviderProps> = ({
  inherit = false,
  children,
}) => {
  const parent = React.useContext(SettingsDataCacheContext);
  const [localCache] = React.useState<SettingsDataCache | null>(() => (
    inherit && parent !== null ? null : createSettingsDataCache()
  ));

  const activeCache = inherit && parent !== null ? parent : localCache;
  const ownsCache = activeCache !== null && activeCache === localCache;

  React.useEffect(() => {
    if (!ownsCache) return;
    return subscribeRuntimeEndpointChanged(() => {
      activeCache.clear();
    });
  }, [activeCache, ownsCache]);

  if (inherit && parent !== null) {
    return <>{children}</>;
  }

  return (
    <SettingsDataCacheContext.Provider value={activeCache}>
      {children}
    </SettingsDataCacheContext.Provider>
  );
};
