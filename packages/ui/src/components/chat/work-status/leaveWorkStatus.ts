import React from 'react';

export const LeaveWorkStatusContext = React.createContext<((target?: 'tools' | 'chat') => void) | null>(null);

export const useLeaveWorkStatus = (): ((target?: 'tools' | 'chat') => void) | null => React.useContext(LeaveWorkStatusContext);
