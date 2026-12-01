/* oxlint-disable react/only-export-components */
import React from 'react';

export type MobileAppActions = {
  openChanges: (options?: { diffPath?: string | null; staged?: boolean; scope?: 'turn' }) => void;
  openFiles: () => void;
};

const DedicatedMobileAppContext = React.createContext<MobileAppActions | null>(null);

export const DedicatedMobileAppProvider: React.FC<{
  actions: MobileAppActions;
  children: React.ReactNode;
}> = ({ actions, children }) => (
  <DedicatedMobileAppContext.Provider value={actions}>{children}</DedicatedMobileAppContext.Provider>
);

export const useMobileAppActions = (): MobileAppActions | null => React.useContext(DedicatedMobileAppContext);
