import type { UIStoreSlice } from './types';

export const createNotificationActions: UIStoreSlice<
  | 'setNativeNotificationsEnabled'
  | 'setNotifyOnCompletion'
  | 'setNotifyOnError'
  | 'setNotifyOnSubagentErrors'
  | 'setNotifyOnQuestion'
  | 'setSummarizeLastMessage'
  | 'setSummaryThreshold'
  | 'setSummaryLength'
  | 'setMaxLastMessageLength'
> = (set) => ({
  setNativeNotificationsEnabled: (value) => {
    set({ nativeNotificationsEnabled: value });
  },

  setNotifyOnCompletion: (value) => { set({ notifyOnCompletion: value }); },


  setNotifyOnError: (value) => { set({ notifyOnError: value }); },

  setNotifyOnSubagentErrors: (value) => { set({ notifyOnSubagentErrors: value }); },

  setNotifyOnQuestion: (value) => { set({ notifyOnQuestion: value }); },

  setSummarizeLastMessage: (value) => { set({ summarizeLastMessage: value }); },

  setSummaryThreshold: (value) => { set({ summaryThreshold: value }); },

  setSummaryLength: (value) => { set({ summaryLength: value }); },

  setMaxLastMessageLength: (value) => { set({ maxLastMessageLength: value }); },
});
